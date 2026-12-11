// 仕組みページの図に使う値を組み立てる（DOM に依存しない）。
// 門番の判定はサーバーの decide() と同じ順序・しきい値で再現し、テストで一致を確認している。
import { AIZUCHI_TYPES, BANDS, TYPE_LABELS } from "./config.js";
import { THRESHOLDS } from "./mechanism-data.js";

/**
 * 確率を「61%」の形にする。
 * @param {number} p
 */
export function percent(p) {
  return `${Math.round(p * 100)}%`;
}

/**
 * Score の確率分布の argmax を段階1〜5にする（同率は低い段階）。
 * @param {readonly number[]} probabilities
 */
export function intensityLevel(probabilities) {
  let best = 0;
  for (let i = 1; i < probabilities.length; i++) {
    if ((probabilities[i] ?? 0) > (probabilities[best] ?? 0)) best = i;
  }
  return best + 1;
}

/**
 * 段階1-2=弱 / 3=中 / 4-5=強
 * @param {number} level
 */
export function bandForLevel(level) {
  if (level <= 2) return "弱";
  if (level === 3) return "中";
  return "強";
}

/**
 * @typedef {object} GateInput
 * @property {string} selectedType
 * @property {number} confidence
 * @property {number} isFinished
 * @property {number} needsEmpathy
 * @property {readonly number[]} intensityProbabilities
 * @property {number} [stanceShown] 未指定ならフラット報告ガードは発動しない
 * @property {readonly number[]} [expressedProbabilities] 未指定ならフラット報告ガードを評価しない
 * @property {number} [selfDeprecation] 未指定は 0
 * @property {number} [topicWrap] 話題の区切り（なるほど型）の確率。未指定なら発動しない
 * @typedef {{ id: "finished" | "confidence" | "empathy" | "flat_report" | "self_deprecation", passed: boolean, skipped: boolean }} GateStep
 * @typedef {{ steps: GateStep[], type: string, band: string, level: number | null, topicWrap?: true }} GateWalk
 */

/**
 * 門番を順に通したときの経路と、最終的な種類・強さ。
 * @param {GateInput} input
 * @returns {GateWalk}
 */
export function walkGates(input) {
  /** @type {GateStep[]} */
  const steps = [];
  const fallback = () => ({ steps, type: "nod_listen", band: "弱", level: null });

  const isEmpathy = input.selectedType === "empathize_positive" || input.selectedType === "empathize_negative";

  const finished = input.isFinished >= THRESHOLDS.finished;
  steps.push({ id: "finished", passed: finished, skipped: false });
  if (!finished) {
    // 言いかけでも共感の気持ちがはっきりしていれば、種類は保って弱に抑える。
    const clearEmpathy =
      isEmpathy &&
      input.confidence >= THRESHOLDS.highConfidence &&
      input.needsEmpathy >= THRESHOLDS.needsEmpathy;
    return clearEmpathy ? { steps, type: input.selectedType, band: "弱", level: null } : fallback();
  }

  const confident = input.confidence >= THRESHOLDS.lowConfidence;
  steps.push({ id: "confidence", passed: confident, skipped: false });
  if (!confident) return fallback();

  if (isEmpathy) {
    const passed =
      input.needsEmpathy >= THRESHOLDS.needsEmpathy || input.confidence >= THRESHOLDS.highConfidence;
    steps.push({ id: "empathy", passed, skipped: false });
    if (!passed) return fallback();
  } else {
    steps.push({ id: "empathy", passed: true, skipped: true });
  }

  const level = intensityLevel(input.intensityProbabilities);
  let band = bandForLevel(level);

  // フラット報告ガード: 感情が言葉に出ていない平坦な報告は弱に抑える（surprise は除外）
  if (
    input.stanceShown !== undefined &&
    input.stanceShown < THRESHOLDS.flatStance &&
    input.expressedProbabilities !== undefined &&
    intensityLevel(input.expressedProbabilities) === 1 &&
    input.selectedType !== "surprise" &&
    band !== "弱"
  ) {
    band = "弱";
    steps.push({ id: "flat_report", passed: false, skipped: false });
  }
  // 自己卑下ガード: 自分を責める発話に強い相槌は重いので中までに抑える
  if ((input.selfDeprecation ?? 0) >= THRESHOLDS.selfDeprecation && band === "強") {
    band = "中";
    steps.push({ id: "self_deprecation", passed: false, skipped: false });
  }

  // 話題の区切り: うなずきのままなら「なるほど」型に差し替える（type/band は変えない。true のときだけ付ける）
  if (input.selectedType === "nod_listen" && (input.topicWrap ?? 0) >= (THRESHOLDS.topicWrap ?? 0.5)) {
    return { steps, type: input.selectedType, band, level, topicWrap: true };
  }

  return { steps, type: input.selectedType, band, level };
}

/**
 * @typedef {{ band: string, text: string, count: number }} MatrixCell
 * @typedef {{ type: string, label: string, cells: MatrixCell[] }} MatrixRow
 */

/**
 * 選択中キャラクターの辞書から、5種 × 強さ3バンドの表を作る。代表文は各セルの先頭の文。
 * @param {Record<string, Record<string, string[]>>} dictionary
 * @returns {MatrixRow[]}
 */
export function buildMatrix(dictionary) {
  /** @param {string} type @param {string} label @returns {MatrixRow} */
  const row = (type, label) => ({
    type,
    label,
    cells: BANDS.map((band) => {
      const texts = dictionary[type]?.[band] ?? [];
      return { band, text: texts[0] ?? "", count: texts.length };
    }),
  });
  const rows = AIZUCHI_TYPES.map((type) => row(type, TYPE_LABELS[/** @type {keyof typeof TYPE_LABELS} */ (type)]));
  // 辞書に topic_wrap があるときだけ「なるほど」の行を足す
  if (dictionary.topic_wrap) rows.push(row("topic_wrap", "なるほど"));
  return rows;
}

/**
 * 全セルの文の数が同じならその数、ばらばらなら null。
 * @param {MatrixRow[]} rows
 * @returns {number | null}
 */
export function uniformCellCount(rows) {
  const counts = new Set(rows.flatMap((row) => row.cells.map((cell) => cell.count)));
  return counts.size === 1 ? [...counts][0] ?? null : null;
}

/**
 * 辞書の文の総数
 * @param {MatrixRow[]} rows
 */
export function totalTexts(rows) {
  return rows.reduce((sum, row) => sum + row.cells.reduce((s, cell) => s + cell.count, 0), 0);
}
