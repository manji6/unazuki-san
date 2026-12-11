// キャラクターごとの会話状態（メモリ内のみ。リロードで消える）。DOM に依存しない。
import { LIMITS } from "./config.js";
import { FALLBACK_JUDGMENT } from "./judgment.js";

/** 判定を受け取れなかったときに返す相槌の種類と強さ */
export const FALLBACK_TYPE = "nod_listen";
export const FALLBACK_BAND = "弱";

/**
 * @typedef {object} UserMessage
 * @property {number} id
 * @property {"user"} role
 * @property {string} text
 * @typedef {object} FriendMessage
 * @property {number} id
 * @property {"friend"} role
 * @property {string} text
 * @property {number} replyTo 返答元のユーザー発話ID（2連バブルは同じ値）
 * @property {import("./judgment.js").JudgmentSummary} [judgment] 判定サマリー（返信グループの先頭だけ）
 * @typedef {UserMessage | FriendMessage} ChatMessage
 * @typedef {object} Conversation
 * @property {string} characterId
 * @property {ChatMessage[]} messages
 * @property {string | null} lastAizuchiType
 * @property {string[]} recentAizuchiTexts 直近の相槌文（最大2件）
 * @property {number | null} sendingId 送信中のユーザー発話ID
 * @property {boolean} typing
 * @property {string} draft 入力途中の文（相手を切り替えても残す）
 * @property {{ streak: number, pending: number }} empathyChain 共感の連鎖の状態（サーバーが返した値をそのまま持ち回す）
 * @property {boolean} lastReplyWasEmpathy 直前の応答が共感系の相槌だったか
 * @typedef {object} AizuchiRequestBody
 * @property {string} character_id
 * @property {string} latest_user_message
 * @property {{ role: "user" | "friend", text: string }[]} recent_turns
 * @property {number} consecutive_user_messages
 * @property {string | null} last_aizuchi_type
 * @property {string[]} recent_aizuchi_texts
 * @property {{ prev_reply_empathy: boolean, streak: number, pending: number }} empathy_chain
 * @typedef {{ messages: string[], aizuchi_type: string, band: string, anger?: boolean, topic_wrap?: boolean, empathy_chain?: { streak: number, pending: number }, judgment?: import("./judgment.js").JudgmentSummary }} AizuchiReply
 */

/** 文字数（サロゲートペアを1文字として数える。サーバーと同じ数え方） */
export function charLength(/** @type {string} */ text) {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/**
 * 送信前の入力チェック。前後の空白は落とす。
 * @param {string} raw
 * @returns {{ ok: true, text: string } | { ok: false, reason: "empty" | "too_long" }}
 */
export function prepareMessage(raw) {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (charLength(text) > LIMITS.maxMessageChars) return { ok: false, reason: "too_long" };
  return { ok: true, text };
}

/** キャラクターID → 会話 を持つ入れ物 */
export function createChatStore() {
  /** @type {Map<string, Conversation>} */
  const conversations = new Map();
  let nextId = 1;
  return {
    /** @param {string} characterId @returns {Conversation} */
    get(characterId) {
      let conversation = conversations.get(characterId);
      if (!conversation) {
        conversation = {
          characterId,
          messages: [],
          lastAizuchiType: null,
          recentAizuchiTexts: [],
          sendingId: null,
          typing: false,
          draft: "",
          empathyChain: { streak: 0, pending: 0 },
          lastReplyWasEmpathy: false,
        };
        conversations.set(characterId, conversation);
      }
      return conversation;
    },
    /** 表示用メッセージの通し番号 */
    nextId() {
      return nextId++;
    },
  };
}

/** @typedef {ReturnType<typeof createChatStore>} ChatStore */

/** @param {Conversation} conversation */
export function isSending(conversation) {
  return conversation.sendingId !== null;
}

/**
 * ユーザー発話を追加して送信中にする。送信中なら何もしない（二重送信防止）。
 * @param {ChatStore} store
 * @param {Conversation} conversation
 * @param {string} text prepareMessage 済みの文
 * @returns {UserMessage | null}
 */
export function beginSend(store, conversation, text) {
  if (isSending(conversation)) return null;
  /** @type {UserMessage} */
  const message = { id: store.nextId(), role: "user", text };
  conversation.messages.push(message);
  conversation.sendingId = message.id;
  return message;
}

/**
 * 会話履歴を State 用のターン列にする。2連バブルは1ターンにまとめる。
 * @param {ChatMessage[]} messages
 * @returns {{ role: "user" | "friend", text: string }[]}
 */
export function toTurns(messages) {
  /** @type {{ role: "user" | "friend", text: string }[]} */
  const turns = [];
  /** @type {number | null} */
  let lastReplyTo = null;
  for (const message of messages) {
    if (message.role === "friend") {
      const previous = turns.at(-1);
      if (previous && previous.role === "friend" && lastReplyTo === message.replyTo) {
        previous.text = `${previous.text} ${message.text}`;
      } else {
        turns.push({ role: "friend", text: message.text });
      }
      lastReplyTo = message.replyTo;
    } else {
      turns.push({ role: "user", text: message.text });
      lastReplyTo = null;
    }
  }
  return turns;
}

/**
 * /api/aizuchi へ送る本文を作る。対象の発話より前の直近ターンだけを入れる。
 * @param {Conversation} conversation
 * @param {UserMessage} message
 * @returns {AizuchiRequestBody}
 */
export function buildRequest(conversation, message) {
  const index = conversation.messages.indexOf(message);
  const before = index >= 0 ? conversation.messages.slice(0, index) : conversation.messages;
  let consecutive = 1;
  for (let i = before.length - 1; i >= 0 && before[i]?.role === "user"; i--) consecutive++;
  return {
    character_id: conversation.characterId,
    latest_user_message: message.text,
    recent_turns: toTurns(before).slice(-LIMITS.maxRecentTurns),
    consecutive_user_messages: Math.min(consecutive, LIMITS.maxConsecutiveUserMessages),
    last_aizuchi_type: conversation.lastAizuchiType,
    recent_aizuchi_texts: conversation.recentAizuchiTexts.slice(-LIMITS.maxRecentAizuchiTexts),
    empathy_chain: {
      prev_reply_empathy: conversation.lastReplyWasEmpathy,
      streak: conversation.empathyChain.streak,
      pending: conversation.empathyChain.pending,
    },
  };
}

/**
 * 判定を受け取れなかったときの、いちばん無難な相槌（うなずき・弱）。
 * 読み込み済みの選択中キャラクター辞書から、できるだけ直近2回と被らない文を選ぶ。
 * サーバー側のフォールバック（src/decide.ts の fallback と pickText）と同じ考え方。
 * @param {Conversation} conversation
 * @param {{ dictionary: Record<string, Record<string, string[]>> }} character
 * @param {() => number} random 0以上1未満
 * @returns {AizuchiReply | null} セルが空なら null
 */
export function fallbackReply(conversation, character, random) {
  const candidates = character.dictionary[FALLBACK_TYPE]?.[FALLBACK_BAND] ?? [];
  const avoid = conversation.recentAizuchiTexts.slice(-LIMITS.maxRecentAizuchiTexts);
  const fresh = candidates.filter((text) => !avoid.includes(text));
  const pool = fresh.length > 0 ? fresh : candidates;
  const index = Math.min(Math.max(Math.floor(random() * pool.length), 0), pool.length - 1);
  const text = pool[index];
  if (text === undefined) return null;
  return { messages: [text], aizuchi_type: FALLBACK_TYPE, band: FALLBACK_BAND, judgment: { ...FALLBACK_JUDGMENT } };
}

/**
 * 応答を受け取る。種類と直近相槌を更新し、表示する文を返す。
 * 送信中の状態は相槌をすべて表示し終えてから finishSend で解除する。
 * @param {Conversation} conversation
 * @param {AizuchiReply} reply
 * @returns {string[]}
 */
export function acceptReply(conversation, reply) {
  // 怒り応答は相槌ではないので、種類の履歴（last_aizuchi_type）は更新しない
  if (!reply.anger) conversation.lastAizuchiType = reply.aizuchi_type;
  // 共感の連鎖: サーバーが返した状態で置き換える
  if (reply.empathy_chain) conversation.empathyChain = { ...reply.empathy_chain };
  // 直前の応答が共感系か（怒り応答・フォールバックは false）
  conversation.lastReplyWasEmpathy =
    !reply.anger && (reply.aizuchi_type === "empathize_positive" || reply.aizuchi_type === "empathize_negative");
  conversation.recentAizuchiTexts = [...conversation.recentAizuchiTexts, ...reply.messages].slice(
    -LIMITS.maxRecentAizuchiTexts,
  );
  return [...reply.messages];
}

/**
 * 相槌バブルを1つ追加する。
 * @param {ChatStore} store
 * @param {Conversation} conversation
 * @param {number} replyTo
 * @param {string} text
 * @param {import("./judgment.js").JudgmentSummary} [judgment] 返信グループの先頭にだけ渡す
 * @returns {FriendMessage}
 */
export function appendFriendMessage(store, conversation, replyTo, text, judgment) {
  /** @type {FriendMessage} */
  const message = { id: store.nextId(), role: "friend", text, replyTo, ...(judgment ? { judgment } : {}) };
  conversation.messages.push(message);
  return message;
}

/** @param {Conversation} conversation */
export function finishSend(conversation) {
  conversation.typing = false;
  conversation.sendingId = null;
}
