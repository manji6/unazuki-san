import { describe, expect, it } from "vitest";
import {
  THRESHOLDS,
  bandForLevel,
  composeMessages,
  decide,
  followUpEmpathy,
  intensityLevel,
  pickText,
} from "../src/decide";
import { validateCharacter } from "../src/characters";
import { parseJevAnswers, type JevAnswers } from "../src/jev";
import { fixedRandom, jevResponseBody, makeCharacterData, type AnswerOptions } from "./helpers";

function answers(options: AnswerOptions = {}): JevAnswers {
  const parsed = parseJevAnswers(jevResponseBody(options));
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

const character = (() => {
  const result = validateCharacter(makeCharacterData("tester"), "tester");
  if (!result.ok) throw new Error(result.reason);
  return result.value;
})();

describe("Score argmax と強さバンド", () => {
  it.each([
    [[1, 0, 0, 0, 0], 1, "弱"],
    [[0, 1, 0, 0, 0], 2, "弱"],
    [[0, 0, 1, 0, 0], 3, "中"],
    [[0, 0, 0, 1, 0], 4, "強"],
    [[0, 0, 0, 0, 1], 5, "強"],
  ] as const)("確率 %j → 段階 %i（%s）", (probabilities, level, band) => {
    expect(intensityLevel(probabilities)).toBe(level);
    expect(bandForLevel(level)).toBe(band);
  });

  it("加重平均ではなく argmax を使う（実例: 2.58 でも段階4=強）", () => {
    expect(intensityLevel([0, 0.02, 0.37, 0.61, 0])).toBe(4);
  });

  it("2位との差がわずかでも argmax を採る（中/強の境界）", () => {
    expect(intensityLevel([0, 0, 0.5, 0.5001, 0])).toBe(4);
    expect(intensityLevel([0, 0.5001, 0.4999, 0, 0])).toBe(2);
  });

  it("同率なら低い段階を採る", () => {
    expect(intensityLevel([0, 0.5, 0.5, 0, 0])).toBe(2);
    expect(intensityLevel([0, 0, 0.5, 0.5, 0])).toBe(3);
  });
});

describe("判定ルール", () => {
  it("is_finished < 0.5 は nod_listen・弱", () => {
    const d = decide(answers({ choice: "surprise", isFinished: 0.49, intensityProbabilities: [0, 0, 0, 0, 1] }));
    expect(d).toEqual({ type: "nod_listen", band: "弱", reason: "not_finished", followUp: null, guards: [] });
  });

  it("is_finished = 0.5 は話し終えたとみなす", () => {
    expect(decide(answers({ choice: "closing", isFinished: 0.5 })).reason).toBe("selected");
  });

  it("confidence < 0.4 は nod_listen・弱", () => {
    const d = decide(answers({ choice: "empathize_negative", confidence: 0.39 }));
    expect(d).toMatchObject({ type: "nod_listen", band: "弱", reason: "low_confidence" });
  });

  it("confidence = 0.4 は低信頼とみなさない", () => {
    expect(decide(answers({ choice: "closing", confidence: 0.4 })).type).toBe("closing");
  });

  it("is_finished の判定が confidence より先", () => {
    expect(decide(answers({ isFinished: 0.1, confidence: 0.1 })).reason).toBe("not_finished");
  });

  it.each(["empathize_positive", "empathize_negative"] as const)(
    "%s で needs_empathy < 0.5 かつ confidence < 0.8 なら頷きに倒す",
    (choice) => {
      const d = decide(answers({ choice, needsEmpathy: 0.49, confidence: 0.79 }));
      expect(d).toMatchObject({ type: "nod_listen", band: "弱", reason: "no_empathy_needed" });
    },
  );

  it.each(["empathize_positive", "empathize_negative"] as const)(
    "%s で confidence >= 0.8 なら同調門番で格下げしない",
    (choice) => {
      const d = decide(answers({ choice, needsEmpathy: 0.1, confidence: 0.8 }));
      expect(d).toMatchObject({ type: choice, band: "中", reason: "selected" });
    },
  );

  it("needs_empathy = 0.5 なら同調門番を通る", () => {
    expect(decide(answers({ choice: "empathize_positive", needsEmpathy: 0.5, confidence: 0.5 })).type).toBe(
      "empathize_positive",
    );
  });

  it("surprise は同調門番を素通りする", () => {
    const d = decide(answers({ choice: "surprise", needsEmpathy: 0.0, confidence: 0.5 }));
    expect(d).toMatchObject({ type: "surprise", band: "中", reason: "selected" });
  });

  it("closing は同調門番で潰さない", () => {
    const d = decide(answers({ choice: "closing", needsEmpathy: 0.0, confidence: 0.5 }));
    expect(d).toMatchObject({ type: "closing", reason: "selected" });
  });

  it("nod_listen が選ばれたときは強さもそのまま使う", () => {
    const d = decide(answers({ choice: "nod_listen", intensityProbabilities: [0, 0, 0, 0.9, 0.1] }));
    expect(d).toMatchObject({ type: "nod_listen", band: "強" });
  });

  it("実例（推しのライブ）は empathize_positive・強", () => {
    const d = decide(
      answers({
        choice: "empathize_positive",
        confidence: 0.52,
        typeProbabilities: { nod_listen: 0.16, empathize_positive: 0.6, empathize_negative: 0, surprise: 0.24, closing: 0 },
        isFinished: 0.75,
        needsEmpathy: 0.79,
        intensityProbabilities: [0, 0.02, 0.37, 0.61, 0],
      }),
    );
    expect(d).toMatchObject({ type: "empathize_positive", band: "強", followUp: null });
  });
});

describe("言いかけの共感（is_finished < 0.5）", () => {
  it.each([
    ["でもさー、その日どうしても外せない仕事が入っちゃいそうで…", 0.94, 0.84, 0.25],
    ["行けないかも知れない…", 0.96, 0.82, 0.46],
  ] as const)("実例「%s」は empathize_negative・弱", (_text, confidence, needsEmpathy, isFinished) => {
    const d = decide(answers({ choice: "empathize_negative", confidence, needsEmpathy, isFinished }));
    expect(d).toEqual({ type: "empathize_negative", band: "弱", reason: "mid_story_empathy", followUp: null, guards: [] });
  });

  it.each([
    [[0, 0, 1, 0, 0]],
    [[0, 0, 0, 0.2, 0.8]],
  ] as const)("ポジティブな言いかけは強さ %j でも empathize_positive・弱に抑える", (intensity) => {
    const d = decide(
      answers({
        choice: "empathize_positive",
        confidence: 0.9,
        needsEmpathy: 0.8,
        isFinished: 0.3,
        intensityProbabilities: [...intensity],
      }),
    );
    expect(d).toEqual({ type: "empathize_positive", band: "弱", reason: "mid_story_empathy", followUp: null, guards: [] });
  });

  it.each(["empathize_positive", "empathize_negative"] as const)(
    "%s でも confidence < 0.8 なら nod_listen・弱",
    (choice) => {
      const d = decide(answers({ choice, confidence: 0.79, needsEmpathy: 0.9, isFinished: 0.3 }));
      expect(d).toEqual({ type: "nod_listen", band: "弱", reason: "not_finished", followUp: null, guards: [] });
    },
  );

  it.each(["empathize_positive", "empathize_negative"] as const)(
    "%s でも needs_empathy < 0.5 なら nod_listen・弱",
    (choice) => {
      const d = decide(answers({ choice, confidence: 0.95, needsEmpathy: 0.49, isFinished: 0.3 }));
      expect(d).toEqual({ type: "nod_listen", band: "弱", reason: "not_finished", followUp: null, guards: [] });
    },
  );

  it.each(["surprise", "closing", "nod_listen"] as const)("%s の途中は高 confidence でも nod_listen・弱", (choice) => {
    const d = decide(
      answers({ choice, confidence: 0.99, needsEmpathy: 0.99, isFinished: 0.3, intensityProbabilities: [0, 0, 0, 0, 1] }),
    );
    expect(d).toEqual({ type: "nod_listen", band: "弱", reason: "not_finished", followUp: null, guards: [] });
  });

  it("confidence ちょうど 0.8・needs_empathy ちょうど 0.5 は種類を保つ", () => {
    const d = decide(
      answers({
        choice: "empathize_negative",
        confidence: THRESHOLDS.highConfidence,
        needsEmpathy: THRESHOLDS.needsEmpathy,
        isFinished: 0.49,
        intensityProbabilities: [0, 0, 0, 1, 0],
      }),
    );
    expect(d).toMatchObject({ type: "empathize_negative", band: "弱", reason: "mid_story_empathy" });
  });

  it("is_finished >= 0.5 では従来どおり強さをそのまま使う", () => {
    const d = decide(
      answers({
        choice: "empathize_negative",
        confidence: 0.9,
        needsEmpathy: 0.9,
        isFinished: 0.5,
        intensityProbabilities: [0, 0, 0, 1, 0],
      }),
    );
    expect(d).toMatchObject({ type: "empathize_negative", band: "強", reason: "selected" });
  });
});

describe("2連バブル（強×surprise）", () => {
  const strong: [number, number, number, number, number] = [0, 0, 0, 0.2, 0.8];

  it("ポジティブが高ければ 驚き→empathize_positive・中", () => {
    const d = decide(
      answers({ choice: "surprise", intensityProbabilities: strong, typeProbabilities: { empathize_positive: 0.3, empathize_negative: 0.05 } }),
    );
    expect(d).toMatchObject({ type: "surprise", band: "強", followUp: "empathize_positive" });
  });

  it("ネガティブが高ければ 驚き→empathize_negative・中", () => {
    const d = decide(
      answers({ choice: "surprise", intensityProbabilities: strong, typeProbabilities: { empathize_positive: 0.02, empathize_negative: 0.25 } }),
    );
    expect(d.followUp).toBe("empathize_negative");
  });

  it("どちらも極端に低ければ驚きの1バブルだけ", () => {
    const d = decide(
      answers({ choice: "surprise", intensityProbabilities: strong, typeProbabilities: { empathize_positive: 0.05, empathize_negative: 0.09 } }),
    );
    expect(d).toMatchObject({ type: "surprise", band: "強", followUp: null });
  });

  it("しきい値ちょうどなら共感を続ける", () => {
    const a = answers({ typeProbabilities: { empathize_positive: THRESHOLDS.followUpEmpathy, empathize_negative: 0 } });
    expect(followUpEmpathy(a)).toBe("empathize_positive");
  });

  it("ポジ・ネガ同率なら方向が決まらないので1バブルだけ", () => {
    const a = answers({ typeProbabilities: { empathize_positive: 0.3, empathize_negative: 0.3 } });
    expect(followUpEmpathy(a)).toBeNull();
  });

  it("surprise でも中なら1バブル", () => {
    const d = decide(answers({ choice: "surprise", intensityProbabilities: [0, 0, 1, 0, 0], typeProbabilities: { empathize_positive: 0.4 } }));
    expect(d.followUp).toBeNull();
  });

  it("強でも surprise 以外なら1バブル", () => {
    const d = decide(answers({ choice: "empathize_positive", intensityProbabilities: strong }));
    expect(d.followUp).toBeNull();
  });

  it("2連のときは 驚き・強 → 共感・中 の2文を返す", () => {
    const messages = composeMessages(
      { type: "surprise", band: "強", reason: "selected", followUp: "empathize_negative", guards: [] },
      character,
      [],
      fixedRandom(0),
    );
    expect(messages).toEqual(["tester:surprise:強:0", "tester:empathize_negative:中:0"]);
  });
});

describe("ガード（selected 経路の後段）", () => {
  const flat: AnswerOptions = { stanceShown: 0.1, expressedProbabilities: [1, 0, 0, 0, 0] };
  const mid: [number, number, number, number, number] = [0, 0, 1, 0, 0];
  const strong: [number, number, number, number, number] = [0, 0, 0, 1, 0];
  const weak: [number, number, number, number, number] = [0, 1, 0, 0, 0];

  it("ガードが発動しない通常ケースは guards が空", () => {
    expect(decide(answers({ choice: "empathize_positive", intensityProbabilities: strong })).guards).toEqual([]);
  });

  it.each([
    ["中", mid],
    ["強", strong],
  ] as const)("フラット報告で %s → 弱（flat_report）", (_, intensityProbabilities) => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities, ...flat }));
    expect(d).toMatchObject({ type: "empathize_negative", band: "弱", reason: "selected", guards: ["flat_report"] });
  });

  it("元が弱ならフラット報告ガードは発動扱いにしない", () => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities: weak, ...flat }));
    expect(d).toMatchObject({ band: "弱", guards: [] });
  });

  it("surprise はフラット報告ガードの対象外", () => {
    const d = decide(answers({ choice: "surprise", intensityProbabilities: strong, ...flat }));
    expect(d).toMatchObject({ type: "surprise", band: "強", guards: [] });
  });

  it("stance_shown が 0.15 以上ならフラット報告ガードは発動しない（境界）", () => {
    const d = decide(answers({ choice: "closing", intensityProbabilities: strong, ...flat, stanceShown: 0.15 }));
    expect(d).toMatchObject({ band: "強", guards: [] });
    const below = decide(answers({ choice: "closing", intensityProbabilities: strong, ...flat, stanceShown: 0.149 }));
    expect(below).toMatchObject({ band: "弱", guards: ["flat_report"] });
  });

  it("expressed_intensity が段階2以上ならフラット報告ガードは発動しない", () => {
    const d = decide(
      answers({ choice: "closing", intensityProbabilities: strong, ...flat, expressedProbabilities: [0, 1, 0, 0, 0] }),
    );
    expect(d).toMatchObject({ band: "強", guards: [] });
  });

  it("自己卑下で 強 → 中（self_deprecation）。0.5 ちょうどで発動", () => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities: strong, selfDeprecation: 0.5 }));
    expect(d).toMatchObject({ band: "中", reason: "selected", guards: ["self_deprecation"] });
    expect(decide(answers({ choice: "empathize_negative", intensityProbabilities: strong, selfDeprecation: 0.49 })).band).toBe(
      "強",
    );
  });

  it.each([
    ["弱", weak],
    ["中", mid],
  ] as const)("自己卑下でも元が %s なら変化なし", (band, intensityProbabilities) => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities, selfDeprecation: 0.9 }));
    expect(d).toMatchObject({ band, guards: [] });
  });

  it("両ガードが並ぶことはない（フラット報告で弱になった後は自己卑下は何もしない）", () => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities: strong, selfDeprecation: 0.9, ...flat }));
    expect(d).toMatchObject({ band: "弱", guards: ["flat_report"] });
  });

  it("surprise×強 が自己卑下で中に落ちると2連バブルにならない（最終 band で判定）", () => {
    const d = decide(
      answers({
        choice: "surprise",
        intensityProbabilities: strong,
        selfDeprecation: 0.9,
        typeProbabilities: { empathize_negative: 0.3 },
      }),
    );
    expect(d).toMatchObject({ type: "surprise", band: "中", followUp: null, guards: ["self_deprecation"] });
  });

  it("既存門番で倒れたケースではガードは作用しない", () => {
    const base: AnswerOptions = { intensityProbabilities: strong, selfDeprecation: 0.9, ...flat };
    expect(decide(answers({ choice: "closing", isFinished: 0.1, ...base }))).toMatchObject({ reason: "not_finished", guards: [] });
    expect(decide(answers({ choice: "closing", confidence: 0.2, ...base }))).toMatchObject({ reason: "low_confidence", guards: [] });
    expect(
      decide(answers({ choice: "empathize_positive", needsEmpathy: 0.1, confidence: 0.6, ...base })),
    ).toMatchObject({ reason: "no_empathy_needed", guards: [] });
    expect(
      decide(answers({ choice: "empathize_negative", isFinished: 0.1, confidence: 0.9, needsEmpathy: 0.9, ...base })),
    ).toMatchObject({ reason: "mid_story_empathy", band: "弱", guards: [] });
  });
});

describe("当たり口調ゲートキーパー", () => {
  it("hostility_to_partner >= 0.6 で怒り応答になる（0.6 ちょうどで発動）", () => {
    const d = decide(answers({ hostilityToPartner: 0.6 }));
    expect(d).toEqual({ type: "nod_listen", band: "弱", reason: "hostility", followUp: null, guards: [], anger: true });
  });

  it("0.6 未満では発動しない", () => {
    const d = decide(answers({ hostilityToPartner: 0.59 }));
    expect(d.reason).toBe("selected");
    expect(d.anger).toBeUndefined();
  });

  it("門番より優先する（話の途中でも、ガード条件が揃っていても怒り応答）", () => {
    const d = decide(
      answers({ choice: "empathize_negative", isFinished: 0.1, hostilityToPartner: 0.9, selfDeprecation: 0.9 }),
    );
    expect(d).toMatchObject({ reason: "hostility", anger: true, guards: [] });
  });

  it("composeMessages は anger_responses から1文だけ返し、直近2回を避ける", () => {
    const d = decide(answers({ hostilityToPartner: 0.9 }));
    expect(composeMessages(d, character, [], fixedRandom(0))).toEqual(["tester:anger:0"]);
    expect(composeMessages(d, character, ["tester:anger:0"], fixedRandom(0))).toEqual(["tester:anger:1"]);
    // 避ける対象が直近2件を超えていても、末尾2件だけが回避対象
    expect(composeMessages(d, character, ["tester:anger:0", "tester:anger:1", "tester:anger:2"], fixedRandom(0))).toEqual([
      "tester:anger:0",
    ]);
  });
});

describe("topic_wrap（なるほど型）", () => {
  it("choice が nod_listen で topicWrap >= 0.5 なら topicWrap: true（0.5 ちょうどで発動）", () => {
    const d = decide(answers({ choice: "nod_listen", topicWrap: 0.5 }));
    expect(d).toMatchObject({ type: "nod_listen", reason: "selected", topicWrap: true });
  });

  it("0.49 では発動せず、キー自体が付かない", () => {
    const d = decide(answers({ choice: "nod_listen", topicWrap: 0.49 }));
    expect(d).toEqual({ type: "nod_listen", band: "中", reason: "selected", followUp: null, guards: [] });
    expect("topicWrap" in d).toBe(false);
  });

  it("タイプとバンドは変えない", () => {
    const base = decide(answers({ choice: "nod_listen", topicWrap: 0.1 }));
    const wrapped = decide(answers({ choice: "nod_listen", topicWrap: 0.9 }));
    expect(wrapped.type).toBe(base.type);
    expect(wrapped.band).toBe(base.band);
  });

  it("choice が共感系なら topicWrap が高くても付かない", () => {
    expect(decide(answers({ choice: "empathize_positive", topicWrap: 0.99 })).topicWrap).toBeUndefined();
    expect(decide(answers({ choice: "surprise", topicWrap: 0.99 })).topicWrap).toBeUndefined();
  });

  it("門番で倒れた経路では付かない", () => {
    expect(decide(answers({ choice: "nod_listen", isFinished: 0.1, topicWrap: 0.99 })).topicWrap).toBeUndefined();
    expect(decide(answers({ choice: "nod_listen", confidence: 0.2, topicWrap: 0.99 })).topicWrap).toBeUndefined();
    expect(decide(answers({ choice: "nod_listen", hostilityToPartner: 0.9, topicWrap: 0.99 })).topicWrap).toBeUndefined();
  });

  it("composeMessages は topic_wrap セルから文を選ぶ", () => {
    const d = decide(answers({ choice: "nod_listen", topicWrap: 0.9 }));
    expect(composeMessages(d, character, [], fixedRandom(0))).toEqual(["tester:topic_wrap:中:0"]);
    expect(composeMessages(d, character, ["tester:topic_wrap:中:0"], fixedRandom(0))).toEqual(["tester:topic_wrap:中:1"]);
  });

  it("topic_wrap セルの無いキャラクターでは nod_listen セルに落ちる", () => {
    const data = makeCharacterData("plain") as { dictionary: Record<string, unknown> };
    delete data.dictionary.topic_wrap;
    const result = validateCharacter(data, "plain");
    if (!result.ok) throw new Error(result.reason);
    const d = decide(answers({ choice: "nod_listen", topicWrap: 0.9 }));
    expect(composeMessages(d, result.value, [], fixedRandom(0))).toEqual(["plain:nod_listen:中:0"]);
  });
});

describe("共感の連鎖管理（decide 経由）", () => {
  const input = (streak: number, pending: number, prevReplyEmpathy: boolean, userText = "あとさ、続きなんだけど") => ({
    state: { streak, pending },
    prevReplyEmpathy,
    userText,
  });

  it("chainInput が無ければ chain は付かない", () => {
    expect("chain" in decide(answers({ choice: "empathize_negative" }))).toBe(false);
  });

  it("当たり口調のときは chain を付けない", () => {
    const d = decide(answers({ hostilityToPartner: 0.9 }), input(1, 1, true));
    expect("chain" in d).toBe(false);
  });

  it("調整が無ければ状態はそのまま、chain だけ記録される", () => {
    const d = decide(answers({ choice: "empathize_negative" }), input(0, 0, false));
    expect(d).toMatchObject({ type: "empathize_negative", band: "中" });
    expect(d.chain).toEqual({
      outcome: null,
      reason: null,
      adjustment: null,
      discarded: false,
      nextState: { streak: 0, pending: 0 },
    });
  });

  it("pending=1 の共感は強さが一段下がる（down）", () => {
    const d = decide(answers({ choice: "empathize_negative", intensityProbabilities: [0, 0, 0, 1, 0] }), input(1, 1, false));
    expect(d).toMatchObject({ type: "empathize_negative", band: "中" });
    expect(d.chain).toMatchObject({ adjustment: "down", nextState: { streak: 1, pending: 0 } });
  });

  it("pending>=2 で確信度が低ければ共感を休む（rest）", () => {
    const d = decide(answers({ choice: "empathize_negative", confidence: 0.7 }), input(2, 2, false));
    expect(d).toMatchObject({ type: "nod_listen", band: "弱", followUp: null });
    expect(d.chain).toMatchObject({ adjustment: "rest", nextState: { streak: 2, pending: 0 } });
  });

  it("pending>=2 でも確信度が高ければ種類を保って一段下げる（safety）", () => {
    const d = decide(
      answers({ choice: "empathize_negative", confidence: 0.9, intensityProbabilities: [0, 0, 0, 1, 0] }),
      input(2, 2, false),
    );
    expect(d).toMatchObject({ type: "empathize_negative", band: "中" });
    expect(d.chain).toMatchObject({ adjustment: "safety" });
  });

  it("共感系でない最終タイプには調整せず、pending も消費しない", () => {
    const d = decide(answers({ choice: "nod_listen" }), input(1, 1, false));
    expect(d.chain).toMatchObject({ adjustment: null, nextState: { streak: 1, pending: 1 } });
  });

  it("門番で倒れた経路でも連鎖の評価は行う", () => {
    const d = decide(answers({ choice: "nod_listen", isFinished: 0.1 }), input(0, 0, true, "そういえば、明日は？"));
    expect(d.reason).toBe("not_finished");
    expect(d.chain).toMatchObject({ outcome: "not_ratified", nextState: { streak: 1, pending: 1 } });
  });
});

describe("辞書からの文選択", () => {
  const cell = ["a", "b", "c", "d", "e", "f"];

  it("直近2回の文を避ける", () => {
    for (let i = 0; i < 20; i++) {
      const text = pickText(cell, ["a", "b"], fixedRandom(i / 20));
      expect(["a", "b"]).not.toContain(text);
    }
  });

  it("乱数で候補を選ぶ（注入した乱数どおり）", () => {
    expect(pickText(cell, ["a", "b"], fixedRandom(0))).toBe("c");
    expect(pickText(cell, ["a", "b"], fixedRandom(0.999999))).toBe("f");
  });

  it("全候補が避ける対象なら、セル全体から選ぶ", () => {
    expect(pickText(["a", "b"], ["a", "b"], fixedRandom(0))).toBe("a");
  });

  it("乱数が範囲外でもセルの外を指さない", () => {
    expect(pickText(cell, [], () => 1)).toBe("f");
    expect(pickText(cell, [], () => -0.5)).toBe("a");
  });

  it("composeMessages は直近2件だけを避け、選択中キャラクターの辞書を使う", () => {
    const messages = composeMessages(
      { type: "nod_listen", band: "弱", reason: "selected", followUp: null, guards: [] },
      character,
      ["tester:nod_listen:弱:0", "tester:nod_listen:弱:1"],
      fixedRandom(0),
    );
    expect(messages).toEqual(["tester:nod_listen:弱:2"]);
  });

  it("2連の2文目は1文目・直近とも被らない", () => {
    const messages = composeMessages(
      { type: "surprise", band: "強", reason: "selected", followUp: "empathize_positive", guards: [] },
      character,
      ["tester:empathize_positive:中:0"],
      fixedRandom(0),
    );
    expect(messages).toEqual(["tester:surprise:強:0", "tester:empathize_positive:中:1"]);
  });
});
