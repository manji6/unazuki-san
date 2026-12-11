import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FALLBACK_JUDGMENT, judgmentFlow } from "../../public/js/judgment.js";
import chatViewJs from "../../public/js/chat-view.js?raw";

const css = readFileSync("public/css/app.css", "utf8");

const base = {
  available: true,
  final_type: "empathize_negative",
  final_type_label: "つらい共感",
  final_band: "弱",
  raw_type: "empathize_negative",
  raw_type_label: "つらい共感",
  top: [
    { type: "empathize_negative", label: "つらい共感", percent: 82 },
    { type: "nod_listen", label: "うなずき", percent: 18 },
  ],
  confidence_percent: 76,
  is_finished_percent: 48,
  needs_empathy_percent: 72,
  intensity_level: 2,
  intensity_percent: 53,
  intensity_stages: [
    { level: 1, percent: 0 },
    { level: 2, percent: 53 },
    { level: 3, percent: 30 },
    { level: 4, percent: 12 },
    { level: 5, percent: 5 },
  ],
  stance_shown_percent: 12,
  self_deprecation_percent: 7,
  hostility_percent: 5,
  topic_wrap_percent: 20,
  topic_wrap: false,
  anger: false,
  expressed_intensity_level: 2,
  expressed_intensity_percent: 60,
  expressed_intensity_stages: [
    { level: 1, percent: 10 },
    { level: 2, percent: 60 },
    { level: 3, percent: 20 },
    { level: 4, percent: 8 },
    { level: 5, percent: 2 },
  ],
  follow_up: false,
  steps: ["① a", "② b"],
  gated: false,
  note: null,
};

describe("judgmentFlow", () => {
  it("判定ありは質問順の9ブロックと門番ステップ・最終になる", () => {
    const flow = judgmentFlow(base);
    expect(flow.questions.map((q) => [q.tag, q.title])).toEqual([
      ["Choice", "種類"],
      ["Noul", "話し終えたか"],
      ["Noul", "同調が要るか"],
      ["Score", "強さ"],
      ["Noul", "立場・感情の表明"],
      ["Score", "表明の強さ"],
      ["Noul", "自己卑下"],
      ["Noul", "当たり口調"],
      ["Noul", "話題の区切り（なるほど型）"],
    ]);
    expect(flow.questions[8]?.body).toBe("20%");
    expect(flow.questions[4]?.body).toBe("12%");
    expect(flow.questions[5]?.body).toBe("1: 10% 2: 60% 3: 20% 4: 8% 5: 2%");
    expect(flow.questions[6]?.body).toBe("7%");
    expect(flow.questions[7]?.body).toBe("5%");
    expect(flow.questions[0]?.body).toBe("つらい共感 82% / うなずき 18%\n確信度 76%");
    expect(flow.questions[1]?.body).toBe("48%");
    expect(flow.questions[2]?.body).toBe("72%");
    expect(flow.questions[3]?.body).toBe("1: 0% 2: 53% 3: 30% 4: 12% 5: 5%");
    expect(flow.steps).toEqual(["① a", "② b"]);
    expect(flow.final).toBe("最終: つらい共感・弱");
  });

  it("2連バブルのときは最終に添える", () => {
    expect(judgmentFlow({ ...base, follow_up: true }).final).toBe("最終: つらい共感・弱（2連バブル）");
  });

  it("新フィールドが欠けた判定では新ブロックだけ出さない", () => {
    const flow = judgmentFlow({
      ...base,
      stance_shown_percent: null,
      self_deprecation_percent: null,
      expressed_intensity_stages: [],
      hostility_percent: null,
      topic_wrap_percent: null,
    });
    expect(flow.questions.map((q) => q.title)).toEqual(["種類", "話し終えたか", "同調が要るか", "強さ"]);
  });

  it("怒り応答のときは最終が「怒り応答（警告）」になる", () => {
    const flow = judgmentFlow({ ...base, anger: true, hostility_percent: 83, steps: ["当たり口調を検知（83%）→ 怒り応答"] });
    expect(flow.final).toBe("最終: 怒り応答（警告）");
    expect(flow.steps).toEqual(["当たり口調を検知（83%）→ 怒り応答"]);
    expect(flow.questions.find((q) => q.title === "当たり口調")).toEqual({ tag: "Noul", title: "当たり口調", body: "83%" });
  });

  it("topic_wrap が true のときは最終が「なるほど型・○」になる（怒り応答が優先）", () => {
    const wrapped = { ...base, final_type: "nod_listen", final_type_label: "うなずき", final_band: "中", topic_wrap_percent: 72, topic_wrap: true };
    const flow = judgmentFlow(wrapped);
    expect(flow.final).toBe("最終: なるほど型・中");
    expect(flow.questions.at(-1)).toEqual({ tag: "Noul", title: "話題の区切り（なるほど型）", body: "72%" });
    expect(judgmentFlow({ ...wrapped, anger: true }).final).toBe("最終: 怒り応答（警告）");
  });

  it("判定なしは質問なし・フォールバック文1件・うなずき弱", () => {
    const flow = judgmentFlow({ ...FALLBACK_JUDGMENT, steps: [...FALLBACK_JUDGMENT.steps], intensity_stages: [], top: [] });
    expect(flow.questions).toEqual([]);
    expect(flow.steps).toEqual(["判定が取れなかったので、いちばん無難な相槌を返しました"]);
    expect(flow.final).toBe("最終: うなずき・弱");
  });
});

describe("判定アイコンの配線", () => {
  it("chat-view にアイコンボタンとカードの開閉・フロー描画がある", () => {
    expect(chatViewJs).toContain("judgment-button");
    expect(chatViewJs).toContain("judgment-card");
    expect(chatViewJs).toContain("toggleJudgment");
    expect(chatViewJs).toContain("この返信の判定を見る");
    expect(chatViewJs).toContain("judgmentFlow");
    expect(chatViewJs).toContain("flow-arrow");
    expect(css).toContain(".judgment-card");
    expect(css).toContain(".judgment-button");
    expect(css).toContain(".flow-question");
    expect(css).toContain(".flow-final");
  });

  it("判定のないメッセージにはアイコンを出さない分岐がある", () => {
    expect(chatViewJs).toContain("message.judgment");
  });
});
