import { bandForLevel, intensityLevel, type Decision } from "./decide";
import type { JevAnswers } from "./jev";
import { AIZUCHI_TYPE_LABELS, type JudgmentSummary } from "./types";

const percent = (value: number): number => Math.round(value * 100);

/** 門番の理由を利用者向けの短い文にする */
const GATE_NOTES: Record<Decision["reason"], string | null> = {
  selected: null,
  not_finished: "話の途中なので、軽いうなずきにしました",
  mid_story_empathy: "共感がはっきりしていたので、弱めの共感にしました",
  low_confidence: "判定の自信が低かったので、軽いうなずきにしました",
  no_empathy_needed: "同調は不要と判断したので、軽いうなずきにしました",
  unavailable: "判定が取れなかったので、いちばん無難な相槌を返しました",
};

/**
 * Jev の判定値と最終決定から、表示用のサマリーを作る。
 * answers が null のときは判定取得失敗（フォールバック）として扱う。
 */
export function buildJudgmentSummary(answers: JevAnswers | null, decision: Decision): JudgmentSummary {
  const base: JudgmentSummary = {
    available: answers !== null,
    final_type: decision.type,
    final_type_label: AIZUCHI_TYPE_LABELS[decision.type],
    final_band: decision.band,
    raw_type: null,
    raw_type_label: null,
    top: [],
    confidence_percent: null,
    is_finished_percent: null,
    needs_empathy_percent: null,
    intensity_level: null,
    intensity_percent: null,
    gated: decision.reason === "not_finished" || decision.reason === "low_confidence" || decision.reason === "no_empathy_needed",
    note: GATE_NOTES[decision.reason],
  };
  if (!answers) return base;

  const top = Object.entries(answers.aizuchiType.probabilities)
    .map(([type, probability]) => {
      const t = type as keyof typeof AIZUCHI_TYPE_LABELS;
      return { type: t, label: AIZUCHI_TYPE_LABELS[t], percent: percent(probability) };
    })
    .sort((a, b) => b.percent - a.percent)
    .slice(0, 3);
  const level = intensityLevel(answers.intensity.probabilities);
  return {
    ...base,
    raw_type: answers.aizuchiType.choice,
    raw_type_label: AIZUCHI_TYPE_LABELS[answers.aizuchiType.choice],
    top,
    confidence_percent: percent(answers.aizuchiType.confidence),
    is_finished_percent: percent(answers.isFinished),
    needs_empathy_percent: percent(answers.needsEmpathy),
    intensity_level: level,
    intensity_percent: percent(answers.intensity.probabilities[level - 1] ?? 0),
    final_band: decision.band ?? bandForLevel(level),
  };
}
