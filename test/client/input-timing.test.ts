import { describe, expect, it } from "vitest";
import { TYPING_MAX_MS, TYPING_MIN_MS } from "../../public/js/config.js";
import { shouldSubmitOnKey } from "../../public/js/keyboard.js";
import { pickTypingDelay, remainingDelay } from "../../public/js/timing.js";

describe("shouldSubmitOnKey", () => {
  it("Enter で送信、Shift+Enter は改行", () => {
    expect(shouldSubmitOnKey({ key: "Enter" })).toBe(true);
    expect(shouldSubmitOnKey({ key: "Enter", shiftKey: true })).toBe(false);
    expect(shouldSubmitOnKey({ key: "a" })).toBe(false);
  });

  it("日本語IMEの変換確定の Enter では送らない", () => {
    expect(shouldSubmitOnKey({ key: "Enter", isComposing: true })).toBe(false);
    expect(shouldSubmitOnKey({ key: "Enter", keyCode: 229 })).toBe(false);
    // compositionend の直後に届く Enter（自前の状態で判定）
    expect(shouldSubmitOnKey({ key: "Enter", isComposing: false, keyCode: 13 }, true)).toBe(false);
    expect(shouldSubmitOnKey({ key: "Enter", isComposing: false, keyCode: 13 }, false)).toBe(true);
  });
});

describe("タイピング表示の時間", () => {
  it("最低表示時間は 300〜600ms の範囲", () => {
    expect(TYPING_MIN_MS).toBe(300);
    expect(TYPING_MAX_MS).toBe(600);
    expect(pickTypingDelay(() => 0)).toBe(300);
    expect(pickTypingDelay(() => 0.5)).toBeGreaterThanOrEqual(300);
    expect(pickTypingDelay(() => 0.999999999)).toBe(600);
    for (let i = 0; i < 100; i++) {
      const delay = pickTypingDelay(Math.random);
      expect(delay).toBeGreaterThanOrEqual(300);
      expect(delay).toBeLessThanOrEqual(600);
    }
  });

  it("通信が速ければ残りを待ち、遅ければ待たない", () => {
    expect(remainingDelay(1000, 1100, 400)).toBe(300);
    expect(remainingDelay(1000, 1400, 400)).toBe(0);
    expect(remainingDelay(1000, 3000, 400)).toBe(0);
    // 時計が戻っても最低時間を超えない
    expect(remainingDelay(1000, 900, 400)).toBe(400);
  });
});
