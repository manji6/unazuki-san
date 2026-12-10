import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FALLBACK_JUDGMENT, judgmentLines } from "../../public/js/judgment.js";
import chatViewJs from "../../public/js/chat-view.js?raw";

const css = readFileSync("public/css/app.css", "utf8");

describe("judgmentLines", () => {
  it("判定ありは最終・候補・%・強さ・理由の行になる", () => {
    const lines = judgmentLines({
      available: true,
      final_type: "empathize_negative",
      final_type_label: "つらい共感",
      final_band: "弱",
      raw_type: "empathize_negative",
      raw_type_label: "つらい共感",
      top: [{ type: "empathize_negative", label: "つらい共感", percent: 97 }],
      confidence_percent: 76,
      is_finished_percent: 46,
      needs_empathy_percent: 82,
      intensity_level: 3,
      intensity_percent: 84,
      gated: false,
      note: "共感がはっきりしていたので、弱めの共感にしました",
    });
    expect(lines[0]).toBe("最終: つらい共感・弱");
    expect(lines.some((l) => l.includes("97%"))).toBe(true);
    expect(lines.some((l) => l.includes("判定の確信度: 76%"))).toBe(true);
    expect(lines.some((l) => l.includes("話し終えた 46%"))).toBe(true);
    expect(lines.at(-1)).toContain("弱めの共感");
  });

  it("判定なしはエラー扱いにせず、無難な相槌の説明になる", () => {
    const lines = judgmentLines({ ...FALLBACK_JUDGMENT });
    expect(lines[0]).toBe("判定は取れませんでした");
    expect(lines[1]).toContain("無難な相槌");
  });
});

describe("判定アイコンの配線", () => {
  it("chat-view にアイコンボタンとカードの開閉がある", () => {
    expect(chatViewJs).toContain("judgment-button");
    expect(chatViewJs).toContain("judgment-card");
    expect(chatViewJs).toContain("toggleJudgment");
    expect(chatViewJs).toContain("この返信の判定を見る");
    expect(css).toContain(".judgment-card");
    expect(css).toContain(".judgment-button");
  });

  it("判定のないメッセージにはアイコンを出さない分岐がある", () => {
    expect(chatViewJs).toContain("message.judgment");
  });
});
