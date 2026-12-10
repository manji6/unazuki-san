// クライアント共通の定数。API の上限値はサーバー側（src/validate.ts の LIMITS）と同じ値に保つ。
// 一致していることはテストで確認している。

export const API_PATH = "/api/aizuchi";

export const LIMITS = Object.freeze({
  /** 発話1件の最大文字数 */
  maxMessageChars: 500,
  /** recent_turns の最大件数（直近5ターン分） */
  maxRecentTurns: 10,
  /** recent_aizuchi_texts の最大件数 */
  maxRecentAizuchiTexts: 2,
  /** consecutive_user_messages の最大値 */
  maxConsecutiveUserMessages: 100,
});

/** 相槌の種類（サーバーと同じ5種、表示順） */
export const AIZUCHI_TYPES = Object.freeze([
  "nod_listen",
  "empathize_positive",
  "empathize_negative",
  "surprise",
  "closing",
]);

/** 強さバンド（辞書のキーと同じ） */
export const BANDS = Object.freeze(["弱", "中", "強"]);

/** 種類の短い日本語名（仕組みページ用） */
export const TYPE_LABELS = Object.freeze({
  nod_listen: "うなずき",
  empathize_positive: "うれしい共感",
  empathize_negative: "つらい共感",
  surprise: "おどろき",
  closing: "しめくくり",
});

/** 選択中キャラクターIDだけを保存する localStorage のキー */
export const STORAGE_KEY = "unazuki-san:character-id";

/** タイピング表示の最低時間（この範囲から毎回選ぶ） */
export const TYPING_MIN_MS = 300;
export const TYPING_MAX_MS = 600;
/** 2連バブルの間に挟むタイピング表示の長さ */
export const DOUBLE_BUBBLE_GAP_MS = 450;
/** クライアント側の通信タイムアウト（サーバーの上流タイムアウトより長くする） */
export const REQUEST_TIMEOUT_MS = 20_000;
