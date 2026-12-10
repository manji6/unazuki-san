// 判定サマリーの表示用ユーティリティ。DOM に依存しない部分だけをここに置く。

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
  gated: false,
  note: "判定が取れなかったので、いちばん無難な相槌を返しました",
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
 * @property {boolean} gated
 * @property {string | null} note
 */

/**
 * 判定カードに表示する行を作る。
 * @param {JudgmentSummary} summary
 * @returns {string[]}
 */
export function judgmentLines(summary) {
  if (!summary.available) {
    return ["判定は取れませんでした", summary.note ?? FALLBACK_JUDGMENT.note];
  }
  const lines = [`最終: ${summary.final_type_label}・${summary.final_band}`];
  if (summary.top.length > 0) {
    lines.push(`Jevの候補: ${summary.top.map((t) => `${t.label} ${t.percent}%`).join(" / ")}`);
  }
  if (summary.confidence_percent !== null && summary.confidence_percent !== undefined) {
    lines.push(`判定の確信度: ${summary.confidence_percent}%`);
  }
  if (summary.is_finished_percent !== null && summary.needs_empathy_percent !== null) {
    lines.push(`話し終えた ${summary.is_finished_percent}% ・ 同調 ${summary.needs_empathy_percent}%`);
  }
  if (summary.intensity_level !== null && summary.intensity_percent !== null) {
    lines.push(`強さ: 段階${summary.intensity_level}（${summary.intensity_percent}%）→ ${summary.final_band}`);
  }
  if (summary.note) lines.push(summary.note);
  return lines;
}
