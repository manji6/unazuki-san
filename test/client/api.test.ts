import { describe, expect, it, vi } from "vitest";
import { CLIENT_ERRORS, errorMessageFrom, parseReply, requestAizuchi } from "../../public/js/api.js";
import { API_PATH } from "../../public/js/config.js";
import { jsonResponse } from "../helpers";

const body = {
  character_id: "alpha",
  latest_user_message: "聞いて",
  recent_turns: [],
  consecutive_user_messages: 1,
  last_aizuchi_type: null,
  recent_aizuchi_texts: [],
};

describe("requestAizuchi", () => {
  it("POST /api/aizuchi に JSON で送り、応答を返す", async () => {
    const fetch = vi.fn(async () => jsonResponse({ messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" }));
    const result = await requestAizuchi(body, { fetch });
    expect(result).toEqual({ ok: true, value: { messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(API_PATH);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual(body);
  });

  it("エラー応答はサーバーの利用者向けメッセージを使う", async () => {
    const fetch = async () =>
      jsonResponse({ error: { code: "rate_limited", message: "少し時間をおいてから、もう一度送ってください。" } }, 429);
    expect(await requestAizuchi(body, { fetch })).toEqual({
      ok: false,
      message: "少し時間をおいてから、もう一度送ってください。",
      status: 429,
    });
  });

  it("JSON でないエラー応答は汎用メッセージ", async () => {
    const fetch = async () => new Response("<html>bad gateway</html>", { status: 502 });
    expect(await requestAizuchi(body, { fetch })).toEqual({ ok: false, message: CLIENT_ERRORS.generic, status: 502 });
  });

  it("通信できないとき", async () => {
    const fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await requestAizuchi(body, { fetch })).toEqual({ ok: false, message: CLIENT_ERRORS.network, status: null });
  });

  it("形の違う成功応答は受け取らない", async () => {
    const fetch = async () => jsonResponse({ messages: [], aizuchi_type: "nod_listen", band: "弱" });
    expect(await requestAizuchi(body, { fetch })).toMatchObject({ ok: false, message: CLIENT_ERRORS.invalid });
  });

  it("時間がかかりすぎたら中断する", async () => {
    vi.useFakeTimers();
    try {
      const fetch = (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      const pending = requestAizuchi(body, { fetch, timeoutMs: 1000 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ ok: false, message: CLIENT_ERRORS.timeout, status: null });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("parseReply / errorMessageFrom", () => {
  it("1〜2文、既知の種類とバンドだけを受け取る", () => {
    expect(parseReply({ messages: ["a", "b"], aizuchi_type: "surprise", band: "強" })).not.toBeNull();
    expect(parseReply({ messages: ["a", "b", "c"], aizuchi_type: "surprise", band: "強" })).toBeNull();
    expect(parseReply({ messages: ["a"], aizuchi_type: "question_back", band: "強" })).toBeNull();
    expect(parseReply({ messages: ["a"], aizuchi_type: "surprise", band: "特大" })).toBeNull();
    expect(parseReply({ messages: [" "], aizuchi_type: "surprise", band: "強" })).toBeNull();
    expect(parseReply(null)).toBeNull();
  });

  it("長すぎる・形の違うエラー文言は使わない", () => {
    expect(errorMessageFrom({ error: { message: "x".repeat(500) } })).toBe(CLIENT_ERRORS.generic);
    expect(errorMessageFrom({ error: "oops" })).toBe(CLIENT_ERRORS.generic);
  });
});
