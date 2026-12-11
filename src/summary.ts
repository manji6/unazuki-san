import { bandForLevel, intensityLevel, THRESHOLDS, type Decision } from "./decide";
import type { ChainAdjustment } from "./empathy-chain";
import type { JevAnswers } from "./jev";
import { AIZUCHI_TYPE_LABELS, type JudgmentSummary } from "./types";

const percent = (value: number): number => Math.round(value * 100);

/** 門番の理由を利用者向けの短い文にする */
const GATE_NOTES: Record<Decision["reason"], string | null> = {
  hostility: "当たり口調を検知したので、怒り応答を返しました",
  selected: null,
  not_finished: "話の途中なので、軽いうなずきにしました",
  mid_story_empathy: "共感がはっきりしていたので、弱めの共感にしました",
  low_confidence: "判定の自信が低かったので、軽いうなずきにしました",
  no_empathy_needed: "同調は不要と判断したので、軽いうなずきにしました",
  unavailable: "判定が取れなかったので、いちばん無難な相槌を返しました",
};

const UNAVAILABLE_STEP = "判定が取れなかったので、いちばん無難な相槌を返しました";

/** 連鎖調整のステップ文（番号プレフィックスは付けない） */
const CHAIN_STEP_TEXTS: Record<ChainAdjustment, string> = {
  down: "前回の共感が流れたようなので、強さを一段下げた",
  rest: "前回の共感が続けて流れていたので、今回は共感を休んで軽いうなずきにした",
  safety: "前回の共感が流れていたが、共感の確信度が高いので種類は保ち、強さだけ一段下げた",
};

/** 門番の分岐トレースに、連鎖管理のステップを末尾に足す（selected 経路は⑤〜、それ以外は②） */
function buildSteps(answers: JevAnswers, decision: Decision): string[] {
  const steps = buildGateSteps(answers, decision);
  const adjustment = decision.chain?.adjustment;
  if (!adjustment) return steps;
  const mark = decision.reason === "selected" ? "⑤⑥⑦"[decision.guards.length] : "②";
  steps.push(`${mark} ${CHAIN_STEP_TEXTS[adjustment]}`);
  return steps;
}

/** 門番の分岐トレースを decide.ts の判定順序どおりに作る（answers は非 null） */
function buildGateSteps(answers: JevAnswers, decision: Decision): string[] {
  if (decision.anger) {
    return [`当たり口調を検知（${percent(answers.hostilityToPartner)}%）→ 怒り応答`];
  }
  const { choice, confidence } = answers.aizuchiType;
  const f = percent(answers.isFinished);
  const c = percent(confidence);
  const n = percent(answers.needsEmpathy);
  const t = {
    finished: percent(THRESHOLDS.finished),
    low: percent(THRESHOLDS.lowConfidence),
    empathy: percent(THRESHOLDS.needsEmpathy),
    high: percent(THRESHOLDS.highConfidence),
  };
  const isEmpathy = choice === "empathize_positive" || choice === "empathize_negative";

  if (answers.isFinished < THRESHOLDS.finished) {
    const steps = [`① 話し終えた ${f}% < ${t.finished}% → まだ途中扱い`];
    if (decision.reason === "mid_story_empathy") {
      steps.push(`①' 共感系で確信度 ${c}% ≥ ${t.high}%、同調 ${n}% ≥ ${t.empathy}% → 例外で共感を通す（強さは弱に抑える）`);
    } else if (!isEmpathy) {
      steps.push("①' 種類が共感系ではないため例外なし → うなずき・弱へ");
    } else if (confidence < THRESHOLDS.highConfidence) {
      steps.push(`①' 確信度 ${c}% < ${t.high}% → 例外は使わず、うなずき・弱へ`);
    } else {
      steps.push(`①' 同調 ${n}% < ${t.empathy}% → 例外は使わず、うなずき・弱へ`);
    }
    return steps;
  }

  const steps = [`① 話し終えた ${f}% ≥ ${t.finished}% → 一区切りついた`];
  if (decision.reason === "low_confidence") {
    steps.push(`② 確信度 ${c}% < ${t.low}% → うなずき・弱へ`);
    return steps;
  }
  steps.push(`② 確信度 ${c}% ≥ ${t.low}% → 通過`);
  if (!isEmpathy) {
    steps.push("③ 同調門番は共感系だけが対象 → 通過");
  } else if (answers.needsEmpathy >= THRESHOLDS.needsEmpathy) {
    steps.push(`③ 同調 ${n}% ≥ ${t.empathy}% → 門番を通過`);
  } else if (confidence >= THRESHOLDS.highConfidence) {
    steps.push(`③ 同調 ${n}% < ${t.empathy}% でも確信度 ${c}% ≥ ${t.high}% → 格下げせず通す`);
  } else {
    steps.push(`③ 同調 ${n}% < ${t.empathy}% かつ確信度 ${c}% < ${t.high}% → うなずき・弱へ格下げ`);
  }
  if (decision.reason === "selected") {
    const level = intensityLevel(answers.intensity.probabilities);
    const p = percent(answers.intensity.probabilities[level - 1] ?? 0);
    steps.push(`④ 強さは段階${level}（${p}%）が最頻 → ${bandForLevel(level)}`);
    if (decision.topicWrap) {
      steps.push(`④' 話題の区切り（なるほど型）${percent(answers.topicWrap)}% → 『なるほど』型の相槌に差し替えた`);
    }
    decision.guards.forEach((guard, i) => {
      const mark = "⑤⑥"[i];
      if (guard === "flat_report") {
        steps.push(`${mark} stance ${percent(answers.stanceShown)}%（ほぼ示されていない）・表明の強さは段階1 → 平坦な報告なので弱に抑えた`);
      } else {
        steps.push(`${mark} 自己卑下 ${percent(answers.selfDeprecation)}% → 強さは中までに抑えた`);
      }
    });
  }
  return steps;
}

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
    intensity_stages: [],
    stance_shown_percent: null,
    self_deprecation_percent: null,
    hostility_percent: null,
    topic_wrap_percent: null,
    topic_wrap: decision.topicWrap ?? false,
    anger: decision.anger ?? false,
    expressed_intensity_level: null,
    expressed_intensity_percent: null,
    expressed_intensity_stages: [],
    follow_up: decision.followUp !== null,
    steps: [UNAVAILABLE_STEP],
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
  const expressedLevel = intensityLevel(answers.expressedIntensity.probabilities);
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
    intensity_stages: answers.intensity.probabilities.map((p, i) => ({ level: i + 1, percent: percent(p) })),
    stance_shown_percent: percent(answers.stanceShown),
    self_deprecation_percent: percent(answers.selfDeprecation),
    hostility_percent: percent(answers.hostilityToPartner),
    topic_wrap_percent: percent(answers.topicWrap),
    expressed_intensity_level: expressedLevel,
    expressed_intensity_percent: percent(answers.expressedIntensity.probabilities[expressedLevel - 1] ?? 0),
    expressed_intensity_stages: answers.expressedIntensity.probabilities.map((p, i) => ({ level: i + 1, percent: percent(p) })),
    steps: buildSteps(answers, decision),
  };
}
