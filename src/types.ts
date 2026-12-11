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

/** 「なるほど」型の辞書キー（相槌5種とは別の任意キー） */
export const TOPIC_WRAP = "topic_wrap";

export type Dictionary = Record<AizuchiType, Record<Band, readonly string[]>> & {
  topic_wrap?: Record<Band, readonly string[]>;
};

export interface Character {
  id: string;
  display_name: string;
  avatar: string;
  profile: string;
  partner_description: string;
  tone: string;
  dictionary: Dictionary;
  /** 当たり口調を検知したときに返す怒り応答（相槌辞書とは独立の文リスト） */
  anger_responses: readonly string[];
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
  /** 共感の連鎖管理の状態（クライアントが前回応答の値を引き継ぐ。無ければ初期状態として扱う） */
  empathy_chain?: { prev_reply_empathy: boolean; streak: number; pending: number };
}

/** 種類の短い日本語名（クライアントの TYPE_LABELS と同じ） */
export const AIZUCHI_TYPE_LABELS: Record<AizuchiType, string> = {
  nod_listen: "うなずき",
  empathize_positive: "うれしい共感",
  empathize_negative: "つらい共感",
  surprise: "おどろき",
  closing: "しめくくり",
};

/** 表示用の判定サマリー（各返信の情報アイコンで見せる。生JSONや criteria は含めない） */
export interface JudgmentSummary {
  available: boolean;
  final_type: AizuchiType;
  final_type_label: string;
  final_band: Band;
  /** Jev が選んだ生タイプ（判定が取れなかったときは null） */
  raw_type: AizuchiType | null;
  raw_type_label: string | null;
  /** Jev のタイプ確率の上位（最大3件、percent は整数） */
  top: { type: AizuchiType; label: string; percent: number }[];
  /** Jev のタイプ判定の確信度（aizuchi_type.confidence を % 化。判定が取れなかったときは null） */
  confidence_percent: number | null;
  is_finished_percent: number | null;
  needs_empathy_percent: number | null;
  /** 強さの段階（Score argmax、1〜5）とその確率 */
  intensity_level: number | null;
  intensity_percent: number | null;
  /** Score の段階1〜5すべての確率（percent は整数。判定なしは空配列） */
  intensity_stages: { level: number; percent: number }[];
  /** 発話に本人の評価・感情が示されている確率（stance_shown を % 化） */
  stance_shown_percent: number | null;
  /** 自己卑下の確率（self_deprecation を % 化） */
  self_deprecation_percent: number | null;
  /** 聞き手への当たり口調の確率（hostility_to_partner を % 化） */
  hostility_percent: number | null;
  /** 話題の区切り（なるほど型）の確率（topic_wrap を % 化。判定が取れなかったときは null） */
  topic_wrap_percent: number | null;
  /** 「なるほど」型に差し替えたか */
  topic_wrap: boolean;
  /** 当たり口調を検知して怒り応答を返したか */
  anger: boolean;
  /** 発話に表れた感情の強さ（Score argmax、1〜5）とその確率 */
  expressed_intensity_level: number | null;
  expressed_intensity_percent: number | null;
  expressed_intensity_stages: { level: number; percent: number }[];
  /** 2連バブル（共感の追い打ち）があるか */
  follow_up: boolean;
  /** 門番の分岐トレース（実際に通った分岐だけ、実値入りの文） */
  steps: string[];
  /** 門番で最終タイプをうなずきに倒したか */
  gated: boolean;
  /** 門番の理由やフォールバックの説明（なければ null） */
  note: string | null;
}

/** クライアントへ返す応答本文 */
export interface AizuchiResponse {
  messages: string[];
  aizuchi_type: AizuchiType;
  band: Band;
  /** 当たり口調への怒り応答のとき true（このとき aizuchi_type は表示用の仮値で、last_aizuchi_type は更新しない） */
  anger: boolean;
  /** 「なるほど」型の辞書に差し替えたとき true */
  topic_wrap: boolean;
  /** 共感の連鎖管理の状態（クライアントは次のリクエストへ引き継ぐ） */
  empathy_chain: { streak: number; pending: number };
  judgment: JudgmentSummary;
}

export function isAizuchiType(value: unknown): value is AizuchiType {
  return typeof value === "string" && (AIZUCHI_TYPES as readonly string[]).includes(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
