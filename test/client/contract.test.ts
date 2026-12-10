// クライアントの組み立てた本文を、実際のサーバーハンドラ（Jev はモック）に通す結合テスト
import { describe, expect, it } from "vitest";
import { requestAizuchi } from "../../public/js/api.js";
import { loadRegistry } from "../../public/js/characters.js";
import {
  acceptReply,
  appendFriendMessage,
  beginSend,
  buildRequest,
  createChatStore,
  fallbackReply,
  finishSend,
} from "../../public/js/chat-store.js";
import { LIMITS as CLIENT_LIMITS } from "../../public/js/config.js";
import { buildMenuItems } from "../../public/js/navigation.js";
import { handleRequest } from "../../src/handler";
import { LIMITS } from "../../src/validate";
import { assetsWith, fixedRandom, jevResponseBody, jsonResponse, mockFetch } from "../helpers";

function setup(jevBody: () => Record<string, unknown> = () => jevResponseBody({ choice: "nod_listen" })) {
  const assets = assetsWith(["alpha", "beta"]);
  const jev = mockFetch(() => jsonResponse(jevBody()));
  const clientFetch = (path: string, init: RequestInit) =>
    handleRequest(new Request(`https://app.test${path}`, init), {
      assets,
      apiKey: "test-key",
      fetch: jev,
      random: fixedRandom(0),
    });
  const loadJson = async (path: string) => {
    const response = await assets.fetch(`https://app.test${path}`);
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  };
  return { jev, clientFetch, loadJson };
}

function sentState(jev: ReturnType<typeof mockFetch>, index: number) {
  const call = jev.calls[index];
  if (!call) throw new Error(`no Jev call #${index}`);
  return JSON.parse(String(call.init.body)).state.conversation;
}

describe("クライアント ↔ サーバー", () => {
  it("上限値がサーバーと同じ", () => {
    expect(CLIENT_LIMITS).toEqual({
      maxMessageChars: LIMITS.maxMessageChars,
      maxRecentTurns: LIMITS.maxRecentTurns,
      maxRecentAizuchiTexts: LIMITS.maxRecentAizuchiTexts,
      maxConsecutiveUserMessages: LIMITS.maxConsecutiveUserMessages,
    });
  });

  it("2人登録で相手を切り替えても、State・辞書・履歴が相手ごとに分かれる", async () => {
    const { jev, clientFetch, loadJson } = setup();
    const registry = await loadRegistry(loadJson);
    expect(buildMenuItems(registry.characters.length, "chat").some((i) => i.id === "switch")).toBe(true);

    const store = createChatStore();

    async function talk(characterId: string, text: string) {
      const conversation = store.get(characterId);
      const message = beginSend(store, conversation, text)!;
      const result = await requestAizuchi(buildRequest(conversation, message), { fetch: clientFetch });
      if (!result) throw new Error("no reply");
      for (const reply of acceptReply(conversation, result)) {
        appendFriendMessage(store, conversation, message.id, reply);
      }
      finishSend(conversation);
      return result;
    }

    const a1 = await talk("alpha", "alphaに1つ目");
    expect(a1.messages[0]).toMatch(/^alpha:nod_listen:/);
    const b1 = await talk("beta", "betaに1つ目");
    expect(b1.messages[0]).toMatch(/^beta:nod_listen:/);
    const a2 = await talk("alpha", "alphaに2つ目");

    // サーバーが Jev に送った State
    expect(sentState(jev, 0)).toMatchObject({ partner: "テスト用の聞き役 alpha", recent_turns: [] });
    expect(sentState(jev, 1)).toMatchObject({
      partner: "テスト用の聞き役 beta",
      recent_turns: [],
      last_aizuchi_type: null,
    });
    expect(sentState(jev, 2)).toMatchObject({
      partner: "テスト用の聞き役 alpha",
      recent_turns: [
        { role: "user", text: "alphaに1つ目" },
        { role: "friend", text: a1.messages[0] },
      ],
      latest_user_message: "alphaに2つ目",
      last_aizuchi_type: "nod_listen",
    });
    // 直近の相槌（alpha の分だけ）を避けて選ばれる
    expect(a2.messages[0]).not.toBe(a1.messages[0]);
    expect(store.get("beta").recentAizuchiTexts).toEqual(b1.messages);
  });

  it("強×surprise の2連バブルを受け取り、次の送信の直近相槌に2文とも入る", async () => {
    const { jev, clientFetch } = setup(() =>
      jevResponseBody({
        choice: "surprise",
        typeProbabilities: { empathize_positive: 0.3, empathize_negative: 0.05 },
        intensityProbabilities: [0, 0, 0, 0.2, 0.8],
      }),
    );
    const store = createChatStore();
    const conversation = store.get("alpha");
    const message = beginSend(store, conversation, "宝くじ当たった！")!;
    const result = await requestAizuchi(buildRequest(conversation, message), { fetch: clientFetch });
    expect(result).toMatchObject({
      messages: ["alpha:surprise:強:0", "alpha:empathize_positive:中:0"],
      aizuchi_type: "surprise",
    });
    if (!result) return;
    for (const text of acceptReply(conversation, result)) {
      appendFriendMessage(store, conversation, message.id, text);
    }
    finishSend(conversation);

    const next = beginSend(store, conversation, "1等だった")!;
    const body = buildRequest(conversation, next);
    expect(body.recent_aizuchi_texts).toEqual(["alpha:surprise:強:0", "alpha:empathize_positive:中:0"]);
    await requestAizuchi(body, { fetch: clientFetch });
    expect(sentState(jev, 1).recent_turns).toEqual([
      { role: "user", text: "宝くじ当たった！" },
      { role: "friend", text: "alpha:surprise:強:0 alpha:empathize_positive:中:0" },
    ]);
  });

  it("上限いっぱいの履歴と長い発話でもサーバーに受け付けられる", async () => {
    const { clientFetch } = setup();
    const store = createChatStore();
    const conversation = store.get("alpha");
    for (let i = 0; i < 12; i++) {
      const m = beginSend(store, conversation, `${"長".repeat(499)}${i % 10}`)!;
      for (const text of acceptReply(conversation, {
        messages: ["x".repeat(100), "y".repeat(100)],
        aizuchi_type: "surprise",
        band: "強",
      })) {
        appendFriendMessage(store, conversation, m.id, text);
      }
      finishSend(conversation);
    }
    const last = beginSend(store, conversation, "😀".repeat(500))!;
    const result = await requestAizuchi(buildRequest(conversation, last), { fetch: clientFetch });
    expect(result).not.toBeNull();
  });
});

describe("判定に失敗しても会話を止めない", () => {
  /** app.js の deliver と同じ流れ: 受け取れなければ辞書から無難な相槌 */
  async function talk(
    store: ReturnType<typeof createChatStore>,
    character: Awaited<ReturnType<typeof loadRegistry>>["characters"][number],
    text: string,
    fetch: (path: string, init: RequestInit) => Promise<Response>,
  ) {
    const conversation = store.get(character.id);
    const message = beginSend(store, conversation, text)!;
    const received = await requestAizuchi(buildRequest(conversation, message), { fetch });
    const reply = received ?? fallbackReply(conversation, character, () => 0);
    if (!reply) throw new Error("no reply");
    for (const t of acceptReply(conversation, reply)) appendFriendMessage(store, conversation, message.id, t);
    finishSend(conversation);
    return reply;
  }

  it("Jev が失敗し続けても、サーバーが直近2回を避けた nod_listen・弱を返し、履歴が一貫する", async () => {
    const assets = assetsWith(["alpha"]);
    const jev = mockFetch(() => new Response("upstream down test-key", { status: 500 }));
    const clientFetch = (path: string, init: RequestInit) =>
      handleRequest(new Request(`https://app.test${path}`, init), {
        assets,
        apiKey: "test-key",
        fetch: jev,
        random: fixedRandom(0),
        logError: () => {},
      });
    const { loadJson } = setup();
    const [character] = (await loadRegistry(loadJson)).characters;
    const store = createChatStore();
    const texts: string[] = [];
    for (let i = 0; i < 4; i++) {
      const reply = await talk(store, character!, `発話${i}`, clientFetch);
      expect(reply).toMatchObject({ aizuchi_type: "nod_listen", band: "弱" });
      expect(reply.messages[0]).toMatch(/^alpha:nod_listen:弱:/);
      expect(texts.slice(-2)).not.toContain(reply.messages[0]);
      texts.push(reply.messages[0]!);
    }
    expect(jev.calls).toHaveLength(4);
    // サーバーが Jev に渡した State にもフォールバックの相槌が相手のターンとして入っている
    expect(sentState(jev, 3)).toMatchObject({
      last_aizuchi_type: "nod_listen",
      recent_turns: expect.arrayContaining([{ role: "friend", text: texts[2] }]),
    });
  });

  it.each([
    ["サーバーが 500", () => Promise.resolve(new Response("oops", { status: 500 }))],
    ["レート制限 429", () => Promise.resolve(jsonResponse({ error: { code: "rate_limited", message: "x" } }, 429))],
    ["不正な成功応答", () => Promise.resolve(jsonResponse({ messages: ["x"], aizuchi_type: "nope", band: "弱" }))],
    ["通信失敗", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("%s でもクライアントが辞書から nod_listen・弱を返す", async (_, respond) => {
    const { loadJson } = setup();
    const [character] = (await loadRegistry(loadJson)).characters;
    const store = createChatStore();
    const conversation = store.get("alpha");
    let calls = 0;
    const fetch = () => {
      calls++;
      return respond();
    };
    const first = await talk(store, character!, "1つ目", fetch);
    const second = await talk(store, character!, "2つ目", fetch);
    const third = await talk(store, character!, "3つ目", fetch);
    expect(calls).toBe(3);
    for (const reply of [first, second, third]) {
      expect(reply).toMatchObject({ messages: [expect.stringMatching(/^alpha:nod_listen:弱:/)], aizuchi_type: "nod_listen", band: "弱" });
      expect(reply.judgment?.available).toBe(false);
      expect(reply.judgment?.note).toContain("無難な相槌");
    }
    expect(second.messages[0]).not.toBe(first.messages[0]);
    expect(third.messages[0]).not.toBe(first.messages[0]);
    expect(third.messages[0]).not.toBe(second.messages[0]);
    expect(conversation.lastAizuchiType).toBe("nod_listen");
    expect(conversation.messages.map((m) => m.role)).toEqual(["user", "friend", "user", "friend", "user", "friend"]);
  });
});
