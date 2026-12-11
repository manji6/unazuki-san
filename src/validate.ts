import { isAizuchiType, isPlainObject, type AizuchiRequest, type Turn } from "./types";

/** 入力の上限値。クライアントもこの値に合わせる。 */
export const LIMITS = {
  /** リクエスト本文の最大バイト数 */
  maxBodyBytes: 32 * 1024,
  /** 発話1件の最大文字数 */
  maxMessageChars: 500,
  /** recent_turns の最大件数（直近5ターン分 = ユーザー5件 + 相手5件） */
  maxRecentTurns: 10,
  /** recent_aizuchi_texts の最大件数 */
  maxRecentAizuchiTexts: 2,
  /** 相槌文1件の最大文字数 */
  maxAizuchiTextChars: 100,
  /** consecutive_user_messages の最大値 */
  maxConsecutiveUserMessages: 100,
} as const;

/** キャラクターID: 英小文字で始まる英小文字・数字・ハイフン・アンダースコア（最大32文字） */
export const CHARACTER_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

export function isValidCharacterId(value: unknown): value is string {
  return typeof value === "string" && CHARACTER_ID_PATTERN.test(value);
}

const REQUEST_KEYS = [
  "character_id",
  "latest_user_message",
  "recent_turns",
  "consecutive_user_messages",
  "last_aizuchi_type",
  "recent_aizuchi_texts",
] as const;

/** リクエストの任意キー（無くてもよい） */
const OPTIONAL_REQUEST_KEYS = ["empathy_chain"] as const;

const TURN_KEYS = ["role", "text"] as const;
const EMPATHY_CHAIN_KEYS = ["prev_reply_empathy", "streak", "pending"] as const;
const EMPATHY_CHAIN_MAX = 10;

function isChainCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= EMPATHY_CHAIN_MAX;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/** 文字数（サロゲートペアを1文字として数える） */
function charLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

function hasExactKeys(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key)) return `unknown field: ${key}`;
  }
  for (const key of keys) {
    if (!Object.hasOwn(obj, key)) return `missing field: ${key}`;
  }
  return null;
}

function validateText(value: unknown, field: string, maxChars: number): string | null {
  if (typeof value !== "string") return `${field} must be a string`;
  if (value.trim().length === 0) return `${field} must not be empty`;
  if (charLength(value) > maxChars) return `${field} is too long`;
  return null;
}

function validateTurn(value: unknown, index: number): ValidationResult<Turn> {
  const field = `recent_turns[${index}]`;
  if (!isPlainObject(value)) return fail(`${field} must be an object`);
  const keyError = hasExactKeys(value, TURN_KEYS);
  if (keyError) return fail(`${field}: ${keyError}`);
  if (value.role !== "user" && value.role !== "friend") return fail(`${field}.role is invalid`);
  const textError = validateText(value.text, `${field}.text`, LIMITS.maxMessageChars);
  if (textError) return fail(textError);
  return { ok: true, value: { role: value.role, text: value.text as string } };
}

/** パース済み JSON を検証し、型付きのリクエストにする。未知フィールドは拒否する。 */
export function validateAizuchiRequest(body: unknown): ValidationResult<AizuchiRequest> {
  if (!isPlainObject(body)) return fail("body must be a JSON object");
  // 必須キーはすべて必要。許可するのは必須＋任意キーだけ
  for (const key of Object.keys(body)) {
    if (!(REQUEST_KEYS as readonly string[]).includes(key) && !(OPTIONAL_REQUEST_KEYS as readonly string[]).includes(key)) {
      return fail(`unknown field: ${key}`);
    }
  }
  for (const key of REQUEST_KEYS) {
    if (!Object.hasOwn(body, key)) return fail(`missing field: ${key}`);
  }

  if (!isValidCharacterId(body.character_id)) return fail("character_id is invalid");

  const messageError = validateText(
    body.latest_user_message,
    "latest_user_message",
    LIMITS.maxMessageChars,
  );
  if (messageError) return fail(messageError);

  if (!Array.isArray(body.recent_turns)) return fail("recent_turns must be an array");
  if (body.recent_turns.length > LIMITS.maxRecentTurns) return fail("recent_turns has too many items");
  const turns: Turn[] = [];
  for (const [i, raw] of body.recent_turns.entries()) {
    const result = validateTurn(raw, i);
    if (!result.ok) return result;
    turns.push(result.value);
  }

  const consecutive = body.consecutive_user_messages;
  if (
    typeof consecutive !== "number" ||
    !Number.isInteger(consecutive) ||
    consecutive < 1 ||
    consecutive > LIMITS.maxConsecutiveUserMessages
  ) {
    return fail("consecutive_user_messages is invalid");
  }

  const lastType = body.last_aizuchi_type;
  if (lastType !== null && !isAizuchiType(lastType)) return fail("last_aizuchi_type is invalid");

  if (!Array.isArray(body.recent_aizuchi_texts)) return fail("recent_aizuchi_texts must be an array");
  if (body.recent_aizuchi_texts.length > LIMITS.maxRecentAizuchiTexts) {
    return fail("recent_aizuchi_texts has too many items");
  }
  const recentTexts: string[] = [];
  for (const [i, raw] of body.recent_aizuchi_texts.entries()) {
    const error = validateText(raw, `recent_aizuchi_texts[${i}]`, LIMITS.maxAizuchiTextChars);
    if (error) return fail(error);
    recentTexts.push(raw as string);
  }

  let chain: AizuchiRequest["empathy_chain"];
  if (Object.hasOwn(body, "empathy_chain")) {
    const raw = body.empathy_chain;
    if (!isPlainObject(raw)) return fail("empathy_chain must be an object");
    const chainKeyError = hasExactKeys(raw, EMPATHY_CHAIN_KEYS);
    if (chainKeyError) return fail(`empathy_chain: ${chainKeyError}`);
    if (typeof raw.prev_reply_empathy !== "boolean") return fail("empathy_chain.prev_reply_empathy is invalid");
    if (!isChainCount(raw.streak)) return fail("empathy_chain.streak is invalid");
    if (!isChainCount(raw.pending)) return fail("empathy_chain.pending is invalid");
    chain = { prev_reply_empathy: raw.prev_reply_empathy, streak: raw.streak, pending: raw.pending };
  }

  return {
    ok: true,
    value: {
      character_id: body.character_id,
      latest_user_message: body.latest_user_message as string,
      recent_turns: turns,
      consecutive_user_messages: consecutive,
      last_aizuchi_type: lastType,
      recent_aizuchi_texts: recentTexts,
      ...(chain ? { empathy_chain: chain } : {}),
    },
  };
}
