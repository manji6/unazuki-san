import { describe, expect, it } from "vitest";
import {
  applyChainAdjustment,
  detectOutcome,
  evaluateChain,
  isEmpathyType,
  type EmpathyChainState,
} from "../src/empathy-chain";
import type { AizuchiType, Band } from "../src/types";

type Turn = readonly [
  userText: string,
  judgedType: AizuchiType,
  stanceShown: boolean,
  baseType: AizuchiType,
  baseBand: Band,
  baseConfidence: number,
];

/** 7連鎖の再現: 各ターンを evaluateChain → applyChainAdjustment でつなぎ、最終 type/band の列を返す */
function run(turns: readonly Turn[]) {
  let state: EmpathyChainState = { streak: 0, pending: 0 };
  let prevEmpathy = false;
  const finals: { type: AizuchiType; band: Band; adjustment: string | null; outcome: string | null }[] = [];
  for (const [text, judged, stance, baseType, baseBand, conf] of turns) {
    const evaluation = evaluateChain(state, prevEmpathy, text, judged, stance);
    const applied = applyChainAdjustment({ type: baseType, band: baseBand }, evaluation.state, conf);
    state = applied.state;
    prevEmpathy = isEmpathyType(applied.type);
    finals.push({ type: applied.type, band: applied.band, adjustment: applied.adjustment, outcome: evaluation.outcome });
  }
  return finals;
}

const seq = (finals: ReturnType<typeof run>) => finals.map((f) => `${f.type}:${f.band}`);

describe("7連鎖シナリオ", () => {
  it("S1 共感→深める: 調整なし", () => {
    const finals = run([
      ["仕事で大きな失敗しちゃってさ…", "empathize_negative", true, "empathize_negative", "中", 0.9],
      ["ほんとそれ、上司の前で固まっちゃって、思い出すだけで胃が痛い", "empathize_negative", true, "empathize_negative", "強", 0.9],
      ["でも同僚がフォローしてくれて、それだけが救いだった", "empathize_negative", true, "empathize_negative", "中", 0.85],
    ]);
    expect(seq(finals)).toEqual(["empathize_negative:中", "empathize_negative:強", "empathize_negative:中"]);
    expect(finals.map((f) => f.adjustment)).toEqual([null, null, null]);
    expect(finals.map((f) => f.outcome)).toEqual([null, "ratified", "ratified"]);
  });

  it("S2 共感→流す→共感候補: T3 は中→弱（down）", () => {
    const finals = run([
      ["今日の会議、ほんと疲れた…", "empathize_negative", true, "empathize_negative", "中", 0.7],
      ["そういえば、明日の集合って9時だっけ？", "nod_listen", false, "nod_listen", "弱", 0.8],
      ["あと、帰りに傘買わなきゃ。雨ひどかったし", "empathize_negative", true, "empathize_negative", "中", 0.6],
    ]);
    expect(seq(finals)).toEqual(["empathize_negative:中", "nod_listen:弱", "empathize_negative:弱"]);
    expect(finals[2]?.adjustment).toBe("down");
  });

  it("S3 流れる→共感→また流れる→共感休止（rest）", () => {
    const finals = run([
      ["彼氏にフラれてさ…", "empathize_negative", true, "empathize_negative", "強", 0.75],
      ["そういえば、明日のチケット取らなきゃだった", "nod_listen", false, "nod_listen", "弱", 0.9],
      ["あとさ、やっぱり思い出すとつらくてさ", "empathize_negative", true, "empathize_negative", "中", 0.6],
      ["ふーん", "nod_listen", false, "nod_listen", "弱", 0.9],
      ["なんであんな言い方されたんだろ、私ばっかり我慢してたのに", "empathize_negative", true, "empathize_negative", "中", 0.6],
    ]);
    expect(seq(finals)).toEqual([
      "empathize_negative:強",
      "nod_listen:弱",
      "empathize_negative:弱",
      "nod_listen:弱",
      "nod_listen:弱",
    ]);
    expect(finals[2]?.adjustment).toBe("down");
    expect(finals[4]?.adjustment).toBe("rest");
  });

  it("S4 安全弁: T5 は確信度が高いので種類を保って強→中（safety）", () => {
    const finals = run([
      ["祖母が亡くなってさ…", "empathize_negative", true, "empathize_negative", "強", 0.9],
      ["そっか", "nod_listen", false, "nod_listen", "弱", 0.9],
      ["葬儀の準備、思ったより大変そうでさ", "empathize_negative", true, "empathize_negative", "中", 0.7],
      ["うん", "nod_listen", false, "nod_listen", "弱", 0.9],
      ["やっぱり思い出すと泣けてきちゃう。本当に大好きだったんだ", "empathize_negative", true, "empathize_negative", "強", 0.9],
    ]);
    expect(seq(finals)).toEqual([
      "empathize_negative:強",
      "nod_listen:弱",
      "empathize_negative:弱",
      "nod_listen:弱",
      "empathize_negative:中",
    ]);
    expect(finals[4]?.adjustment).toBe("safety");
  });

  it("S5 unknown: 調整なしで中のまま", () => {
    const finals = run([
      ["引っ越し、やっと終わったよ", "empathize_positive", true, "empathize_positive", "中", 0.8],
      ["段ボールはあと3箱残ってる", "nod_listen", false, "nod_listen", "弱", 0.85],
      ["まあでも、新居は広くて快適だよ", "empathize_positive", true, "empathize_positive", "中", 0.7],
    ]);
    expect(seq(finals)).toEqual(["empathize_positive:中", "nod_listen:弱", "empathize_positive:中"]);
    expect(finals[1]?.outcome).toBe("unknown");
    expect(finals.map((f) => f.adjustment)).toEqual([null, null, null]);
  });

  it("S6 感謝＋締め: ratified（本人決定 b）、最終 closing・弱", () => {
    const finals = run([
      ["今日は本当に最悪な一日だった…", "empathize_negative", true, "empathize_negative", "中", 0.85],
      ["聞いてくれてありがとう、すっきりした。じゃあ今日はもう寝るね", "closing", true, "closing", "弱", 0.9],
    ]);
    expect(finals[1]?.outcome).toBe("ratified");
    expect(seq(finals)).toEqual(["empathize_negative:中", "closing:弱"]);
  });

  it("S7 承認→話題転換→復帰: T4 で持ち越し調整が破棄され中のまま（本人決定 a）", () => {
    const finals = run([
      ["昇進が決まったんだ！", "empathize_positive", true, "empathize_positive", "強", 0.9],
      ["そうなんだよね、ずっと頑張ってきたから本当に嬉しくて", "empathize_positive", true, "empathize_positive", "中", 0.85],
      ["話変わるけど、週末の予定決めた？", "nod_listen", false, "nod_listen", "弱", 0.8],
      ["あ、でも昇進の話に戻ると、給料も上がるらしいんだよね", "empathize_positive", true, "empathize_positive", "中", 0.7],
    ]);
    expect(finals[1]?.outcome).toBe("ratified");
    expect(finals[2]?.outcome).toBe("not_ratified");
    expect(seq(finals)).toEqual([
      "empathize_positive:強",
      "empathize_positive:中",
      "nod_listen:弱",
      "empathize_positive:中",
    ]);
    expect(finals[3]?.adjustment).toBeNull();
  });
});

describe("detectOutcome の判定順序", () => {
  it("話題転換標識は最優先（感謝＋締めより先）", () => {
    expect(detectOutcome("ところで、ありがとう", "closing", true)).toEqual({
      outcome: "not_ratified",
      reason: "話題転換標識",
    });
  });

  it("closing は感謝があれば ratified、なければ not_ratified", () => {
    expect(detectOutcome("ありがとう、またね", "closing", false).outcome).toBe("ratified");
    expect(detectOutcome("じゃあまた明日ね、おやすみ", "closing", true)).toEqual({
      outcome: "not_ratified",
      reason: "締め方向の発話",
    });
  });

  it("明示的な受けは ratified", () => {
    expect(detectOutcome("ほんとそれ", "nod_listen", false)).toEqual({
      outcome: "ratified",
      reason: "共感への明示的な受け",
    });
  });

  it("極端に短い相槌返し（末尾の句点類は除く）は not_ratified", () => {
    expect(detectOutcome("うんうん。", "nod_listen", true).outcome).toBe("not_ratified");
    expect(detectOutcome("ふーん…", "nod_listen", true).outcome).toBe("not_ratified");
    expect(detectOutcome("はい", "nod_listen", true).outcome).toBe("not_ratified");
  });

  it("stance 継続＋10文字以上は ratified、10文字未満は unknown", () => {
    expect(detectOutcome("それでね、実は昨日も同じことがあって", "empathize_negative", true).outcome).toBe("ratified");
    expect(detectOutcome("それでね、実は昨日も", "empathize_negative", false).outcome).toBe("unknown");
    expect(detectOutcome("まあそんな感じかな", "nod_listen", true)).toEqual({
      outcome: "unknown",
      reason: "どちらとも読めない",
    });
  });
});

describe("evaluateChain / applyChainAdjustment の境界", () => {
  it("直前が共感でなければ outcome は null で状態は不変", () => {
    const e = evaluateChain({ streak: 1, pending: 0 }, false, "うん", "nod_listen", false);
    expect(e).toEqual({ outcome: null, reason: null, discarded: false, state: { streak: 1, pending: 0 } });
  });

  it("新しい調整が立ったターンは持ち越し破棄の対象外", () => {
    const e = evaluateChain({ streak: 0, pending: 0 }, true, "そういえば、あの話に戻ると", "nod_listen", false);
    expect(e).toMatchObject({ outcome: "not_ratified", discarded: false, state: { streak: 1, pending: 1 } });
  });

  it("共感系でなければ調整せず state をそのまま返す", () => {
    const state = { streak: 2, pending: 2 };
    expect(applyChainAdjustment({ type: "surprise", band: "強" }, state, 0.9)).toEqual({
      type: "surprise",
      band: "強",
      adjustment: null,
      state,
    });
  });

  it("弱が下限（pending=1 で弱は弱のまま、pending は消費される）", () => {
    expect(applyChainAdjustment({ type: "empathize_positive", band: "弱" }, { streak: 1, pending: 1 }, 0.9)).toEqual({
      type: "empathize_positive",
      band: "弱",
      adjustment: "down",
      state: { streak: 1, pending: 0 },
    });
  });

  it("確信度 0.8 ちょうどは安全弁（0.79 は共感休止）", () => {
    const s = { streak: 2, pending: 2 };
    expect(applyChainAdjustment({ type: "empathize_negative", band: "強" }, s, 0.8).adjustment).toBe("safety");
    expect(applyChainAdjustment({ type: "empathize_negative", band: "強" }, s, 0.79).adjustment).toBe("rest");
  });
});
