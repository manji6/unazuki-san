import { describe, expect, it } from "vitest";
import { AIZUCHI_TYPES as CLIENT_TYPES, BANDS as CLIENT_BANDS, TYPE_LABELS } from "../../public/js/config.js";
import { parseCharacter } from "../../public/js/characters.js";
import { EXAMPLE, THRESHOLDS as CLIENT_THRESHOLDS, VALIDATION } from "../../public/js/mechanism-data.js";
import {
  bandForLevel,
  buildMatrix,
  intensityLevel,
  percent,
  totalTexts,
  uniformCellCount,
  walkGates,
} from "../../public/js/mechanism-model.js";
import unazuki from "../../public/characters/unazuki.json";
import { decide, THRESHOLDS } from "../../src/decide";
import type { JevAnswers } from "../../src/jev";
import { AIZUCHI_TYPES, BANDS, type AizuchiType } from "../../src/types";
import { makeCharacterData } from "../helpers";

type Levels = [number, number, number, number, number];

function answers(
  choice: AizuchiType,
  confidence: number,
  isFinished: number,
  needsEmpathy: number,
  intensity: Levels,
): JevAnswers {
  const probabilities = Object.fromEntries(AIZUCHI_TYPES.map((t) => [t, t === choice ? confidence : 0])) as Record<
    AizuchiType,
    number
  >;
  return {
    aizuchiType: { choice, confidence, probabilities },
    isFinished,
    needsEmpathy,
    intensity: { score: 0, confidence: 0.5, probabilities: intensity },
  };
}

describe("サーバーとの一致", () => {
  it("種類・バンド・しきい値がサーバーと同じ", () => {
    expect([...CLIENT_TYPES]).toEqual([...AIZUCHI_TYPES]);
    expect([...CLIENT_BANDS]).toEqual([...BANDS]);
    expect(Object.keys(TYPE_LABELS).sort()).toEqual([...AIZUCHI_TYPES].sort());
    expect(CLIENT_THRESHOLDS).toEqual({
      finished: THRESHOLDS.finished,
      lowConfidence: THRESHOLDS.lowConfidence,
      needsEmpathy: THRESHOLDS.needsEmpathy,
      highConfidence: THRESHOLDS.highConfidence,
    });
  });

  it("門番の説明（walkGates）がサーバーの decide() と同じ結果になる", () => {
    const values = [0, 0.39, 0.4, 0.49, 0.5, 0.79, 0.8, 1];
    const intensities: Levels[] = [
      [1, 0, 0, 0, 0],
      [0, 0.6, 0.4, 0, 0],
      [0, 0, 1, 0, 0],
      [0, 0, 0.27, 0.73, 0],
      [0, 0, 0, 0.5, 0.5],
      [0.2, 0.2, 0.2, 0.2, 0.2],
    ];
    let cases = 0;
    for (const type of AIZUCHI_TYPES) {
      for (const confidence of values) {
        for (const isFinished of [0.49, 0.5]) {
          for (const needsEmpathy of [0.49, 0.5]) {
            for (const intensity of intensities) {
              const server = decide(answers(type, confidence, isFinished, needsEmpathy, intensity));
              const client = walkGates({
                selectedType: type,
                confidence,
                isFinished,
                needsEmpathy,
                intensityProbabilities: intensity,
              });
              expect({ type: client.type, band: client.band }).toEqual({ type: server.type, band: server.band });
              cases++;
            }
          }
        }
      }
    }
    expect(cases).toBeGreaterThan(900);
  });

  it("言いかけでも共感がはっきりしていれば、図解も種類を保って「弱」", () => {
    const walk = walkGates({
      selectedType: "empathize_negative",
      confidence: 0.94,
      isFinished: 0.25,
      needsEmpathy: 0.84,
      intensityProbabilities: [0, 0, 0, 1, 0],
    });
    expect(walk).toMatchObject({ type: "empathize_negative", band: "弱", level: null });
    expect(walk.steps).toEqual([{ id: "finished", passed: false, skipped: false }]);
  });

  it("Score の argmax とバンド", () => {
    expect(intensityLevel([0, 0, 0.27, 0.73, 0])).toBe(4);
    expect(intensityLevel([0.5, 0.5, 0, 0, 0])).toBe(1);
    expect([1, 2, 3, 4, 5].map(bandForLevel)).toEqual(["弱", "弱", "中", "強", "強"]);
  });
});

describe("実例（最終5種版の実測値）", () => {
  it("確率の合計が1で、選ばれた種類が最大", () => {
    const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
    expect(sum(Object.values(EXAMPLE.typeProbabilities))).toBeCloseTo(1, 5);
    expect(sum(EXAMPLE.intensityProbabilities)).toBeCloseTo(1, 5);
    const top = Object.entries(EXAMPLE.typeProbabilities).sort((a, b) => b[1] - a[1])[0]?.[0];
    expect(top).toBe(EXAMPLE.selectedType);
  });

  it("門番を通ると うれしい共感 ×「強」（段階4）になる", () => {
    const walk = walkGates(EXAMPLE);
    expect(walk).toMatchObject({ type: "empathize_positive", band: "強", level: 4 });
    expect(walk.steps.every((s) => s.passed)).toBe(true);
  });

  it("検証の数字は実測の3項目と外した例1件", () => {
    expect(VALIDATION.samples).toBe(20);
    expect(VALIDATION.results.map((r) => r.value)).toEqual(["95%", "100%", "85%"]);
    expect(VALIDATION.missExample).toContain("宝くじ");
    expect(percent(0.61)).toBe("61%");
  });
});

describe("辞書マトリクス", () => {
  it("宇奈月さんの辞書から 5種 × 3バンド = 15セル、各セル先頭の文", () => {
    const character = parseCharacter(unazuki, "unazuki")!;
    const rows = buildMatrix(character.dictionary);
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.cells.length === 3)).toBe(true);
    expect(rows[0]?.cells.map((c) => c.text)).toEqual(
      ["弱", "中", "強"].map((band) => unazuki.dictionary.nod_listen[band as "弱"][0]),
    );
    expect(uniformCellCount(rows)).toBe(6);
    expect(totalTexts(rows)).toBe(90);
  });

  it("キャラクターを切り替えると代表文も追随する", () => {
    const alpha = parseCharacter(makeCharacterData("alpha"), "alpha")!;
    const beta = parseCharacter(makeCharacterData("beta"), "beta")!;
    expect(buildMatrix(alpha.dictionary)[3]?.cells[2]?.text).toBe("alpha:surprise:強:0");
    expect(buildMatrix(beta.dictionary)[3]?.cells[2]?.text).toBe("beta:surprise:強:0");
  });
});
