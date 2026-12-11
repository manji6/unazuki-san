import { describe, expect, it, vi } from "vitest";
import { API_PATH, handleRequest, type HandlerDeps, type RateLimiter } from "../src/handler";
import { JEV_ENDPOINT } from "../src/jev";
import { LIMITS } from "../src/validate";
import expectedQuestions from "./fixtures/questions.json";
import {
  assetsWith,
  fixedRandom,
  jevResponseBody,
  jsonResponse,
  makeCharacterData,
  mockAssets,
  mockFetch,
  validRequest,
} from "./helpers";

const API_KEY = "test-key-not-real";
const URL_BASE = "https://example.test";

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${URL_BASE}${API_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.1", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function setup(overrides: Partial<HandlerDeps> = {}, jevBody: unknown = jevResponseBody()) {
  const fetch = mockFetch(() => jsonResponse(jevBody));
  const logs: string[] = [];
  const deps: HandlerDeps = {
    assets: assetsWith(["alpha", "beta"]),
    apiKey: API_KEY,
    fetch,
    random: fixedRandom(0),
    logError: (message) => logs.push(message),
    ...overrides,
  };
  return { deps, fetch: (overrides.fetch as typeof fetch | undefined) ?? fetch, logs };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

async function expectError(response: Response, status: number, code: string): Promise<string> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("application/json");
  const text = await response.text();
  const body = JSON.parse(text);
  expect(body.error.code).toBe(code);
  expect(typeof body.error.message).toBe("string");
  expect(text).not.toContain(API_KEY);
  return text;
}

describe("POST /api/aizuchi 成功", () => {
  it("相槌文・最終タイプ・バンドと判定サマリーを返す", async () => {
    const { deps } = setup();
    const response = await handleRequest(post(validRequest()), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await readJson(response)).toEqual({
      messages: ["alpha:empathize_positive:中:0"],
      aizuchi_type: "empathize_positive",
      band: "中",
      anger: false,
      topic_wrap: false,
      empathy_chain: { streak: 0, pending: 0 },
      judgment: {
        available: true,
        final_type: "empathize_positive",
        final_type_label: "うれしい共感",
        final_band: "中",
        raw_type: "empathize_positive",
        raw_type_label: "うれしい共感",
        top: [
          { type: "empathize_positive", label: "うれしい共感", percent: 60 },
          { type: "nod_listen", label: "うなずき", percent: 10 },
          { type: "empathize_negative", label: "つらい共感", percent: 10 },
        ],
        confidence_percent: 90,
        is_finished_percent: 90,
        needs_empathy_percent: 90,
        intensity_level: 3,
        intensity_percent: 100,
        intensity_stages: [
          { level: 1, percent: 0 },
          { level: 2, percent: 0 },
          { level: 3, percent: 100 },
          { level: 4, percent: 0 },
          { level: 5, percent: 0 },
        ],
        stance_shown_percent: 90,
        self_deprecation_percent: 10,
        hostility_percent: 5,
        topic_wrap_percent: 10,
        topic_wrap: false,
        anger: false,
        expressed_intensity_level: 3,
        expressed_intensity_percent: 100,
        expressed_intensity_stages: [
          { level: 1, percent: 0 },
          { level: 2, percent: 0 },
          { level: 3, percent: 100 },
          { level: 4, percent: 0 },
          { level: 5, percent: 0 },
        ],
        follow_up: false,
        steps: [
          "① 話し終えた 90% ≥ 50% → 一区切りついた",
          "② 確信度 90% ≥ 40% → 通過",
          "③ 同調 90% ≥ 50% → 門番を通過",
          "④ 強さは段階3（100%）が最頻 → 中",
        ],
        gated: false,
        note: null,
      },
    });
  });

  it("当たり口調（hostility >= 0.6）は怒り応答だけを返し、サマリーに検知ステップが出る", async () => {
    const { deps } = setup({}, jevResponseBody({ hostilityToPartner: 0.83 }));
    const body = (await readJson(await handleRequest(post(validRequest()), deps))) as {
      messages: string[];
      anger: boolean;
      judgment: { anger: boolean; hostility_percent: number; steps: string[]; note: string | null; follow_up: boolean };
    };
    expect(body.messages).toEqual(["alpha:anger:0"]);
    expect(body.anger).toBe(true);
    expect(body.judgment.anger).toBe(true);
    expect(body.judgment.hostility_percent).toBe(83);
    expect(body.judgment.steps).toEqual(["当たり口調を検知（83%）→ 怒り応答"]);
    expect(body.judgment.note).toBe("当たり口調を検知したので、怒り応答を返しました");
    expect(body.judgment.follow_up).toBe(false);
  });

  it("ガード発動時は band が下がり、サマリーに ⑤ が出る", async () => {
    const { deps } = setup({}, jevResponseBody({
      choice: "empathize_negative",
      intensityProbabilities: [0, 0, 0, 1, 0],
      selfDeprecation: 0.8,
    }));
    const body = (await readJson(await handleRequest(post(validRequest()), deps))) as {
      band: string;
      judgment: { final_band: string; self_deprecation_percent: number; steps: string[] };
    };
    expect(body.band).toBe("中");
    expect(body.judgment.final_band).toBe("中");
    expect(body.judgment.self_deprecation_percent).toBe(80);
    expect(body.judgment.steps.at(-1)).toBe("⑤ 自己卑下 80% → 強さは中までに抑えた");
  });

  it("Jev へ固定 Questions・State・キーを送る", async () => {
    const { deps, fetch } = setup();
    await handleRequest(post(validRequest({ latest_user_message: "聞いて" })), deps);
    expect(fetch.calls).toHaveLength(1);
    const call = fetch.calls[0]!;
    expect(call.url).toBe(JEV_ENDPOINT);
    expect(call.init.method).toBe("POST");
    expect(new Headers(call.init.headers).get("authorization")).toBe(`Bearer ${API_KEY}`);
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    const sent = JSON.parse(call.init.body as string);
    expect(sent.model).toBe("jev-latest");
    expect(sent.questions).toEqual(expectedQuestions);
    expect(sent.state.conversation.partner).toBe("テスト用の聞き役 alpha");
    expect(sent.state.conversation.latest_user_message).toBe("聞いて");
  });

  it("キャラクターを切り替えると、State の人物説明と辞書が切り替わる", async () => {
    const { deps, fetch } = setup();
    const response = await handleRequest(post(validRequest({ character_id: "beta" })), deps);
    expect((await readJson(response)).messages).toEqual(["beta:empathize_positive:中:0"]);
    expect(JSON.parse(fetch.calls[0]!.init.body as string).state.conversation.partner).toBe("テスト用の聞き役 beta");
  });

  it("直近の相槌文を避けて選ぶ", async () => {
    const { deps } = setup();
    const response = await handleRequest(
      post(validRequest({ recent_aizuchi_texts: ["alpha:empathize_positive:中:0", "alpha:empathize_positive:中:1"] })),
      deps,
    );
    expect((await readJson(response)).messages).toEqual(["alpha:empathize_positive:中:2"]);
  });

  it("強×surprise は2連バブル", async () => {
    const { deps } = setup(
      {},
      jevResponseBody({
        choice: "surprise",
        intensityProbabilities: [0, 0, 0, 0.1, 0.9],
        typeProbabilities: { empathize_positive: 0.05, empathize_negative: 0.3 },
      }),
    );
    const body = await readJson(await handleRequest(post(validRequest()), deps));
    expect(body).toMatchObject({
      messages: ["alpha:surprise:強:0", "alpha:empathize_negative:中:0"],
      aizuchi_type: "surprise",
      band: "強",
      judgment: { available: true, raw_type: "surprise", final_band: "強", gated: false, note: null },
    });
  });

  it("話の途中なら nod_listen・弱", async () => {
    const { deps } = setup({}, jevResponseBody({ choice: "surprise", isFinished: 0.2 }));
    const body = await readJson(await handleRequest(post(validRequest()), deps));
    expect(body).toMatchObject({
      messages: ["alpha:nod_listen:弱:0"],
      aizuchi_type: "nod_listen",
      band: "弱",
      judgment: { available: true, raw_type: "surprise", gated: true, note: "話の途中なので、軽いうなずきにしました" },
    });
  });
});

describe("topic_wrap と共感の連鎖管理", () => {
  it("topic_wrap が発動すると topic_wrap セルから返り、応答とサマリーに反映される", async () => {
    const { deps } = setup({}, jevResponseBody({ choice: "nod_listen", topicWrap: 0.8 }));
    const body = await readJson(await handleRequest(post(validRequest()), deps));
    expect(body).toMatchObject({
      messages: ["alpha:topic_wrap:中:0"],
      aizuchi_type: "nod_listen",
      topic_wrap: true,
      judgment: { topic_wrap: true, topic_wrap_percent: 80 },
    });
  });

  it("empathy_chain が無ければ初期状態として扱い、そのまま返す", async () => {
    const { deps } = setup();
    const body = await readJson(await handleRequest(post(validRequest()), deps));
    expect(body.empathy_chain).toEqual({ streak: 0, pending: 0 });
  });

  it("empathy_chain を往復できる（流れた共感が次の共感を弱め、状態が引き継がれる）", async () => {
    // 1回目: 直前が共感で、今回は話題転換 → not_ratified で pending が立つ（今回は nod_listen なので調整なし）
    const first = setup({}, jevResponseBody({ choice: "nod_listen" }));
    const res1 = await readJson(
      await handleRequest(
        post(
          validRequest({
            latest_user_message: "そういえば、明日って雨だっけ",
            empathy_chain: { prev_reply_empathy: true, streak: 0, pending: 0 },
          }),
        ),
        first.deps,
      ),
    );
    expect(res1.empathy_chain).toEqual({ streak: 1, pending: 1 });

    // 2回目: 返された状態をそのまま送る。今回の共感は一段下がり、pending は消費される
    const second = setup({}, jevResponseBody({ choice: "empathize_negative", intensityProbabilities: [0, 0, 0, 1, 0] }));
    const res2 = await readJson(
      await handleRequest(
        post(
          validRequest({
            latest_user_message: "あとさ、やっぱりつらくてさ",
            empathy_chain: { prev_reply_empathy: false, ...(res1.empathy_chain as object) },
          }),
        ),
        second.deps,
      ),
    );
    expect(res2).toMatchObject({
      aizuchi_type: "empathize_negative",
      band: "中",
      empathy_chain: { streak: 1, pending: 0 },
      judgment: { final_band: "中" },
    });
    expect((res2.judgment as { steps: string[] }).steps.at(-1)).toBe("⑤ 前回の共感が流れたようなので、強さを一段下げた");
  });

  it("怒り応答のときは入力の状態をそのまま返す", async () => {
    const { deps } = setup({}, jevResponseBody({ hostilityToPartner: 0.9 }));
    const body = await readJson(
      await handleRequest(
        post(validRequest({ empathy_chain: { prev_reply_empathy: true, streak: 2, pending: 1 } })),
        deps,
      ),
    );
    expect(body).toMatchObject({ anger: true, empathy_chain: { streak: 2, pending: 1 } });
  });

  it.each([
    ["オブジェクトでない", "x"],
    ["null", null],
    ["キー不足", { prev_reply_empathy: false, streak: 0 }],
    ["未知キー", { prev_reply_empathy: false, streak: 0, pending: 0, extra: 1 }],
    ["prev_reply_empathy が真偽値でない", { prev_reply_empathy: "true", streak: 0, pending: 0 }],
    ["streak が範囲外", { prev_reply_empathy: false, streak: 11, pending: 0 }],
    ["pending が負", { prev_reply_empathy: false, streak: 0, pending: -1 }],
    ["pending が小数", { prev_reply_empathy: false, streak: 0, pending: 0.5 }],
  ])("不正な empathy_chain（%s）は 400", async (_, chain) => {
    const { deps, fetch } = setup();
    await expectError(await handleRequest(post(validRequest({ empathy_chain: chain })), deps), 400, "invalid_request");
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("ルーティングと HTTP 制約", () => {
  it("POST 以外は 405", async () => {
    const { deps, fetch } = setup();
    const response = await handleRequest(new Request(`${URL_BASE}${API_PATH}`), deps);
    await expectError(response, 405, "method_not_allowed");
    expect(response.headers.get("allow")).toBe("POST");
    expect(fetch.calls).toHaveLength(0);
  });

  it("他の /api/* は 404", async () => {
    const { deps, fetch } = setup();
    const response = await handleRequest(new Request(`${URL_BASE}/api/other`, { method: "POST" }), deps);
    await expectError(response, 404, "not_found");
    expect(fetch.calls).toHaveLength(0);
  });

  it.each([
    ["なし", undefined],
    ["text/plain", "text/plain"],
    ["form", "application/x-www-form-urlencoded"],
  ])("Content-Type %s は 415", async (_, contentType) => {
    const { deps, fetch } = setup();
    const headers = new Headers();
    if (contentType) headers.set("content-type", contentType);
    const request = new Request(`${URL_BASE}${API_PATH}`, { method: "POST", headers, body: JSON.stringify(validRequest()) });
    if (!contentType) request.headers.delete("content-type");
    await expectError(await handleRequest(request, deps), 415, "unsupported_media_type");
    expect(fetch.calls).toHaveLength(0);
  });

  it("charset 付きの application/json は受け付ける", async () => {
    const { deps } = setup();
    const response = await handleRequest(post(validRequest(), { "content-type": "application/json; charset=utf-8" }), deps);
    expect(response.status).toBe(200);
  });

  it("本文が大きすぎれば 413", async () => {
    const { deps, fetch } = setup();
    const big = JSON.stringify(validRequest({ latest_user_message: "a".repeat(LIMITS.maxBodyBytes) }));
    await expectError(await handleRequest(post(big), deps), 413, "payload_too_large");
    expect(fetch.calls).toHaveLength(0);
  });

  it("Content-Length なしのストリームでも上限で打ち切る", async () => {
    const { deps } = setup();
    const chunk = new TextEncoder().encode("a".repeat(8 * 1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > LIMITS.maxBodyBytes * 4) return controller.close();
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const request = new Request(`${URL_BASE}${API_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    await expectError(await handleRequest(request, deps), 413, "payload_too_large");
    expect(sent).toBeLessThan(LIMITS.maxBodyBytes * 2);
  });

  it("JSON として壊れていれば 400", async () => {
    const { deps } = setup();
    await expectError(await handleRequest(post("{broken"), deps), 400, "invalid_request");
  });

  it("未知フィールドは 400 で、Jev を呼ばない", async () => {
    const { deps, fetch } = setup();
    await expectError(await handleRequest(post(validRequest({ questions: { x: 1 } })), deps), 400, "invalid_request");
    expect(fetch.calls).toHaveLength(0);
  });

  it("型違いは 400", async () => {
    const { deps } = setup();
    await expectError(await handleRequest(post(validRequest({ recent_turns: "x" })), deps), 400, "invalid_request");
  });

  it("未登録キャラクターは 400", async () => {
    const { deps, fetch } = setup();
    await expectError(await handleRequest(post(validRequest({ character_id: "nobody" })), deps), 400, "unknown_character");
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("レート制限", () => {
  function limiter(success: boolean): RateLimiter & { keys: string[] } {
    const keys: string[] = [];
    return {
      keys,
      async limit({ key }) {
        keys.push(key);
        return { success };
      },
    };
  }

  it("超過したら Jev を呼ばずに 429", async () => {
    const rateLimiter = limiter(false);
    const { deps, fetch } = setup({ rateLimiter });
    const response = await handleRequest(post(validRequest()), deps);
    await expectError(response, 429, "rate_limited");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(fetch.calls).toHaveLength(0);
  });

  it("接続元 IP をキーにする", async () => {
    const rateLimiter = limiter(true);
    const { deps } = setup({ rateLimiter });
    const response = await handleRequest(post(validRequest(), { "cf-connecting-ip": "198.51.100.7" }), deps);
    expect(response.status).toBe(200);
    expect(rateLimiter.keys).toEqual(["198.51.100.7"]);
  });

  it("本文の検証より先に判定する", async () => {
    const rateLimiter = limiter(false);
    const { deps } = setup({ rateLimiter });
    await expectError(await handleRequest(post("{broken"), deps), 429, "rate_limited");
  });

  it("レート制限が一時的に使えなくても応答は続ける", async () => {
    const { deps, logs } = setup({ rateLimiter: { limit: () => Promise.reject(new Error("down")) } });
    expect((await handleRequest(post(validRequest()), deps)).status).toBe(200);
    expect(logs).toContain("rate limiter unavailable");
  });
});

/** いちばん無難な相槌（alpha の nod_listen・弱）が通常の応答として返ったことを確かめる */
async function expectFallback(response: Response, logs: string[] = []): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200);
  const text = await response.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(body).toEqual({ messages: [expect.stringMatching(/^alpha:nod_listen:弱:\d$/)], aizuchi_type: "nod_listen", band: "弱", anger: false, topic_wrap: false, empathy_chain: { streak: 0, pending: 0 }, judgment: { available: false, final_type: "nod_listen", final_type_label: "うなずき", final_band: "弱", raw_type: null, raw_type_label: null, top: [], confidence_percent: null, is_finished_percent: null, needs_empathy_percent: null, intensity_level: null, intensity_percent: null, intensity_stages: [], stance_shown_percent: null, self_deprecation_percent: null, hostility_percent: null, topic_wrap_percent: null, topic_wrap: false, anger: false, expressed_intensity_level: null, expressed_intensity_percent: null, expressed_intensity_stages: [], follow_up: false, steps: ["判定が取れなかったので、いちばん無難な相槌を返しました"], gated: false, note: "判定が取れなかったので、いちばん無難な相槌を返しました" } });
  // 内部エラーの詳細やキーは応答にもログにも出さない。ログに発話内容を残さない。
  expect(text).not.toMatch(/error|Jev|secret/i);
  expect(text).not.toContain(API_KEY);
  const logText = logs.join("\n");
  expect(logText).not.toContain(API_KEY);
  expect(logText).not.toContain(validRequest().latest_user_message as string);
  expect(logText).not.toContain("secret detail");
  return body;
}

describe("サーバー側の異常", () => {
  it("API キー未設定でも、Jev を呼ばずに無難な相槌を返す", async () => {
    const { deps, fetch, logs } = setup({ apiKey: undefined });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
    expect(fetch.calls).toHaveLength(0);
    expect(logs.join("\n")).toContain("TYPESAFE_API_KEY");
  });

  it("API キーが空文字でも無難な相槌を返す", async () => {
    const { deps, logs } = setup({ apiKey: "" });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
  });

  it("API キー未設定でも、不正な入力・未登録キャラクターは検証で弾く", async () => {
    const { deps } = setup({ apiKey: undefined });
    await expectError(await handleRequest(post(validRequest({ recent_turns: "x" })), deps), 400, "invalid_request");
    await expectError(await handleRequest(post(validRequest({ character_id: "nobody" })), deps), 400, "unknown_character");
  });

  it("キャラクターデータ不備は 500 で、詳細を返さない", async () => {
    const assets = mockAssets({
      "/characters/index.json": { default_character_id: "alpha", characters: ["alpha"] },
      "/characters/alpha.json": makeCharacterData("alpha", { dictionary: {} }),
    });
    const { deps, logs } = setup({ assets });
    const text = await expectError(await handleRequest(post(validRequest()), deps), 500, "internal_error");
    expect(text).not.toContain("dictionary");
    expect(logs.join("\n")).toContain("dictionary");
  });
});

describe("Jev の異常（エラーにせず、無難な相槌を返す）", () => {
  it.each([400, 401, 422, 429, 500, 503])("Jev が %i でも nod_listen・弱で、上流の本文やキーを漏らさない", async (status) => {
    const fetch = mockFetch(() => jsonResponse({ error: `secret detail ${API_KEY}` }, status));
    const { deps, logs } = setup({ fetch });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
    expect(fetch.calls).toHaveLength(1);
    expect(logs.join("\n")).toContain(String(status));
  });

  it.each([
    ["answers がない", {}],
    ["choice が5種以外", jevResponseBody({ choice: "question_back" as never })],
    ["confidence が範囲外", jevResponseBody({ confidence: 1.5 })],
    ["probabilities が欠ける", (() => {
      const b = jevResponseBody() as { answers: { aizuchi_type: { probabilities: Record<string, number> } } };
      delete b.answers.aizuchi_type.probabilities.closing;
      return b;
    })()],
    ["is_finished が文字列", (() => {
      const b = jevResponseBody() as { answers: Record<string, unknown> };
      b.answers.is_finished = { noul: "0.9" };
      return b;
    })()],
    ["needs_empathy がない", (() => {
      const b = jevResponseBody() as { answers: Record<string, unknown> };
      delete b.answers.needs_empathy;
      return b;
    })()],
    ["intensity の確率が足りない", (() => {
      const b = jevResponseBody() as { answers: { intensity: { probabilities: Record<string, number> } } };
      delete b.answers.intensity.probabilities["4"];
      return b;
    })()],
    ["stance_shown がない", (() => {
      const b = jevResponseBody() as { answers: Record<string, unknown> };
      delete b.answers.stance_shown;
      return b;
    })()],
    ["self_deprecation が範囲外", (() => {
      const b = jevResponseBody() as { answers: Record<string, unknown> };
      b.answers.self_deprecation = { noul: 1.2 };
      return b;
    })()],
    ["expressed_intensity の確率が足りない", (() => {
      const b = jevResponseBody() as { answers: { expressed_intensity: { probabilities: Record<string, number> } } };
      delete b.answers.expressed_intensity.probabilities["0"];
      return b;
    })()],
    ["expressed_intensity がない", (() => {
      const b = jevResponseBody() as { answers: Record<string, unknown> };
      delete b.answers.expressed_intensity;
      return b;
    })()],
    ["intensity.score が NaN 相当", (() => {
      const b = jevResponseBody() as { answers: { intensity: Record<string, unknown> } };
      b.answers.intensity.score = null;
      return b;
    })()],
  ])("不正な応答（%s）でも nod_listen・弱", async (_, body) => {
    const { deps, logs } = setup({}, body);
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
  });

  it("JSON でない応答でも nod_listen・弱", async () => {
    const fetch = mockFetch(() => new Response("<html>oops</html>", { status: 200 }));
    const { deps, logs } = setup({ fetch });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
  });

  it("通信失敗でも nod_listen・弱", async () => {
    const fetch = mockFetch(() => Promise.reject(new TypeError("network down")));
    const { deps, logs } = setup({ fetch });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
  });

  it("fetch が想定外の例外を投げても nod_listen・弱で、例外の内容を漏らさない", async () => {
    const fetch = mockFetch(() => {
      throw new Error(`boom ${API_KEY}`);
    });
    const { deps, logs } = setup({ fetch });
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
  });

  it("タイムアウトで中断し、既定時間を延ばさず nod_listen・弱を返す（再試行しない）", async () => {
    const fetch = mockFetch(
      ({ init }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const { deps, logs } = setup({ fetch, timeoutMs: 20 });
    const started = Date.now();
    await expectFallback(await handleRequest(post(validRequest()), deps), logs);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]!.init.signal?.aborted).toBe(true);
    expect(logs.join("\n")).toContain("timeout");
  });

  it("フォールバックも直近2回の相槌を避ける（連続失敗でも同じ文を連打しない）", async () => {
    const fetch = mockFetch(() => jsonResponse({}, 500));
    const { deps } = setup({ fetch });
    const recent: string[] = [];
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      const response = await handleRequest(post(validRequest({ recent_aizuchi_texts: recent.slice(-2) })), deps);
      const body = await expectFallback(response);
      const text = (body.messages as string[])[0]!;
      expect(recent.slice(-2)).not.toContain(text);
      seen.push(text);
      recent.push(text);
    }
    expect(new Set(seen).size).toBeGreaterThanOrEqual(3);
  });

  it("応答が間に合えばタイマーを残さない", async () => {
    vi.useFakeTimers();
    try {
      const { deps } = setup({ timeoutMs: 1000 });
      const response = await handleRequest(post(validRequest()), deps);
      expect(response.status).toBe(200);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
