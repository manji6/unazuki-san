// タイピング表示の時間計算（純粋関数）
import { TYPING_MAX_MS, TYPING_MIN_MS } from "./config.js";

/**
 * 今回のタイピング表示の最低時間を選ぶ（TYPING_MIN_MS〜TYPING_MAX_MS）。
 * @param {() => number} random 0以上1未満
 * @returns {number}
 */
export function pickTypingDelay(random) {
  const span = TYPING_MAX_MS - TYPING_MIN_MS;
  const r = Math.min(Math.max(random(), 0), 0.999999);
  return TYPING_MIN_MS + Math.floor(r * (span + 1));
}

/**
 * 最低表示時間に足りない残り時間。通信が長ければ 0。
 * @param {number} startedAt
 * @param {number} now
 * @param {number} minimum
 * @returns {number}
 */
export function remainingDelay(startedAt, now, minimum) {
  return Math.max(0, minimum - Math.max(0, now - startedAt));
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
