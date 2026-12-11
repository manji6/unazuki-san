import { describe, expect, it } from "vitest";
import { buildJevRequestBody, buildState, parseJevAnswers } from "../src/jev";
import { JEV_MODEL, QUESTIONS } from "../src/questions";
import { validateCharacter } from "../src/characters";
import expected from "./fixtures/questions.json";
import { jevResponseBody, makeCharacterData } from "./helpers";

describe("固定 Questions", () => {
  it("正本と一字一句・キー順まで同じ", () => {
    expect(JSON.stringify(QUESTIONS)).toBe(JSON.stringify(expected));
  });

  it("9問で、相槌は question_back を含まない5種", () => {
    expect(Object.keys(QUESTIONS)).toEqual([
      "aizuchi_type",
      "is_finished",
      "needs_empathy",
      "intensity",
      "stance_shown",
      "expressed_intensity",
      "self_deprecation",
      "hostility_to_partner",
      "topic_wrap",
    ]);
    expect(Object.keys(QUESTIONS.aizuchi_type.criteria)).toEqual([
      "nod_listen",
      "empathize_positive",
      "empathize_negative",
      "surprise",
      "closing",
    ]);
  });

  it("Score の criteria は配列形式", () => {
    expect(Array.isArray(QUESTIONS.intensity.criteria)).toBe(true);
    expect(QUESTIONS.intensity.criteria).toHaveLength(5);
    expect(Array.isArray(QUESTIONS.expressed_intensity.criteria)).toBe(true);
    expect(QUESTIONS.expressed_intensity.criteria).toHaveLength(5);
  });
});

describe("parseJevAnswers（hostility_to_partner）", () => {
  it("hostility_to_partner を取り出す", () => {
    const parsed = parseJevAnswers(jevResponseBody({ hostilityToPartner: 0.83 }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.hostilityToPartner).toBe(0.83);
  });

  it("hostility_to_partner が欠けたら fail", () => {
    const body = jevResponseBody() as { answers: Record<string, unknown> };
    delete body.answers.hostility_to_partner;
    expect(parseJevAnswers(body).ok).toBe(false);
  });
});

describe("parseJevAnswers（topic_wrap）", () => {
  it("topic_wrap を取り出す", () => {
    const parsed = parseJevAnswers(jevResponseBody({ topicWrap: 0.72 }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.topicWrap).toBe(0.72);
  });

  it("topic_wrap が欠けたら fail", () => {
    const body = jevResponseBody() as { answers: Record<string, unknown> };
    delete body.answers.topic_wrap;
    expect(parseJevAnswers(body).ok).toBe(false);
  });
});

describe("parseJevAnswers（新3問）", () => {
  it("stance_shown・self_deprecation・expressed_intensity を取り出す", () => {
    const parsed = parseJevAnswers(
      jevResponseBody({ stanceShown: 0.3, selfDeprecation: 0.6, expressedProbabilities: [0.1, 0.2, 0.3, 0.4, 0] }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.stanceShown).toBe(0.3);
    expect(parsed.value.selfDeprecation).toBe(0.6);
    expect(parsed.value.expressedIntensity).toEqual({
      score: 2,
      confidence: 0.7,
      probabilities: [0.1, 0.2, 0.3, 0.4, 0],
    });
  });

  it.each(["stance_shown", "self_deprecation", "expressed_intensity"])("%s が欠けたら fail", (key) => {
    const body = jevResponseBody() as { answers: Record<string, unknown> };
    delete body.answers[key];
    const parsed = parseJevAnswers(body);
    expect(parsed.ok).toBe(false);
  });
});

describe("Jev リクエスト本文", () => {
  const character = validateCharacter(makeCharacterData("tester"), "tester");
  if (!character.ok) throw new Error(character.reason);

  it("model・State・固定 Questions をサーバー側で組み立てる", () => {
    const state = buildState(
      {
        character_id: "tester",
        latest_user_message: "今日ね",
        recent_turns: [
          { role: "user", text: "聞いて" },
          { role: "friend", text: "うん" },
        ],
        consecutive_user_messages: 2,
        last_aizuchi_type: "nod_listen",
        recent_aizuchi_texts: ["うん"],
      },
      character.value,
    );
    const body = JSON.parse(buildJevRequestBody(state));
    expect(body).toEqual({
      model: JEV_MODEL,
      state: {
        conversation: {
          partner: "テスト用の聞き役 tester",
          recent_turns: [
            { role: "user", text: "聞いて" },
            { role: "friend", text: "うん" },
          ],
          latest_user_message: "今日ね",
          consecutive_user_messages: 2,
          last_aizuchi_type: "nod_listen",
        },
      },
      questions: expected,
    });
    expect(body.model).toBe("jev-latest");
  });
});
