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
  it("相槌文・最終タイプ・バンドだけを返す", async () => {
    const { deps } = setup();
    const response = await handleRequest(post(validRequest()), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await readJson(response)).toEqual({
      messages: ["alpha:empathize_positive:中:0"],
      aizuchi_type: "empathize_positive",
      band: "中",
    });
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
    expect(body).toEqual({
      messages: ["alpha:surprise:強:0", "alpha:empathize_negative:中:0"],
      aizuchi_type: "surprise",
      band: "強",
    });
  });

  it("話の途中なら nod_listen・弱", async () => {
    const { deps } = setup({}, jevResponseBody({ choice: "surprise", isFinished: 0.2 }));
    const body = await readJson(await handleRequest(post(validRequest()), deps));
    expect(body).toEqual({ messages: ["alpha:nod_listen:弱:0"], aizuchi_type: "nod_listen", band: "弱" });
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

describe("サーバー側の異常", () => {
  it("API キー未設定は 503 で、Jev を呼ばない", async () => {
    const { deps, fetch, logs } = setup({ apiKey: undefined });
    await expectError(await handleRequest(post(validRequest()), deps), 503, "service_unavailable");
    expect(fetch.calls).toHaveLength(0);
    expect(logs.join("\n")).toContain("TYPESAFE_API_KEY");
  });

  it("API キーが空文字でも 503", async () => {
    const { deps } = setup({ apiKey: "" });
    await expectError(await handleRequest(post(validRequest()), deps), 503, "service_unavailable");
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

describe("Jev の異常", () => {
  it.each([400, 401, 422, 429, 500, 503])("Jev が %i なら 502 で、上流の本文やキーを漏らさない", async (status) => {
    const fetch = mockFetch(() => jsonResponse({ error: `secret detail ${API_KEY}` }, status));
    const { deps, logs } = setup({ fetch });
    const text = await expectError(await handleRequest(post(validRequest()), deps), 502, "upstream_error");
    expect(text).not.toContain("secret detail");
    expect(logs.join("\n")).not.toContain(API_KEY);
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
    ["intensity.score が NaN 相当", (() => {
      const b = jevResponseBody() as { answers: { intensity: Record<string, unknown> } };
      b.answers.intensity.score = null;
      return b;
    })()],
  ])("不正な応答（%s）は 502", async (_, body) => {
    const { deps } = setup({}, body);
    await expectError(await handleRequest(post(validRequest()), deps), 502, "upstream_error");
  });

  it("JSON でない応答は 502", async () => {
    const fetch = mockFetch(() => new Response("<html>oops</html>", { status: 200 }));
    const { deps } = setup({ fetch });
    await expectError(await handleRequest(post(validRequest()), deps), 502, "upstream_error");
  });

  it("通信失敗は 502", async () => {
    const fetch = mockFetch(() => Promise.reject(new TypeError("network down")));
    const { deps } = setup({ fetch });
    await expectError(await handleRequest(post(validRequest()), deps), 502, "upstream_error");
  });

  it("タイムアウトで中断し 504", async () => {
    const fetch = mockFetch(
      ({ init }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const { deps } = setup({ fetch, timeoutMs: 20 });
    const started = Date.now();
    await expectError(await handleRequest(post(validRequest()), deps), 504, "upstream_timeout");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(fetch.calls[0]!.init.signal?.aborted).toBe(true);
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
