import type { AizuchiType, Band } from "./types";

/**
 * 共感の連鎖管理（Jev への新規質問は足さない、決定的なルール）。
 * 直前の返信が共感だったとき、今回のユーザー発話がその共感を「承認」したか「流した」かを
 * 発話テキストと既存の判定値だけで読み取り、流れが続くときは次の共感を控えめにする。
 */

export interface EmpathyChainState {
  /** 共感が流れた（not_ratified）連続回数 */
  streak: number;
  /** 次の共感に適用する持ち越し調整の強さ（0 なら調整なし） */
  pending: number;
}
export type EmpathyOutcome = "ratified" | "not_ratified" | "unknown";
export type ChainAdjustment = "down" | "rest" | "safety";
export interface ChainEvaluation {
  outcome: EmpathyOutcome | null; // 直前が共感でなければ null
  reason: string | null;
  discarded: boolean; // 話題転換で持ち越し調整を破棄したか
  state: EmpathyChainState; // 評価後の状態（調整の消費前）
}

export const TOPIC_CHANGE_MARKERS = ["そういえば", "話変わるけど", "あ、そうだ", "それより", "別件だけど", "ところで"] as const;
/** 持ち越し調整の破棄判定用（話題の転換・復帰を示す標識） */
export const TOPIC_SHIFT_MARKERS = [...TOPIC_CHANGE_MARKERS, "話に戻ると", "元の話に戻ると"] as const;
export const ACCEPTANCE_MARKERS = [
  "そうなんだよね",
  "わかってくれる",
  "ほんとそれ",
  "そうそう、",
  "うん、そうなの",
  "聞いてくれてありがとう",
] as const;
export const GRATITUDE_MARKER = "ありがとう";
export const BARE_SHORT: ReadonlySet<string> = new Set(["うん", "そっか", "ああ", "へえ", "うんうん", "ふーん", "あー"]);

/** 共感系のタイプ（連鎖管理の対象） */
export function isEmpathyType(type: AizuchiType): boolean {
  return type === "empathize_positive" || type === "empathize_negative";
}

function includesAny(text: string, markers: readonly string[]): boolean {
  return markers.some((marker) => text.includes(marker));
}

function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/** 直前の共感に対するユーザー発話の受け止め方を、決められた順序で判定する */
export function detectOutcome(
  text: string,
  judgedType: AizuchiType,
  stanceShown: boolean,
): { outcome: EmpathyOutcome; reason: string } {
  if (includesAny(text, TOPIC_CHANGE_MARKERS)) return { outcome: "not_ratified", reason: "話題転換標識" };
  if (judgedType === "closing" && text.includes(GRATITUDE_MARKER)) {
    // 本人決定の例外: 感謝＋締めは承認扱い
    return { outcome: "ratified", reason: "感謝＋締め" };
  }
  if (judgedType === "closing") return { outcome: "not_ratified", reason: "締め方向の発話" };
  if (includesAny(text, ACCEPTANCE_MARKERS)) return { outcome: "ratified", reason: "共感への明示的な受け" };
  const sentence = text.trim().replace(/[。…・]+$/u, "");
  if (BARE_SHORT.has(sentence) || codePointLength(sentence) <= 3) {
    return { outcome: "not_ratified", reason: "極端に短い相槌返しのみ" };
  }
  if (stanceShown && codePointLength(sentence) >= 10) {
    return { outcome: "ratified", reason: "同じ話題の継続＋stance継続（深掘り）" };
  }
  return { outcome: "unknown", reason: "どちらとも読めない" };
}

/** 今回のユーザー発話で連鎖の状態を更新する（調整の消費は applyChainAdjustment で行う） */
export function evaluateChain(
  prev: EmpathyChainState,
  prevReplyEmpathy: boolean,
  text: string,
  judgedType: AizuchiType,
  stanceShown: boolean,
): ChainEvaluation {
  let { streak, pending } = prev;
  let outcome: EmpathyOutcome | null = null;
  let reason: string | null = null;
  let raised = false; // このターンで新しい調整が立ったか

  if (prevReplyEmpathy) {
    const detected = detectOutcome(text, judgedType, stanceShown);
    outcome = detected.outcome;
    reason = detected.reason;
    if (outcome === "not_ratified") {
      streak += 1;
      pending = streak;
      raised = true;
    } else if (outcome === "ratified") {
      streak = 0;
      pending = 0;
    }
  }

  // 本人決定: 話題が変わったら持ち越しの調整は破棄する（新しい調整が立ったターンは対象外）
  let discarded = false;
  if (!raised && pending > 0 && includesAny(text, TOPIC_SHIFT_MARKERS)) {
    pending = 0;
    streak = 0;
    discarded = true;
  }

  return { outcome, reason, discarded, state: { streak, pending } };
}

export interface ChainAdjustmentResult {
  type: AizuchiType;
  band: Band;
  adjustment: ChainAdjustment | null;
  /** 調整の消費後の状態（調整したら pending は 0。streak は保持） */
  state: EmpathyChainState;
}

function bandDown(band: Band): Band {
  if (band === "強") return "中";
  return "弱";
}

/** 持ち越しの調整を共感系の相槌に適用する。適用したら pending を消費する。 */
export function applyChainAdjustment(
  decision: { type: AizuchiType; band: Band },
  state: EmpathyChainState,
  confidence: number,
): ChainAdjustmentResult {
  if (!isEmpathyType(decision.type) || state.pending === 0) {
    return { type: decision.type, band: decision.band, adjustment: null, state };
  }
  const consumed = { streak: state.streak, pending: 0 };
  if (state.pending >= 2 && confidence < 0.8) {
    return { type: "nod_listen", band: "弱", adjustment: "rest", state: consumed };
  }
  if (state.pending >= 2) {
    return { type: decision.type, band: bandDown(decision.band), adjustment: "safety", state: consumed };
  }
  return { type: decision.type, band: bandDown(decision.band), adjustment: "down", state: consumed };
}
