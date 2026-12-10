// 入力欄のキー操作の判定（DOM に依存しない純粋関数）

/**
 * @typedef {object} KeyLike
 * @property {string} key
 * @property {boolean} [shiftKey]
 * @property {boolean} [isComposing]
 * @property {number} [keyCode]
 */

/**
 * Enter で送信するかどうか。
 * - Shift+Enter は改行
 * - 日本語IMEの変換確定の Enter では送らない（isComposing、keyCode 229、
 *   compositionend 直後の Enter を拾うブラウザ差異にも対応するため composing 状態も見る）
 * @param {KeyLike} event
 * @param {boolean} [composing] compositionstart〜compositionend 直後までの自前の状態
 * @returns {boolean}
 */
export function shouldSubmitOnKey(event, composing = false) {
  if (event.key !== "Enter") return false;
  if (event.shiftKey) return false;
  if (composing || event.isComposing) return false;
  if (event.keyCode === 229) return false;
  return true;
}
