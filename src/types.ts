/** 相槌の種類（Jev の aizuchi_type の選択肢と同じ5種） */
export const AIZUCHI_TYPES = [
  "nod_listen",
  "empathize_positive",
  "empathize_negative",
  "surprise",
  "closing",
] as const;
export type AizuchiType = (typeof AIZUCHI_TYPES)[number];

/** 強さバンド（辞書のキーと同じ） */
export const BANDS = ["弱", "中", "強"] as const;
export type Band = (typeof BANDS)[number];

export type Dictionary = Record<AizuchiType, Record<Band, readonly string[]>>;

export interface Character {
  id: string;
  display_name: string;
  avatar: string;
  profile: string;
  partner_description: string;
  tone: string;
  dictionary: Dictionary;
}

export interface CharacterIndex {
  default_character_id: string;
  characters: string[];
}

export type TurnRole = "user" | "friend";

export interface Turn {
  role: TurnRole;
  text: string;
}

/** クライアントから受け取るリクエスト本文 */
export interface AizuchiRequest {
  character_id: string;
  latest_user_message: string;
  recent_turns: Turn[];
  consecutive_user_messages: number;
  last_aizuchi_type: AizuchiType | null;
  recent_aizuchi_texts: string[];
}

/** クライアントへ返す応答本文 */
export interface AizuchiResponse {
  messages: string[];
  aizuchi_type: AizuchiType;
  band: Band;
}

export function isAizuchiType(value: unknown): value is AizuchiType {
  return typeof value === "string" && (AIZUCHI_TYPES as readonly string[]).includes(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
