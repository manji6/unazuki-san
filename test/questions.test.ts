import { describe, expect, it } from "vitest";
import { buildJevRequestBody, buildState } from "../src/jev";
import { JEV_MODEL, QUESTIONS } from "../src/questions";
import { validateCharacter } from "../src/characters";
import expected from "./fixtures/questions.json";
import { makeCharacterData } from "./helpers";

describe("固定 Questions", () => {
  it("正本と一字一句・キー順まで同じ", () => {
    expect(JSON.stringify(QUESTIONS)).toBe(JSON.stringify(expected));
  });

  it("4問で、相槌は question_back を含まない5種", () => {
    expect(Object.keys(QUESTIONS)).toEqual(["aizuchi_type", "is_finished", "needs_empathy", "intensity"]);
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
