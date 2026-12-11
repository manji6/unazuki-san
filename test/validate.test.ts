import { describe, expect, it } from "vitest";
import { LIMITS, validateAizuchiRequest } from "../src/validate";
import { validRequest } from "./helpers";

describe("リクエスト検証: 正常", () => {
  it("正しい入力を受け付ける", () => {
    expect(validateAizuchiRequest(validRequest())).toMatchObject({ ok: true });
  });

  it("初回（履歴なし・last type null）を受け付ける", () => {
    const result = validateAizuchiRequest(
      validRequest({ recent_turns: [], last_aizuchi_type: null, recent_aizuchi_texts: [] }),
    );
    expect(result.ok).toBe(true);
  });

  it("上限ちょうどは受け付ける", () => {
    const result = validateAizuchiRequest(
      validRequest({
        latest_user_message: "あ".repeat(LIMITS.maxMessageChars),
        recent_turns: Array.from({ length: LIMITS.maxRecentTurns }, (_, i) => ({
          role: i % 2 === 0 ? "user" : "friend",
          text: "い".repeat(LIMITS.maxMessageChars),
        })),
        recent_aizuchi_texts: ["a", "b"],
        consecutive_user_messages: LIMITS.maxConsecutiveUserMessages,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("絵文字（サロゲートペア）は1文字として数える", () => {
    const result = validateAizuchiRequest(validRequest({ latest_user_message: "😀".repeat(LIMITS.maxMessageChars) }));
    expect(result.ok).toBe(true);
  });
});

describe("リクエスト検証: 拒否", () => {
  const cases: [string, unknown][] = [
    ["本文が配列", []],
    ["本文が null", null],
    ["未知フィールド", validRequest({ model: "other" })],
    ["questions の上書き", validRequest({ questions: {} })],
    ["__proto__ フィールド", JSON.parse(JSON.stringify(validRequest()).replace("{", '{"__proto__":{},'))],
    ["必須フィールド欠落", (() => { const r = validRequest(); delete r.recent_aizuchi_texts; return r; })()],
    ["character_id が数値", validRequest({ character_id: 1 })],
    ["character_id にパス", validRequest({ character_id: "../secret" })],
    ["character_id が大文字", validRequest({ character_id: "Unazuki" })],
    ["character_id が長すぎ", validRequest({ character_id: "a".repeat(33) })],
    ["発話が空白のみ", validRequest({ latest_user_message: "  \n " })],
    ["発話が数値", validRequest({ latest_user_message: 123 })],
    ["発話が長すぎ", validRequest({ latest_user_message: "あ".repeat(LIMITS.maxMessageChars + 1) })],
    ["recent_turns が配列でない", validRequest({ recent_turns: {} })],
    ["recent_turns が多すぎ", validRequest({ recent_turns: Array.from({ length: LIMITS.maxRecentTurns + 1 }, () => ({ role: "user", text: "a" })) })],
    ["turn の role が不正", validRequest({ recent_turns: [{ role: "system", text: "a" }] })],
    ["turn に未知フィールド", validRequest({ recent_turns: [{ role: "user", text: "a", extra: 1 }] })],
    ["turn の text 欠落", validRequest({ recent_turns: [{ role: "user" }] })],
    ["turn の text が長すぎ", validRequest({ recent_turns: [{ role: "user", text: "a".repeat(LIMITS.maxMessageChars + 1) }] })],
    ["consecutive が0", validRequest({ consecutive_user_messages: 0 })],
    ["consecutive が小数", validRequest({ consecutive_user_messages: 1.5 })],
    ["consecutive が文字列", validRequest({ consecutive_user_messages: "1" })],
    ["consecutive が大きすぎ", validRequest({ consecutive_user_messages: LIMITS.maxConsecutiveUserMessages + 1 })],
    ["last type が question_back", validRequest({ last_aizuchi_type: "question_back" })],
    ["last type が欠落の代わりに undefined 文字列", validRequest({ last_aizuchi_type: "undefined" })],
    ["直近相槌が3件", validRequest({ recent_aizuchi_texts: ["a", "b", "c"] })],
    ["直近相槌が文字列以外", validRequest({ recent_aizuchi_texts: [1] })],
    ["empathy_chain が不正", validRequest({ empathy_chain: { prev_reply_empathy: true, streak: 99, pending: 0 } })],
    ["直近相槌が長すぎ",validRequest({ recent_aizuchi_texts: ["a".repeat(LIMITS.maxAizuchiTextChars + 1)] })],
  ];

  it.each(cases)("%s", (_, body) => {
    expect(validateAizuchiRequest(body).ok).toBe(false);
  });
});
