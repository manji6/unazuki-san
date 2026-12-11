import { readFileSync } from "node:fs";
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
  extra: { stance?: number; expressed?: Levels; selfDeprecation?: number; topicWrap?: number } = {},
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
    stanceShown: extra.stance ?? 0.9,
    selfDeprecation: extra.selfDeprecation ?? 0.1,
    hostilityToPartner: 0.05,
    topicWrap: extra.topicWrap ?? 0.1,
    expressedIntensity: { score: 0, confidence: 0.5, probabilities: extra.expressed ?? [0, 0, 1, 0, 0] },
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
      flatStance: THRESHOLDS.flatStance,
      selfDeprecation: THRESHOLDS.selfDeprecation,
      topicWrap: THRESHOLDS.topicWrap,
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

  it("話題の区切り（topicWrap）は nod_listen のときだけ発動し、walkGates が decide() と一致する", () => {
    const mid: Levels = [0, 0, 1, 0, 0];
    for (const type of AIZUCHI_TYPES) {
      for (const topicWrap of [0.49, 0.5, 0.9]) {
        const server = decide(answers(type, 0.9, 0.9, 0.9, mid, { topicWrap }));
        const client = walkGates({
          selectedType: type,
          confidence: 0.9,
          isFinished: 0.9,
          needsEmpathy: 0.9,
          intensityProbabilities: mid,
          topicWrap,
        });
        const expected = type === "nod_listen" && topicWrap >= THRESHOLDS.topicWrap;
        expect(server.topicWrap === true, `${type}/${topicWrap}`).toBe(expected);
        expect(client.topicWrap === true, `${type}/${topicWrap}`).toBe(expected);
        // true のときだけキーが付く（type/band は変えない）
        expect("topicWrap" in client, `${type}/${topicWrap}`).toBe(expected);
        expect({ type: client.type, band: client.band }).toEqual({ type: server.type, band: server.band });
      }
    }
  });

  it("ガードが発動する入力でも walkGates が decide() と一致する", () => {
    const flat: Levels = [1, 0, 0, 0, 0];
    const mid: Levels = [0, 0, 1, 0, 0];
    const strong: Levels = [0, 0, 0, 1, 0];
    interface Case {
      name: string;
      type: AizuchiType;
      isFinished?: number;
      confidence?: number;
      needsEmpathy?: number;
      intensity: Levels;
      stance: number;
      expressed: Levels;
      selfDeprecation: number;
      band: string;
      guards: string[];
    }
    const base = { stance: 0.1, expressed: flat, selfDeprecation: 0.1 };
    const cases: Case[] = [
      { ...base, name: "フラット 中→弱", type: "nod_listen", intensity: mid, band: "弱", guards: ["flat_report"] },
      { ...base, name: "フラット 強→弱", type: "empathize_positive", intensity: strong, band: "弱", guards: ["flat_report"] },
      { ...base, name: "surprise 除外", type: "surprise", intensity: strong, band: "強", guards: [] },
      { ...base, name: "stance が境界以上", type: "nod_listen", intensity: mid, stance: 0.15, band: "中", guards: [] },
      { ...base, name: "表出が段階1でない", type: "nod_listen", intensity: mid, expressed: [0, 1, 0, 0, 0], band: "中", guards: [] },
      { ...base, name: "元から弱", type: "nod_listen", intensity: flat, band: "弱", guards: [] },
      { ...base, name: "自己卑下 強→中", type: "empathize_negative", intensity: strong, stance: 0.9, expressed: mid, selfDeprecation: 0.5, band: "中", guards: ["self_deprecation"] },
      { ...base, name: "自己卑下でも中は据え置き", type: "empathize_negative", intensity: mid, stance: 0.9, expressed: mid, selfDeprecation: 0.9, band: "中", guards: [] },
      { ...base, name: "両方絡む（フラットが先に弱へ）", type: "empathize_negative", intensity: strong, selfDeprecation: 0.9, band: "弱", guards: ["flat_report"] },
      { ...base, name: "surprise 強 + 自己卑下", type: "surprise", intensity: strong, selfDeprecation: 0.9, band: "中", guards: ["self_deprecation"] },
      { ...base, name: "未完でガード無効", type: "nod_listen", isFinished: 0.3, intensity: strong, selfDeprecation: 0.9, band: "弱", guards: [] },
      { ...base, name: "低確信でガード無効", type: "nod_listen", confidence: 0.3, intensity: strong, selfDeprecation: 0.9, band: "弱", guards: [] },
      { ...base, name: "同調門番で倒れてガード無効", type: "empathize_positive", confidence: 0.6, needsEmpathy: 0.1, intensity: strong, selfDeprecation: 0.9, band: "弱", guards: [] },
    ];
    for (const c of cases) {
      const confidence = c.confidence ?? 0.9;
      const isFinished = c.isFinished ?? 0.9;
      const needsEmpathy = c.needsEmpathy ?? 0.9;
      const server = decide(
        answers(c.type, confidence, isFinished, needsEmpathy, c.intensity, {
          stance: c.stance,
          expressed: c.expressed,
          selfDeprecation: c.selfDeprecation,
        }),
      );
      const client = walkGates({
        selectedType: c.type,
        confidence,
        isFinished,
        needsEmpathy,
        intensityProbabilities: c.intensity,
        stanceShown: c.stance,
        expressedProbabilities: c.expressed,
        selfDeprecation: c.selfDeprecation,
      });
      expect({ name: c.name, type: client.type, band: client.band }).toEqual({
        name: c.name,
        type: server.type,
        band: server.band,
      });
      expect(client.band, c.name).toBe(c.band);
      expect([...server.guards], c.name).toEqual(c.guards);
      const clientGuards = client.steps.filter((s) => s.id === "flat_report" || s.id === "self_deprecation");
      expect(clientGuards.map((s) => s.id), c.name).toEqual(c.guards);
    }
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

describe("仕組みページの文言（9つの質問・後段ガード）", () => {
  const source = readFileSync("public/js/how-view.js", "utf8");

  it("質問数が9つで、追加の質問は数値例なしの別セクションにある", () => {
    expect(source).toContain("Jev に9つの質問を1回で聞く");
    expect(source).toContain("9つの質問（実例）");
    expect(source).not.toContain("7つの質問");
    expect(source).not.toContain("4つの質問（実例）");
    expect(source).not.toContain("Jev に4つの質問");
    expect(source).not.toContain("あとから足した3つの質問");
    expect(source).toContain("あとから足した質問");
    expect(source).toContain("話題の区切りとして『なるほど』が合う？");
    expect(source).toContain('"topic_wrap": { "type": "noul"');
    expect(source).toContain('"hostility_to_partner": { "type": "noul"');
  });

  it("後段のガード2つと is_finished の物差しが説明されている", () => {
    expect(source).toContain("フラット報告ガード");
    expect(source).toContain("自己卑下ガード");
    expect(source).toContain("前置き・予告だけの発話");
    expect(source).toContain("「〜て」「〜し」は文脈しだい");
  });

  it("共感の連鎖管理（反応を見て次の共感の強さを調整する）が説明されている", () => {
    expect(source).toContain("次の共感を1段弱めます");
    expect(source).toContain("共感を1回休んで軽いうなずきに退きます");
    expect(source).toContain("話題が変わったらこの調整は持ち越さず");
    expect(source).toContain("共感が受け止められたものとして扱います");
  });
});

describe("辞書マトリクス", () => {
  it("宇奈月さんの辞書から 6行（5種＋なるほど）× 3バンド = 18セル、各セル先頭の文", () => {
    const character = parseCharacter(unazuki, "unazuki")!;
    const rows = buildMatrix(character.dictionary);
    expect(rows).toHaveLength(6);
    const wrap = rows[5]!;
    expect(wrap.type).toBe("topic_wrap");
    expect(wrap.label).toBe("なるほど");
    expect(wrap.cells.map((c) => c.text)).toEqual(
      ["弱", "中", "強"].map((band) => unazuki.dictionary.topic_wrap[band as "弱"][0]),
    );
    expect(rows.every((r) => r.cells.length === 3)).toBe(true);
    expect(rows[0]?.cells.map((c) => c.text)).toEqual(
      ["弱", "中", "強"].map((band) => unazuki.dictionary.nod_listen[band as "弱"][0]),
    );
    expect(uniformCellCount(rows)).toBe(6);
    expect(totalTexts(rows)).toBe(108);
  });

  it("キャラクターを切り替えると代表文も追随する", () => {
    const alpha = parseCharacter(makeCharacterData("alpha"), "alpha")!;
    const beta = parseCharacter(makeCharacterData("beta"), "beta")!;
    expect(buildMatrix(alpha.dictionary)[3]?.cells[2]?.text).toBe("alpha:surprise:強:0");
    expect(buildMatrix(beta.dictionary)[3]?.cells[2]?.text).toBe("beta:surprise:強:0");
  });
});
