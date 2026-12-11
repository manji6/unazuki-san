// 仕組みページに載せる実測値と判定ルール。
// 実例と一致率は、最終形（相槌5種）の Questions でサンプル20件を実 Jev に通した結果のみを載せる。
// 値を変える場合は、実測をやり直してから更新すること。

/** 実例1件（サンプル20件のうちの1件）。確率は Jev の返した値。 */
export const EXAMPLE = Object.freeze({
  /** この実例と一致率を測ったときの相手（人物説明が変わると判定が少し動くことがある） */
  measuredWithCharacterId: "unazuki",
  utterance: "推しのライブのチケット当たったんだよね！しかも前から3列目でさ",
  typeProbabilities: Object.freeze({
    nod_listen: 0.07,
    empathize_positive: 0.61,
    empathize_negative: 0.0,
    surprise: 0.32,
    closing: 0.0,
  }),
  selectedType: "empathize_positive",
  confidence: 0.51,
  isFinished: 0.84,
  needsEmpathy: 0.83,
  /** 強さ 段階1〜5 の確率 */
  intensityProbabilities: Object.freeze([0.0, 0.0, 0.27, 0.73, 0.0]),
});

/** サンプル20件での一致率と、外した例 */
export const VALIDATION = Object.freeze({
  samples: 20,
  results: Object.freeze([
    Object.freeze({ label: "相槌の種類", value: "95%" }),
    Object.freeze({ label: "話し終えたか", value: "100%" }),
    Object.freeze({ label: "強さ", value: "85%" }),
  ]),
  missExample: "宝くじで10万円当たってた話は、強さが「強」ではなく「中」止まりだった",
});

/**
 * アプリ側の判定しきい値。サーバー（src/decide.ts の THRESHOLDS）と同じ値に保つ。
 * 一致していることはテストで確認している。
 */
export const THRESHOLDS = Object.freeze({
  finished: 0.5,
  lowConfidence: 0.4,
  needsEmpathy: 0.5,
  highConfidence: 0.8,
  flatStance: 0.15,
  selfDeprecation: 0.5,
  topicWrap: 0.5,
});
