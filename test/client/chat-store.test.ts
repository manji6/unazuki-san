import { describe, expect, it } from "vitest";
import {
  acceptReply,
  appendFriendMessage,
  beginRetry,
  beginSend,
  buildRequest,
  canRetry,
  createChatStore,
  failSend,
  finishSend,
  isSending,
  prepareMessage,
  toTurns,
} from "../../public/js/chat-store.js";
import { validateAizuchiRequest } from "../../src/validate";

type Store = ReturnType<typeof createChatStore>;
type Conversation = ReturnType<Store["get"]>;

/** 1往復を完了させる */
function exchange(store: Store, conversation: Conversation, text: string, replies: string[], type = "nod_listen") {
  const message = beginSend(store, conversation, text);
  if (!message) throw new Error("send blocked");
  const texts = acceptReply(conversation, message.id, { messages: replies, aizuchi_type: type, band: "弱" });
  for (const reply of texts) appendFriendMessage(store, conversation, message.id, reply);
  finishSend(conversation);
  return message;
}

describe("prepareMessage", () => {
  it("空白だけの入力は送らない", () => {
    expect(prepareMessage("")).toEqual({ ok: false, reason: "empty" });
    // 全角スペースも空白として扱う（サーバーの検証と同じ trim）
    expect(prepareMessage(" \n\t　")).toEqual({ ok: false, reason: "empty" });
  });

  it("前後の空白を落とし、途中の改行は残す", () => {
    expect(prepareMessage("  ねぇ\n聞いて  ")).toEqual({ ok: true, text: "ねぇ\n聞いて" });
  });

  it("500文字まで送れて、501文字は送らない（絵文字は1文字と数える）", () => {
    expect(prepareMessage("あ".repeat(500)).ok).toBe(true);
    expect(prepareMessage("😀".repeat(500)).ok).toBe(true);
    expect(prepareMessage("あ".repeat(501))).toEqual({ ok: false, reason: "too_long" });
  });
});

describe("送信と二重送信防止", () => {
  it("送信中は次の送信を受け付けない", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    const first = beginSend(store, conversation, "1つ目");
    expect(first).not.toBeNull();
    expect(isSending(conversation)).toBe(true);
    expect(beginSend(store, conversation, "2つ目")).toBeNull();
    expect(conversation.messages).toHaveLength(1);
  });

  it("相槌を表示し終えるまで送信中のまま", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    const message = beginSend(store, conversation, "聞いて")!;
    acceptReply(conversation, message.id, { messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" });
    expect(isSending(conversation)).toBe(true);
    finishSend(conversation);
    expect(isSending(conversation)).toBe(false);
  });
});

describe("エラーと再試行", () => {
  it("失敗してもユーザー発話は残り、同じ発話を再送できる（重複しない）", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    const message = beginSend(store, conversation, "聞いてよ")!;
    failSend(conversation, message.id, "もう一度送ってください。");

    expect(conversation.messages).toHaveLength(1);
    expect(message.status).toBe("failed");
    expect(message.error).toBe("もう一度送ってください。");
    expect(isSending(conversation)).toBe(false);
    expect(canRetry(conversation, message)).toBe(true);

    const retried = beginRetry(conversation, message.id);
    expect(retried).toBe(message);
    expect(message.status).toBe("pending");
    expect(conversation.messages).toHaveLength(1);
    expect(buildRequest(conversation, message)).toMatchObject({
      latest_user_message: "聞いてよ",
      recent_turns: [],
      consecutive_user_messages: 1,
    });
  });

  it("送信中や、後に別の発話を送った失敗は再送できない", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    const failed = beginSend(store, conversation, "1つ目")!;
    failSend(conversation, failed.id, "x");
    const next = beginSend(store, conversation, "2つ目")!;
    expect(beginRetry(conversation, failed.id)).toBeNull();
    expect(canRetry(conversation, failed)).toBe(false);
    // 失敗した発話も「言ったこと」として連続数に入る
    expect(buildRequest(conversation, next)).toMatchObject({
      recent_turns: [{ role: "user", text: "1つ目" }],
      consecutive_user_messages: 2,
    });
  });
});

describe("buildRequest", () => {
  it("サーバーの入力検証を通る形で、対象より前の直近ターンだけを入れる", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    exchange(store, conversation, "ねぇねぇ", ["うんうん"]);
    const message = beginSend(store, conversation, "聞いてよ")!;
    const body = buildRequest(conversation, message);
    expect(body).toEqual({
      character_id: "alpha",
      latest_user_message: "聞いてよ",
      recent_turns: [
        { role: "user", text: "ねぇねぇ" },
        { role: "friend", text: "うんうん" },
      ],
      consecutive_user_messages: 1,
      last_aizuchi_type: "nod_listen",
      recent_aizuchi_texts: ["うんうん"],
    });
    expect(validateAizuchiRequest(body).ok).toBe(true);
  });

  it("直近5ターン（10件）と直近相槌2件に絞る", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    for (let i = 0; i < 8; i++) exchange(store, conversation, `発話${i}`, [`相槌${i}`]);
    const message = beginSend(store, conversation, "最新")!;
    const body = buildRequest(conversation, message);
    expect(body.recent_turns).toHaveLength(10);
    expect(body.recent_turns[0]).toEqual({ role: "user", text: "発話3" });
    expect(body.recent_turns.at(-1)).toEqual({ role: "friend", text: "相槌7" });
    expect(body.recent_aizuchi_texts).toEqual(["相槌6", "相槌7"]);
    expect(validateAizuchiRequest(body).ok).toBe(true);
  });

  it("2連バブルは1ターンにまとめ、直近相槌には2文とも入れる", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    exchange(store, conversation, "宝くじ当たった！", ["えっ、マジで！？", "やったね！"], "surprise");
    const message = beginSend(store, conversation, "しかも1等")!;
    const body = buildRequest(conversation, message);
    expect(body.recent_turns).toEqual([
      { role: "user", text: "宝くじ当たった！" },
      { role: "friend", text: "えっ、マジで！？ やったね！" },
    ]);
    expect(body.last_aizuchi_type).toBe("surprise");
    expect(body.recent_aizuchi_texts).toEqual(["えっ、マジで！？", "やったね！"]);
  });

  it("相槌が返る前に続けて送った数を数える", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    exchange(store, conversation, "あのね", ["うん"]);
    const a = beginSend(store, conversation, "1")!;
    failSend(conversation, a.id, "x");
    const b = beginSend(store, conversation, "2")!;
    failSend(conversation, b.id, "x");
    const c = beginSend(store, conversation, "3")!;
    expect(buildRequest(conversation, c).consecutive_user_messages).toBe(3);
  });
});

describe("toTurns", () => {
  it("別々の返答の相槌は別ターンのまま", () => {
    const turns = toTurns([
      { id: 1, role: "user", text: "a", status: "sent", error: null },
      { id: 2, role: "friend", text: "x", replyTo: 1 },
      { id: 3, role: "friend", text: "y", replyTo: 1 },
      { id: 4, role: "user", text: "b", status: "sent", error: null },
      { id: 5, role: "friend", text: "z", replyTo: 4 },
    ]);
    expect(turns).toEqual([
      { role: "user", text: "a" },
      { role: "friend", text: "x y" },
      { role: "user", text: "b" },
      { role: "friend", text: "z" },
    ]);
  });
});

describe("キャラクターごとの会話", () => {
  it("履歴・last type・直近相槌・下書きが相手ごとに分かれる", () => {
    const store = createChatStore();
    const alpha = store.get("alpha");
    const beta = store.get("beta");
    exchange(store, alpha, "alphaに話す", ["alpha相槌"], "empathize_positive");
    alpha.draft = "書きかけ";

    expect(beta.messages).toEqual([]);
    expect(beta.lastAizuchiType).toBeNull();
    expect(beta.recentAizuchiTexts).toEqual([]);
    expect(beta.draft).toBe("");

    const message = beginSend(store, beta, "betaに話す")!;
    expect(buildRequest(beta, message)).toMatchObject({
      character_id: "beta",
      recent_turns: [],
      last_aizuchi_type: null,
      recent_aizuchi_texts: [],
    });
    // 片方が送信中でも、もう片方は送れる
    expect(beginSend(store, alpha, "alphaにもう一度")).not.toBeNull();

    // 切り替えて戻っても同じ会話が残っている
    expect(store.get("alpha")).toBe(alpha);
    expect(alpha.lastAizuchiType).toBe("empathize_positive");
    expect(alpha.draft).toBe("書きかけ");
  });
});
