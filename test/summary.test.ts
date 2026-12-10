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

  it("判定が取れなかった場合は available=false で無難な相槌の説明になる", () => {
    const summary = buildJudgmentSummary(null, { type: "nod_listen", band: "弱", reason: "unavailable", followUp: null });
    expect(summary.available).toBe(false);
    expect(summary.confidence_percent).toBeNull();
    expect(summary.raw_type).toBeNull();
    expect(summary.top).toEqual([]);
    expect(summary.note).toContain("無難な相槌");
  });
});
