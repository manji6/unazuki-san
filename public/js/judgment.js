// 判定サマリーの表示用ユーティリティ。DOM に依存しない部分だけをここに置く。

const FALLBACK_NOTE = "判定が取れなかったので、いちばん無難な相槌を返しました";

/** 判定が取れなかったときのサマリー（サーバー・クライアントどちらのフォールバックでも同じ文言） */
export const FALLBACK_JUDGMENT = Object.freeze({
  available: false,
  final_type: "nod_listen",
  final_type_label: "うなずき",
  final_band: "弱",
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
  topic_wrap: false,
  anger: false,
  expressed_intensity_level: null,
  expressed_intensity_percent: null,
  expressed_intensity_stages: [],
  follow_up: false,
  steps: [FALLBACK_NOTE],
  gated: false,
  note: FALLBACK_NOTE,
});

/**
 * @typedef {object} JudgmentSummary
 * @property {boolean} available
 * @property {string} final_type
 * @property {string} final_type_label
 * @property {string} final_band
 * @property {string | null} raw_type
 * @property {string | null} raw_type_label
 * @property {{ type: string, label: string, percent: number }[]} top
 * @property {number | null} confidence_percent
 * @property {number | null} is_finished_percent
 * @property {number | null} needs_empathy_percent
 * @property {number | null} intensity_level
 * @property {number | null} intensity_percent
 * @property {{ level: number, percent: number }[]} intensity_stages
 * @property {number | null} stance_shown_percent
 * @property {number | null} self_deprecation_percent
 * @property {number | null} hostility_percent
 * @property {number | null} topic_wrap_percent
 * @property {boolean} topic_wrap
 * @property {boolean} anger
 * @property {number | null} expressed_intensity_level
 * @property {number | null} expressed_intensity_percent
 * @property {{ level: number, percent: number }[]} expressed_intensity_stages
 * @property {boolean} follow_up
 * @property {string[]} steps
 * @property {boolean} gated
 * @property {string | null} note
 */

/**
 * @typedef {object} JudgmentFlow
 * @property {{ tag: string, title: string, body: string }[]} questions
 * @property {string[]} steps
 * @property {string} final
 */

/** @param {unknown} value @returns {value is number} */
const isNum = (value) => typeof value === "number";

/**
 * 判定カードに表示する流れ（質問 → 門番 → 最終）を作る。
 * @param {JudgmentSummary} summary
 * @returns {JudgmentFlow}
 */
export function judgmentFlow(summary) {
  if (!summary.available) {
    const steps = summary.steps.length > 0 ? summary.steps : FALLBACK_JUDGMENT.steps;
    return { questions: [], steps: [...steps], final: "最終: うなずき・弱" };
  }
  const final = summary.anger
    ? "最終: 怒り応答（警告）"
    : summary.topic_wrap
      ? `最終: なるほど型・${summary.final_band}`
      : `最終: ${summary.final_type_label}・${summary.final_band}${summary.follow_up ? "（2連バブル）" : ""}`;
  /** @type {JudgmentFlow["questions"]} */
  const questions = [];
  if (summary.top.length > 0) {
    const candidates = summary.top.map((t) => `${t.label} ${t.percent}%`).join(" / ");
    const confidence = isNum(summary.confidence_percent) ? `\n確信度 ${summary.confidence_percent}%` : "";
    questions.push({ tag: "Choice", title: "種類", body: candidates + confidence });
  }
  if (isNum(summary.is_finished_percent)) {
    questions.push({ tag: "Noul", title: "話し終えたか", body: `${summary.is_finished_percent}%` });
  }
  if (isNum(summary.needs_empathy_percent)) {
    questions.push({ tag: "Noul", title: "同調が要るか", body: `${summary.needs_empathy_percent}%` });
  }
  if (summary.intensity_stages.length > 0) {
    questions.push({
      tag: "Score",
      title: "強さ",
      body: summary.intensity_stages.map((s) => `${s.level}: ${s.percent}%`).join(" "),
    });
  }
  if (isNum(summary.stance_shown_percent)) {
    questions.push({ tag: "Noul", title: "立場・感情の表明", body: `${summary.stance_shown_percent}%` });
  }
  if (summary.expressed_intensity_stages.length > 0) {
    questions.push({
      tag: "Score",
      title: "表明の強さ",
      body: summary.expressed_intensity_stages.map((s) => `${s.level}: ${s.percent}%`).join(" "),
    });
  }
  if (isNum(summary.self_deprecation_percent)) {
    questions.push({ tag: "Noul", title: "自己卑下", body: `${summary.self_deprecation_percent}%` });
  }
  if (isNum(summary.hostility_percent)) {
    questions.push({ tag: "Noul", title: "当たり口調", body: `${summary.hostility_percent}%` });
  }
  if (isNum(summary.topic_wrap_percent)) {
    questions.push({ tag: "Noul", title: "話題の区切り（なるほど型）", body: `${summary.topic_wrap_percent}%` });
  }
  return { questions, steps: [...summary.steps], final };
}
