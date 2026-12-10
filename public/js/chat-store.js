// キャラクターごとの会話状態（メモリ内のみ。リロードで消える）。DOM に依存しない。
import { LIMITS } from "./config.js";

/**
 * @typedef {"pending" | "sent" | "failed"} SendStatus
 * @typedef {object} UserMessage
 * @property {number} id
 * @property {"user"} role
 * @property {string} text
 * @property {SendStatus} status
 * @property {string | null} error
 * @typedef {object} FriendMessage
 * @property {number} id
 * @property {"friend"} role
 * @property {string} text
 * @property {number} replyTo 返答元のユーザー発話ID（2連バブルは同じ値）
 * @typedef {UserMessage | FriendMessage} ChatMessage
 * @typedef {object} Conversation
 * @property {string} characterId
 * @property {ChatMessage[]} messages
 * @property {string | null} lastAizuchiType
 * @property {string[]} recentAizuchiTexts 直近の相槌文（最大2件）
 * @property {number | null} sendingId 送信中のユーザー発話ID
 * @property {boolean} typing
 * @property {string} draft 入力途中の文（相手を切り替えても残す）
 * @typedef {object} AizuchiRequestBody
 * @property {string} character_id
 * @property {string} latest_user_message
 * @property {{ role: "user" | "friend", text: string }[]} recent_turns
 * @property {number} consecutive_user_messages
 * @property {string | null} last_aizuchi_type
 * @property {string[]} recent_aizuchi_texts
 * @typedef {{ messages: string[], aizuchi_type: string, band: string }} AizuchiReply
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
  const message = { id: store.nextId(), role: "user", text, status: "pending", error: null };
  conversation.messages.push(message);
  conversation.sendingId = message.id;
  return message;
}

/**
 * 送れなかった発話を再送する。最後の発話が失敗しているときだけ。
 * @param {Conversation} conversation
 * @param {number} messageId
 * @returns {UserMessage | null}
 */
export function beginRetry(conversation, messageId) {
  if (isSending(conversation)) return null;
  const last = conversation.messages.at(-1);
  if (!last || last.role !== "user" || last.id !== messageId || last.status !== "failed") return null;
  last.status = "pending";
  last.error = null;
  conversation.sendingId = last.id;
  return last;
}

/**
 * 再送できるユーザー発話か（失敗していて、その後に何も送っていない）
 * @param {Conversation} conversation
 * @param {ChatMessage} message
 */
export function canRetry(conversation, message) {
  return (
    message.role === "user" &&
    message.status === "failed" &&
    conversation.messages.at(-1) === message &&
    !isSending(conversation)
  );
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
  };
}

/**
 * 送信失敗。発話は消さずに失敗表示にし、再送できるようにする。
 * @param {Conversation} conversation
 * @param {number} messageId
 * @param {string} error 利用者向けメッセージ
 */
export function failSend(conversation, messageId, error) {
  const message = conversation.messages.find((m) => m.id === messageId);
  if (message && message.role === "user") {
    message.status = "failed";
    message.error = error;
  }
  conversation.typing = false;
  if (conversation.sendingId === messageId) conversation.sendingId = null;
}

/**
 * 応答を受け取る。種類と直近相槌を更新し、表示する文を返す。
 * 送信中の状態は相槌をすべて表示し終えてから finishSend で解除する。
 * @param {Conversation} conversation
 * @param {number} messageId
 * @param {AizuchiReply} reply
 * @returns {string[]}
 */
export function acceptReply(conversation, messageId, reply) {
  const message = conversation.messages.find((m) => m.id === messageId);
  if (message && message.role === "user") {
    message.status = "sent";
    message.error = null;
  }
  conversation.lastAizuchiType = reply.aizuchi_type;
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
 * @returns {FriendMessage}
 */
export function appendFriendMessage(store, conversation, replyTo, text) {
  /** @type {FriendMessage} */
  const message = { id: store.nextId(), role: "friend", text, replyTo };
  conversation.messages.push(message);
  return message;
}

/** @param {Conversation} conversation */
export function finishSend(conversation) {
  conversation.typing = false;
  conversation.sendingId = null;
}
