import type { JevAnswers } from "./jev";
import {
  applyChainAdjustment,
  evaluateChain,
  isEmpathyType,
  type ChainAdjustment,
  type EmpathyChainState,
  type EmpathyOutcome,
} from "./empathy-chain";
import { TOPIC_WRAP, type AizuchiType, type Band, type Character } from "./types";

/** 判定しきい値（Jev の外で行う決定的なルール） */
export const THRESHOLDS = {
  /** is_finished がこれ未満なら話の途中とみなす */
  finished: 0.5,
  /** タイプの confidence がこれ未満なら頷きに倒す */
  lowConfidence: 0.4,
  /** needs_empathy がこれ未満なら同調不要とみなす */
  needsEmpathy: 0.5,
  /** タイプの confidence がこれ以上なら同調門番で格下げしない */
  highConfidence: 0.8,
  /** 2連バブルの2つ目（共感）に必要な最低確率 */
  followUpEmpathy: 0.1,
  /** stance_shown がこれ未満なら「立場が示されていない」と確信してよい */
  flatStance: 0.15,
  /** self_deprecation がこれ以上なら自己卑下とみなす */
  selfDeprecation: 0.5,
  /** hostility_to_partner がこれ以上なら当たり口調とみなし、怒り応答に切り替える */
  hostility: 0.6,
  /** topic_wrap がこれ以上なら、うなずきを「なるほど」型に差し替える */
  topicWrap: 0.5,
} as const;

export type DecisionReason =
  /** 当たり口調を検知したので、相槌ではなく怒り応答を返す */
  | "hostility"
  | "not_finished"
  /** 話の途中だが、共感の気持ちがはっきりしているので種類を保って弱に抑えた */
  | "mid_story_empathy"
  | "low_confidence"
  | "no_empathy_needed"
  | "selected"
  /** Jev から判定を得られなかった（上流の失敗・タイムアウト・不正応答・設定不足） */
  | "unavailable";

export interface Decision {
  type: AizuchiType;
  band: Band;
  reason: DecisionReason;
  /** 強×surprise のときに続ける共感の種類（なければ null） */
  followUp: "empathize_positive" | "empathize_negative" | null;
  /** 発動したガード（selected 経路のみ。fallback は空） */
  guards: readonly ("flat_report" | "self_deprecation")[];
  /** 当たり口調への怒り応答かどうか（true のときだけ付く。type/band は仮値で、文は anger_responses から選ぶ） */
  anger?: boolean;
  /** 「なるほど」型の辞書に差し替えるか（true のときだけ付く。type/band は変えず、文は topic_wrap セルから選ぶ） */
  topicWrap?: boolean;
  /** 共感の連鎖管理の結果（chain 入力があったときだけ付く。anger のときは付かない） */
  chain?: {
    outcome: EmpathyOutcome | null;
    reason: string | null;
    adjustment: ChainAdjustment | null;
    discarded: boolean;
    nextState: EmpathyChainState;
  };
}

/** 共感の連鎖管理への入力 */
export interface ChainInput {
  state: EmpathyChainState;
  /** 直前の返信が共感系だったか */
  prevReplyEmpathy: boolean;
  userText: string;
}

/**
 * Score の確率分布の argmax（0始まり）を段階1〜5に変換する。
 * 同率の場合は低い段階を採る（控えめな側に倒す）。
 */
export function intensityLevel(probabilities: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < probabilities.length; i++) {
    if ((probabilities[i] ?? 0) > (probabilities[best] ?? 0)) best = i;
  }
  return best + 1;
}

/** 段階1-2=弱 / 3=中 / 4-5=強 */
export function bandForLevel(level: number): Band {
  if (level <= 2) return "弱";
  if (level === 3) return "中";
  return "強";
}

/** いちばん無難な相槌（うなずき・弱）。迷ったときや判定できなかったときに使う。 */
export function fallback(reason: DecisionReason): Decision {
  return { type: "nod_listen", band: "弱", reason, followUp: null, guards: [] };
}

/** 当たり口調への怒り応答。通常の門番・辞書選択より優先する（判定が取れている場合のみ）。 */
export function angerDecision(): Decision {
  return { type: "nod_listen", band: "弱", reason: "hostility", followUp: null, guards: [], anger: true };
}

/** 強×surprise の2つ目に使う共感の種類。どちらも低すぎれば null（1バブルのみ）。 */
export function followUpEmpathy(answers: JevAnswers): Decision["followUp"] {
  const positive = answers.aizuchiType.probabilities.empathize_positive;
  const negative = answers.aizuchiType.probabilities.empathize_negative;
  if (Math.max(positive, negative) < THRESHOLDS.followUpEmpathy) return null;
  if (positive === negative) return null;
  return positive > negative ? "empathize_positive" : "empathize_negative";
}

/** Jev の判定値から最終的な相槌タイプと強さを決める。chainInput があれば共感の連鎖管理も行う。 */
export function decide(answers: JevAnswers, chainInput?: ChainInput): Decision {
  // 当たり口調のゲートキーパーは門番より前に判定する。即発動で、段階的な警告はしない。
  if (answers.hostilityToPartner >= THRESHOLDS.hostility) return angerDecision();

  const decision = decideByGates(answers);
  if (!chainInput) return decision;

  const evaluation = evaluateChain(
    chainInput.state,
    chainInput.prevReplyEmpathy,
    chainInput.userText,
    answers.aizuchiType.choice,
    answers.stanceShown >= 0.5,
  );
  const applied = applyChainAdjustment(decision, evaluation.state, answers.aizuchiType.confidence);
  const adjusted: Decision = applied.adjustment
    ? { ...decision, type: applied.type, band: applied.band, followUp: null }
    : decision;
  return {
    ...adjusted,
    chain: {
      outcome: evaluation.outcome,
      reason: evaluation.reason,
      adjustment: applied.adjustment,
      discarded: evaluation.discarded,
      nextState: applied.state,
    },
  };
}

/** 門番・強さ・ガードによる決定（当たり口調と連鎖管理を除く） */
function decideByGates(answers: JevAnswers): Decision {
  const { choice, confidence } = answers.aizuchiType;

  if (answers.isFinished < THRESHOLDS.finished) {
    // 言いかけでも共感の気持ちがはっきりしていれば、種類は保って強さだけ弱に抑える。
    if (
      (choice === "empathize_positive" || choice === "empathize_negative") &&
      confidence >= THRESHOLDS.highConfidence &&
      answers.needsEmpathy >= THRESHOLDS.needsEmpathy
    ) {
      return { type: choice, band: "弱", reason: "mid_story_empathy", followUp: null, guards: [] };
    }
    return fallback("not_finished");
  }

  if (confidence < THRESHOLDS.lowConfidence) return fallback("low_confidence");

  // 同調門番はタイプが弱いときの安全弁。surprise と closing は通す。
  if (
    (choice === "empathize_positive" || choice === "empathize_negative") &&
    answers.needsEmpathy < THRESHOLDS.needsEmpathy &&
    confidence < THRESHOLDS.highConfidence
  ) {
    return fallback("no_empathy_needed");
  }

  let band = bandForLevel(intensityLevel(answers.intensity.probabilities));
  const guards: ("flat_report" | "self_deprecation")[] = [];

  // フラット報告ガード: 感情が言葉に出ていない平坦な報告は弱に抑える（surprise は除外）
  if (
    band !== "弱" &&
    choice !== "surprise" &&
    answers.stanceShown < THRESHOLDS.flatStance &&
    intensityLevel(answers.expressedIntensity.probabilities) === 1
  ) {
    band = "弱";
    guards.push("flat_report");
  }
  // 自己卑下ガード: 自分を責める発話に強い相槌は重いので中までに抑える
  if (answers.selfDeprecation >= THRESHOLDS.selfDeprecation && band === "強") {
    band = "中";
    guards.push("self_deprecation");
  }

  const followUp = choice === "surprise" && band === "強" ? followUpEmpathy(answers) : null;
  const selected: Decision = { type: choice, band, reason: "selected", followUp, guards };
  // 話題の区切りで「なるほど」型が自然なら、うなずきを差し替える（辞書の差し替えは composeMessages）
  if (choice === "nod_listen" && answers.topicWrap >= THRESHOLDS.topicWrap) selected.topicWrap = true;
  return selected;
}

/** 0以上1未満の乱数を返す関数（テストで差し替え可能） */
export type Random = () => number;

/** 辞書セルから、避けたい文（直近2回など）と被らない文を1つ選ぶ */
export function pickText(candidates: readonly string[], avoid: readonly string[], random: Random): string {
  const fresh = candidates.filter((text) => !avoid.includes(text));
  const pool = fresh.length > 0 ? fresh : candidates;
  const index = Math.min(Math.floor(random() * pool.length), pool.length - 1);
  const text = pool[Math.max(index, 0)];
  if (text === undefined) throw new Error("dictionary cell is empty");
  return text;
}

/** 判定結果と選択中キャラクターの辞書から、表示する相槌文を選ぶ */
export function composeMessages(
  decision: Decision,
  character: Character,
  recentTexts: readonly string[],
  random: Random,
): string[] {
  const avoid = recentTexts.slice(-2);
  // 怒り応答は相槌辞書ではなく専用リストから1文だけ返す（2連バブルなし）
  if (decision.anger) return [pickText(character.anger_responses, avoid, random)];
  // 「なるほど」型は辞書に topic_wrap セルがあるキャラクターだけ。無ければ通常の nod_listen セルに落とす
  const wrapCells = decision.topicWrap ? character.dictionary[TOPIC_WRAP] : undefined;
  const first = pickText((wrapCells ?? character.dictionary[decision.type])[decision.band], avoid, random);
  if (!decision.followUp) return [first];
  const second = pickText(character.dictionary[decision.followUp]["中"], [...avoid, first], random);
  return [first, second];
}
