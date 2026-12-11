import { describe, expect, it } from "vitest";
import {
  acceptReply,
  appendFriendMessage,
  beginSend,
  buildRequest,
  createChatStore,
  fallbackReply,
  finishSend,
  isSending,
  prepareMessage,
  toTurns,
} from "../../public/js/chat-store.js";
import { validateAizuchiRequest } from "../../src/validate";
import { makeCharacterData } from "../helpers";

type Store = ReturnType<typeof createChatStore>;
type Conversation = ReturnType<Store["get"]>;

/** 1往復を完了させる */
function exchange(store: Store, conversation: Conversation, text: string, replies: string[], type = "nod_listen") {
  const message = beginSend(store, conversation, text);
  if (!message) throw new Error("send blocked");
  const texts = acceptReply(conversation, { messages: replies, aizuchi_type: type, band: "弱" });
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
    beginSend(store, conversation, "聞いて");
    acceptReply(conversation, { messages: ["うん"], aizuchi_type: "nod_listen", band: "弱" });
    expect(isSending(conversation)).toBe(true);
    finishSend(conversation);
    expect(isSending(conversation)).toBe(false);
  });
});

describe("判定を受け取れなかったときの無難な相槌", () => {
  const character = makeCharacterData("alpha") as { dictionary: Record<string, Record<string, string[]>> };
  const nodWeak = character.dictionary.nod_listen!["弱"]!;

  /** 失敗時と同じ流れ（fallbackReply → acceptReply → 表示）で1往復する */
  function failedExchange(store: Store, conversation: Conversation, text: string, random = () => 0) {
    const message = beginSend(store, conversation, text)!;
    const reply = fallbackReply(conversation, character, random);
    if (!reply) throw new Error("no fallback");
    for (const t of acceptReply(conversation, reply)) appendFriendMessage(store, conversation, message.id, t);
    finishSend(conversation);
    return reply;
  }

  it("選択中キャラクターの nod_listen・弱から1文を返す", () => {
    const conversation = createChatStore().get("alpha");
    const reply = fallbackReply(conversation, character, () => 0);
    expect(reply).toMatchObject({ messages: [nodWeak[0]], aizuchi_type: "nod_listen", band: "弱" });
    expect(reply?.judgment?.available).toBe(false);
    expect(reply?.judgment?.note).toContain("無難な相槌");
  });

  it("直近2回の相槌と被らない文を選ぶ", () => {
    const conversation = createChatStore().get("alpha");
    conversation.recentAizuchiTexts = [nodWeak[0]!, nodWeak[1]!];
    for (let i = 0; i < 20; i++) {
      const reply = fallbackReply(conversation, character, () => i / 20)!;
      expect([nodWeak[0], nodWeak[1]]).not.toContain(reply.messages[0]);
    }
  });

  it("セルの全文が直近と被るならセル全体から選び、空なら null", () => {
    const conversation = createChatStore().get("alpha");
    conversation.recentAizuchiTexts = ["a", "b"];
    const small = { dictionary: { nod_listen: { 弱: ["a", "b"] } } };
    expect(fallbackReply(conversation, small, () => 0)?.messages).toEqual(["a"]);
    expect(fallbackReply(conversation, { dictionary: { nod_listen: { 弱: [] } } }, () => 0)).toBeNull();
    expect(fallbackReply(conversation, { dictionary: {} }, () => 0)).toBeNull();
  });

  it("連続して失敗しても同じ文を連打せず、履歴・last type・直近相槌が nod_listen として一貫する", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    exchange(store, conversation, "あのね", ["alpha:surprise:強:0"], "surprise");

    const texts: string[] = [];
    for (let i = 0; i < 6; i++) {
      // 乱数を固定しても、直近2回を避けるので連打にならない
      const reply = failedExchange(store, conversation, `発話${i}`);
      const text = reply.messages[0]!;
      expect(texts.slice(-2)).not.toContain(text);
      texts.push(text);
      expect(conversation.lastAizuchiType).toBe("nod_listen");
      expect(conversation.recentAizuchiTexts.at(-1)).toBe(text);
    }
    expect(new Set(texts).size).toBeGreaterThanOrEqual(3);

    // 相手のターンとして履歴に残り、次の送信の本文に入る
    expect(conversation.messages.filter((m) => m.role === "friend")).toHaveLength(7);
    expect(isSending(conversation)).toBe(false);
    const next = beginSend(store, conversation, "最新")!;
    const body = buildRequest(conversation, next);
    expect(body.last_aizuchi_type).toBe("nod_listen");
    expect(body.recent_aizuchi_texts).toEqual(texts.slice(-2));
    expect(body.recent_turns.at(-1)).toEqual({ role: "friend", text: texts.at(-1) });
    expect(body.consecutive_user_messages).toBe(1);
    expect(validateAizuchiRequest(body).ok).toBe(true);
  });
});

describe("acceptReply（怒り応答）", () => {
  it("怒り応答では lastAizuchiType を更新しないが、文は直近相槌に残す", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    acceptReply(conversation, { messages: ["うんうん"], aizuchi_type: "surprise", band: "強" });
    expect(conversation.lastAizuchiType).toBe("surprise");
    const texts = acceptReply(conversation, {
      messages: ["ちょっと待って。なんで私にそんな言い方するの？ひどいよ"],
      aizuchi_type: "nod_listen",
      band: "弱",
      anger: true,
    });
    expect(texts).toEqual(["ちょっと待って。なんで私にそんな言い方するの？ひどいよ"]);
    expect(conversation.lastAizuchiType).toBe("surprise");
    expect(conversation.recentAizuchiTexts).toEqual(["うんうん", "ちょっと待って。なんで私にそんな言い方するの？ひどいよ"]);
  });
});

describe("acceptReply（共感の連鎖）", () => {
  it("初期値は { streak: 0, pending: 0 } と lastReplyWasEmpathy: false", () => {
    const conversation = createChatStore().get("alpha");
    expect(conversation.empathyChain).toEqual({ streak: 0, pending: 0 });
    expect(conversation.lastReplyWasEmpathy).toBe(false);
  });

  it("empathy_chain があれば置き換え、共感応答なら true、うなずきなら false", () => {
    const conversation = createChatStore().get("alpha");
    acceptReply(conversation, { messages: ["わかる"], aizuchi_type: "empathize_negative", band: "弱", empathy_chain: { streak: 1, pending: 0 } });
    expect(conversation.empathyChain).toEqual({ streak: 1, pending: 0 });
    expect(conversation.lastReplyWasEmpathy).toBe(true);
    acceptReply(conversation, { messages: ["やったね"], aizuchi_type: "empathize_positive", band: "弱", empathy_chain: { streak: 2, pending: 1 } });
    expect(conversation.empathyChain).toEqual({ streak: 2, pending: 1 });
    expect(conversation.lastReplyWasEmpathy).toBe(true);
    acceptReply(conversation, { messages: ["うん"], aizuchi_type: "nod_listen", band: "弱", empathy_chain: { streak: 0, pending: 0 } });
    expect(conversation.empathyChain).toEqual({ streak: 0, pending: 0 });
    expect(conversation.lastReplyWasEmpathy).toBe(false);
  });

  it("怒り応答は lastReplyWasEmpathy を false にし、empathy_chain が無ければ連鎖は据え置く", () => {
    const conversation = createChatStore().get("alpha");
    acceptReply(conversation, { messages: ["わかる"], aizuchi_type: "empathize_negative", band: "弱", empathy_chain: { streak: 1, pending: 1 } });
    acceptReply(conversation, { messages: ["ひどいよ"], aizuchi_type: "empathize_negative", band: "弱", anger: true });
    expect(conversation.lastReplyWasEmpathy).toBe(false);
    expect(conversation.empathyChain).toEqual({ streak: 1, pending: 1 });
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
      empathy_chain: { prev_reply_empathy: false, streak: 0, pending: 0 },
    });
    expect(validateAizuchiRequest(body).ok).toBe(true);
  });

  it("empathy_chain に直前の共感応答の有無と連鎖の状態を載せる", () => {
    const store = createChatStore();
    const conversation = store.get("alpha");
    conversation.messages.push({ id: store.nextId(), role: "user", text: "やったよ" });
    acceptReply(conversation, {
      messages: ["やったね！"],
      aizuchi_type: "empathize_positive",
      band: "中",
      empathy_chain: { streak: 2, pending: 1 },
    });
    const message = beginSend(store, conversation, "次の話")!;
    const body = buildRequest(conversation, message);
    expect(body.empathy_chain).toEqual({ prev_reply_empathy: true, streak: 2, pending: 1 });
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
    beginSend(store, conversation, "1");
    finishSend(conversation);
    beginSend(store, conversation, "2");
    finishSend(conversation);
    const c = beginSend(store, conversation, "3")!;
    expect(buildRequest(conversation, c).consecutive_user_messages).toBe(3);
  });
});

describe("toTurns", () => {
  it("別々の返答の相槌は別ターンのまま", () => {
    const turns = toTurns([
      { id: 1, role: "user", text: "a" },
      { id: 2, role: "friend", text: "x", replyTo: 1 },
      { id: 3, role: "friend", text: "y", replyTo: 1 },
      { id: 4, role: "user", text: "b" },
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
