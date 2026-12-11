import { describe, expect, it } from "vitest";
import { decide } from "../src/decide";
import { parseJevAnswers } from "../src/jev";
import { buildJudgmentSummary } from "../src/summary";
import { jevResponseBody } from "./helpers";

function answers(options: Parameters<typeof jevResponseBody>[0] = {}) {
  const parsed = parseJevAnswers(jevResponseBody(options));
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

describe("buildJudgmentSummary", () => {
  it("通常の判定はサマリー化される（上位・%・強さ段階）", () => {
    const a = answers({ choice: "empathize_positive" });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.available).toBe(true);
    expect(summary.final_type_label).toBe("うれしい共感");
    expect(summary.top[0]).toEqual({ type: "empathize_positive", label: "うれしい共感", percent: 60 });
    expect(summary.confidence_percent).toBe(90);
    expect(summary.is_finished_percent).toBe(90);
    expect(summary.needs_empathy_percent).toBe(90);
    expect(summary.intensity_level).toBe(3);
    expect(summary.intensity_percent).toBe(100);
    expect(summary.gated).toBe(false);
    expect(summary.note).toBeNull();
  });

  it("門番で倒した場合は gated と理由が付く", () => {
    const a = answers({ choice: "surprise", isFinished: 0.25, confidence: 0.94 });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.final_type).toBe("nod_listen");
    expect(summary.raw_type).toBe("surprise");
    expect(summary.gated).toBe(true);
    expect(summary.confidence_percent).toBe(94);
    expect(summary.note).toBe("話の途中なので、軽いうなずきにしました");
  });

  it("言いかけの共感は種類を保ち、弱めの共感の理由が付く", () => {
    const a = answers({ choice: "empathize_negative", isFinished: 0.25, confidence: 0.94, needsEmpathy: 0.84 });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.final_type).toBe("empathize_negative");
    expect(summary.final_band).toBe("弱");
    expect(summary.gated).toBe(false);
    expect(summary.note).toBe("共感がはっきりしていたので、弱めの共感にしました");
  });

  const stepsFor = (options: Parameters<typeof answers>[0]) => {
    const a = answers(options);
    return buildJudgmentSummary(a, decide(a)).steps;
  };

  it("steps: 通常（selected）は ①②③④ を通る", () => {
    expect(stepsFor({ choice: "empathize_positive" })).toEqual([
      "① 話し終えた 90% ≥ 50% → 一区切りついた",
      "② 確信度 90% ≥ 40% → 通過",
      "③ 同調 90% ≥ 50% → 門番を通過",
      "④ 強さは段階3（100%）が最頻 → 中",
    ]);
  });

  it("steps: 共感系でない selected は同調門番の対象外", () => {
    expect(stepsFor({ choice: "closing" })[2]).toBe("③ 同調門番は共感系だけが対象 → 通過");
  });

  it("steps: 同調不足でも確信度が高ければ格下げしない", () => {
    expect(stepsFor({ choice: "empathize_negative", needsEmpathy: 0.3, confidence: 0.85 })[2]).toBe(
      "③ 同調 30% < 50% でも確信度 85% ≥ 80% → 格下げせず通す",
    );
  });

  it("steps: mid_story_empathy", () => {
    expect(stepsFor({ choice: "empathize_negative", isFinished: 0.25, confidence: 0.94, needsEmpathy: 0.84 })).toEqual([
      "① 話し終えた 25% < 50% → まだ途中扱い",
      "①' 共感系で確信度 94% ≥ 80%、同調 84% ≥ 50% → 例外で共感を通す（強さは弱に抑える）",
    ]);
  });

  it("steps: not_finished（確信度不足・同調不足・共感系でない）", () => {
    expect(stepsFor({ choice: "empathize_negative", isFinished: 0.25, confidence: 0.7, needsEmpathy: 0.84 })).toEqual([
      "① 話し終えた 25% < 50% → まだ途中扱い",
      "①' 確信度 70% < 80% → 例外は使わず、うなずき・弱へ",
    ]);
    expect(stepsFor({ choice: "empathize_negative", isFinished: 0.25, confidence: 0.9, needsEmpathy: 0.3 })[1]).toBe(
      "①' 同調 30% < 50% → 例外は使わず、うなずき・弱へ",
    );
    expect(stepsFor({ choice: "surprise", isFinished: 0.25, confidence: 0.94 })[1]).toBe(
      "①' 種類が共感系ではないため例外なし → うなずき・弱へ",
    );
  });

  it("steps: no_empathy_needed", () => {
    expect(stepsFor({ choice: "empathize_positive", needsEmpathy: 0.3, confidence: 0.6 })).toEqual([
      "① 話し終えた 90% ≥ 50% → 一区切りついた",
      "② 確信度 60% ≥ 40% → 通過",
      "③ 同調 30% < 50% かつ確信度 60% < 80% → うなずき・弱へ格下げ",
    ]);
  });

  it("steps: low_confidence", () => {
    expect(stepsFor({ choice: "surprise", confidence: 0.3 })).toEqual([
      "① 話し終えた 90% ≥ 50% → 一区切りついた",
      "② 確信度 30% < 40% → うなずき・弱へ",
    ]);
  });

  it("当たり口調: hostility_percent と anger、ステップは検知の1件だけ", () => {
    const a = answers({ hostilityToPartner: 0.83 });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.hostility_percent).toBe(83);
    expect(summary.anger).toBe(true);
    expect(summary.steps).toEqual(["当たり口調を検知（83%）→ 怒り応答"]);
    expect(summary.note).toBe("当たり口調を検知したので、怒り応答を返しました");
    expect(summary.gated).toBe(false);
    expect(summary.follow_up).toBe(false);
  });

  it("通常ケースでは hostility_percent は入るが anger は false", () => {
    const a = answers({});
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.hostility_percent).toBe(5);
    expect(summary.anger).toBe(false);
  });

  it("新フィールド: stance・自己卑下・表明の強さが詰まる", () => {
    const a = answers({
      choice: "empathize_positive",
      stanceShown: 0.62,
      selfDeprecation: 0.07,
      expressedProbabilities: [0, 0.2, 0.1, 0.7, 0],
    });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.stance_shown_percent).toBe(62);
    expect(summary.self_deprecation_percent).toBe(7);
    expect(summary.expressed_intensity_level).toBe(4);
    expect(summary.expressed_intensity_percent).toBe(70);
    expect(summary.expressed_intensity_stages).toEqual([
      { level: 1, percent: 0 },
      { level: 2, percent: 20 },
      { level: 3, percent: 10 },
      { level: 4, percent: 70 },
      { level: 5, percent: 0 },
    ]);
  });

  it("steps: フラット報告ガードは ⑤ に実値入りで追加される", () => {
    const steps = stepsFor({
      choice: "empathize_positive",
      intensityProbabilities: [0, 0, 0, 1, 0],
      stanceShown: 0.08,
      expressedProbabilities: [1, 0, 0, 0, 0],
    });
    expect(steps).toEqual([
      "① 話し終えた 90% ≥ 50% → 一区切りついた",
      "② 確信度 90% ≥ 40% → 通過",
      "③ 同調 90% ≥ 50% → 門番を通過",
      "④ 強さは段階4（100%）が最頻 → 強",
      "⑤ stance 8%（ほぼ示されていない）・表明の強さは段階1 → 平坦な報告なので弱に抑えた",
    ]);
  });

  it("steps: 自己卑下ガードは ⑤ に実値入りで追加される", () => {
    const steps = stepsFor({
      choice: "empathize_negative",
      intensityProbabilities: [0, 0, 0, 1, 0],
      selfDeprecation: 0.83,
    });
    expect(steps.slice(3)).toEqual([
      "④ 強さは段階4（100%）が最頻 → 強",
      "⑤ 自己卑下 83% → 強さは中までに抑えた",
    ]);
    const a = answers({ choice: "empathize_negative", intensityProbabilities: [0, 0, 0, 1, 0], selfDeprecation: 0.83 });
    expect(buildJudgmentSummary(a, decide(a)).final_band).toBe("中");
  });

  it("steps: ガードが発動していなければ ⑤ はない", () => {
    expect(stepsFor({ choice: "empathize_positive" })).toHaveLength(4);
  });

  it("intensity_stages は段階1〜5の確率、follow_up は2連バブルの有無", () => {
    const a = answers({
      choice: "surprise",
      intensityProbabilities: [0, 0, 0.1, 0.2, 0.7],
      typeProbabilities: { empathize_negative: 0.2 },
    });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.intensity_stages).toEqual([
      { level: 1, percent: 0 },
      { level: 2, percent: 0 },
      { level: 3, percent: 10 },
      { level: 4, percent: 20 },
      { level: 5, percent: 70 },
    ]);
    expect(summary.follow_up).toBe(true);
    const plain = answers({ choice: "empathize_positive" });
    expect(buildJudgmentSummary(plain, decide(plain)).follow_up).toBe(false);
  });

  it("topic_wrap 発動時は ④ の直後にステップが入り、topic_wrap_percent が付く", () => {
    const a = answers({ choice: "nod_listen", topicWrap: 0.72 });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.topic_wrap).toBe(true);
    expect(summary.topic_wrap_percent).toBe(72);
    expect(summary.steps.at(-1)).toBe("④' 話題の区切り（なるほど型）72% → 『なるほど』型の相槌に差し替えた");
    expect(summary.steps.at(-2)).toMatch(/^④ /);
  });

  it("topic_wrap が不発なら false で、ステップも出ない（確率は出る）", () => {
    const a = answers({ choice: "nod_listen", topicWrap: 0.3 });
    const summary = buildJudgmentSummary(a, decide(a));
    expect(summary.topic_wrap).toBe(false);
    expect(summary.topic_wrap_percent).toBe(30);
    expect(summary.steps.some((s) => s.startsWith("④'"))).toBe(false);
  });

  it("判定なしの topic_wrap は false・percent は null", () => {
    const summary = buildJudgmentSummary(null, { type: "nod_listen", band: "弱", reason: "unavailable", followUp: null, guards: [] });
    expect(summary.topic_wrap).toBe(false);
    expect(summary.topic_wrap_percent).toBeNull();
  });

  it.each([
    ["down", { state: { streak: 1, pending: 1 }, conf: 0.9 }, "前回の共感が流れたようなので、強さを一段下げた"],
    ["rest", { state: { streak: 2, pending: 2 }, conf: 0.6 }, "前回の共感が続けて流れていたので、今回は共感を休んで軽いうなずきにした"],
    ["safety", { state: { streak: 2, pending: 2 }, conf: 0.9 }, "前回の共感が流れていたが、共感の確信度が高いので種類は保ち、強さだけ一段下げた"],
  ] as const)("連鎖調整 %s のステップが selected 経路の末尾に出る（⑤）", (adjustment, { state, conf }, text) => {
    const a = answers({ choice: "empathize_negative", confidence: conf });
    const d = decide(a, { state, prevReplyEmpathy: false, userText: "あとさ" });
    expect(d.chain?.adjustment).toBe(adjustment);
    expect(buildJudgmentSummary(a, d).steps.at(-1)).toBe(`⑤ ${text}`);
  });

  it("ガードが1つあるときは ⑥、門番で倒れた経路では ② になる", () => {
    const guarded = answers({ choice: "empathize_negative", selfDeprecation: 0.9, intensityProbabilities: [0, 0, 0, 1, 0] });
    const d1 = decide(guarded, { state: { streak: 1, pending: 1 }, prevReplyEmpathy: false, userText: "あとさ" });
    expect(buildJudgmentSummary(guarded, d1).steps.at(-1)).toMatch(/^⑥ 前回の共感が流れた/);

    const gated = answers({ choice: "empathize_negative", isFinished: 0.1, confidence: 0.95, needsEmpathy: 0.9 });
    const d2 = decide(gated, { state: { streak: 1, pending: 1 }, prevReplyEmpathy: false, userText: "あとさ" });
    expect(d2.reason).toBe("mid_story_empathy");
    expect(buildJudgmentSummary(gated, d2).steps.at(-1)).toBe("② 前回の共感が流れたようなので、強さを一段下げた");
  });

  it("判定なしの steps は1件、intensity_stages は空、follow_up は false", () => {
    const summary = buildJudgmentSummary(null, { type: "nod_listen", band: "弱", reason: "unavailable", followUp: null, guards: [] });
    expect(summary.steps).toEqual(["判定が取れなかったので、いちばん無難な相槌を返しました"]);
    expect(summary.intensity_stages).toEqual([]);
    expect(summary.stance_shown_percent).toBeNull();
    expect(summary.self_deprecation_percent).toBeNull();
    expect(summary.expressed_intensity_level).toBeNull();
    expect(summary.expressed_intensity_percent).toBeNull();
    expect(summary.expressed_intensity_stages).toEqual([]);
    expect(summary.follow_up).toBe(false);
  });

  it("判定が取れなかった場合は available=false で無難な相槌の説明になる", () => {
    const summary = buildJudgmentSummary(null, { type: "nod_listen", band: "弱", reason: "unavailable", followUp: null, guards: [] });
    expect(summary.available).toBe(false);
    expect(summary.confidence_percent).toBeNull();
    expect(summary.raw_type).toBeNull();
    expect(summary.top).toEqual([]);
    expect(summary.note).toContain("無難な相槌");
  });
});
