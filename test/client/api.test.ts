import { describe, expect, it, vi } from "vitest";
import { parseReply, requestAizuchi } from "../../public/js/api.js";
import { API_PATH } from "../../public/js/config.js";
import { jsonResponse } from "../helpers";

const body = {
  character_id: "alpha",
  latest_user_message: "聞いて",
  recent_turns: [],
  consecutive_user_messages: 1,
  last_aizuchi_type: null,
  recent_aizuchi_texts: [],
  empathy_chain: { prev_reply_empathy: false, streak: 0, pending: 0 },
};

describe("requestAizuchi", () => {
  it("POST /api/aizuchi に JSON で送り、応答を返す", async () => {
    const fetch = vi.fn(async () => jsonResponse({ messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" }));
    const result = await requestAizuchi(body, { fetch });
    expect(result).toMatchObject({ messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" });
    expect(result?.judgment?.available).toBe(false);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(API_PATH);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual(body);
  });

  // 判定を受け取れないときは例外もエラー文言も返さず null（呼び出し側が無難な相槌にする）。
  // どの場合も1回だけ送り、再試行しない。
  it.each([
    ["レート制限（429）", () => jsonResponse({ error: { code: "rate_limited", message: "少し時間をおいて" } }, 429)],
    ["サーバーエラー（500）", () => jsonResponse({ error: { code: "internal_error", message: "問題が発生しました。" } }, 500)],
    ["JSON でない非成功応答", () => new Response("<html>bad gateway</html>", { status: 502 })],
    ["形の違う成功応答", () => jsonResponse({ messages: [], aizuchi_type: "nod_listen", band: "弱" })],
    ["未知の種類の成功応答", () => jsonResponse({ messages: ["x"], aizuchi_type: "question_back", band: "弱" })],
    ["JSON でない成功応答", () => new Response("<html>ok</html>", { status: 200 })],
    ["通信失敗", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("%s は null", async (_, respond) => {
    const fetch = vi.fn(async () => respond());
    expect(await requestAizuchi(body, { fetch })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("時間がかかりすぎたら中断して null", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      );
      const pending = requestAizuchi(body, { fetch, timeoutMs: 1000 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("parseReply の判定サマリー", () => {
  it("サーバーの判定サマリーを受け取る", () => {
    const reply = parseReply({
      messages: ["a"],
      aizuchi_type: "empathize_positive",
      band: "中",
      judgment: {
        available: true,
        final_type: "empathize_positive",
        final_type_label: "うれしい共感",
        final_band: "中",
        raw_type: "empathize_positive",
        raw_type_label: "うれしい共感",
        top: [{ type: "empathize_positive", label: "うれしい共感", percent: 60 }],
        confidence_percent: 88,
        is_finished_percent: 90,
        needs_empathy_percent: 80,
        intensity_level: 3,
        intensity_percent: 70,
        stance_shown_percent: 15,
        self_deprecation_percent: 4,
        expressed_intensity_level: 2,
        expressed_intensity_percent: 55,
        expressed_intensity_stages: [{ level: 2, percent: 55 }, { level: "x", percent: 1 }],
        gated: false,
        note: null,
      },
    });
    expect(reply?.judgment?.stance_shown_percent).toBe(15);
    expect(reply?.judgment?.self_deprecation_percent).toBe(4);
    expect(reply?.judgment?.expressed_intensity_level).toBe(2);
    expect(reply?.judgment?.expressed_intensity_percent).toBe(55);
    expect(reply?.judgment?.expressed_intensity_stages).toEqual([{ level: 2, percent: 55 }]);
    expect(reply?.judgment?.available).toBe(true);
    expect(reply?.judgment?.top[0]).toEqual({ type: "empathize_positive", label: "うれしい共感", percent: 60 });
    expect(reply?.judgment?.is_finished_percent).toBe(90);
    expect(reply?.judgment?.confidence_percent).toBe(88);
  });

  it("怒り応答フラグと hostility を受け取る", () => {
    const reply = parseReply({
      messages: ["ちょっと待って。なんで私にそんな言い方するの？ひどいよ"],
      aizuchi_type: "nod_listen",
      band: "弱",
      anger: true,
      judgment: {
        available: true,
        final_type: "nod_listen",
        final_type_label: "うなずき",
        final_band: "弱",
        top: [],
        hostility_percent: 83,
        anger: true,
        steps: ["当たり口調を検知（83%）→ 怒り応答"],
        gated: false,
        note: "当たり口調を検知したので、怒り応答を返しました",
      },
    });
    expect(reply?.anger).toBe(true);
    expect(reply?.judgment?.hostility_percent).toBe(83);
    expect(reply?.judgment?.anger).toBe(true);
  });

  it("topic_wrap と empathy_chain を受け取り、不正な値は取り込まない", () => {
    const reply = parseReply({
      messages: ["なるほどね"],
      aizuchi_type: "nod_listen",
      band: "中",
      topic_wrap: true,
      empathy_chain: { streak: 2, pending: 1 },
      judgment: { available: true, top: [], topic_wrap_percent: 72, topic_wrap: true },
    });
    expect(reply?.topic_wrap).toBe(true);
    expect(reply?.empathy_chain).toEqual({ streak: 2, pending: 1 });
    expect(reply?.judgment?.topic_wrap_percent).toBe(72);
    expect(reply?.judgment?.topic_wrap).toBe(true);

    const plain = parseReply({
      messages: ["うん"],
      aizuchi_type: "nod_listen",
      band: "弱",
      topic_wrap: "yes",
      empathy_chain: { streak: "2", pending: 1 },
      judgment: { available: true, top: [], topic_wrap_percent: "72" },
    });
    expect(plain?.topic_wrap).toBe(false);
    expect(plain?.empathy_chain).toBeUndefined();
    expect(plain?.judgment?.topic_wrap_percent).toBeNull();
    expect(plain?.judgment?.topic_wrap).toBe(false);
    expect(parseReply({ messages: ["a"], aizuchi_type: "nod_listen", band: "弱", empathy_chain: null })?.empathy_chain).toBeUndefined();
  });

  it("判定サマリーが無ければフォールバック扱いにする", () => {
    const reply = parseReply({ messages: ["a"], aizuchi_type: "nod_listen", band: "弱" });
    expect(reply?.judgment?.available).toBe(false);
    expect(reply?.judgment?.note).toContain("無難な相槌");
  });
});

describe("parseReply", () => {
  it("1〜2文、既知の種類とバンドだけを受け取る", () => {
    expect(parseReply({ messages: ["a", "b"], aizuchi_type: "surprise", band: "強" })).not.toBeNull();
    expect(parseReply({ messages: ["a", "b", "c"], aizuchi_type: "surprise", band: "強" })).toBeNull();
    expect(parseReply({ messages: ["a"], aizuchi_type: "question_back", band: "強" })).toBeNull();
    expect(parseReply({ messages: ["a"], aizuchi_type: "surprise", band: "特大" })).toBeNull();
    expect(parseReply({ messages: [" "], aizuchi_type: "surprise", band: "強" })).toBeNull();
    expect(parseReply(null)).toBeNull();
  });
});
