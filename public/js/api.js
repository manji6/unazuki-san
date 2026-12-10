// /api/aizuchi の呼び出し。fetch を注入できるようにしてテスト可能にする。
import { AIZUCHI_TYPES, API_PATH, BANDS, REQUEST_TIMEOUT_MS } from "./config.js";

/**
 * @typedef {import("./chat-store.js").AizuchiRequestBody} AizuchiRequestBody
 * @typedef {import("./chat-store.js").AizuchiReply} AizuchiReply
 * @typedef {(input: string, init: RequestInit) => Promise<Response>} FetchLike
 * @typedef {{ ok: true, value: AizuchiReply } | { ok: false, message: string, status: number | null }} AizuchiResult
 */

export const CLIENT_ERRORS = Object.freeze({
  network: "通信できませんでした。接続を確認して、もう一度送ってください。",
  timeout: "応答に時間がかかっています。もう一度送ってください。",
  invalid: "うまく受け取れませんでした。もう一度送ってください。",
  generic: "相槌を受け取れませんでした。もう一度送ってください。",
});

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * サーバー応答の形を確かめる。
 * @param {unknown} data
 * @returns {AizuchiReply | null}
 */
export function parseReply(data) {
  if (!isObject(data)) return null;
  const { messages, aizuchi_type: type, band } = data;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 2) return null;
  if (!messages.every((m) => typeof m === "string" && m.trim().length > 0)) return null;
  if (typeof type !== "string" || !AIZUCHI_TYPES.includes(type)) return null;
  if (typeof band !== "string" || !BANDS.includes(band)) return null;
  return { messages: [...messages], aizuchi_type: type, band };
}

/**
 * エラー応答から利用者向けメッセージを取り出す（サーバーの文言は短い定型文のみ）。
 * @param {unknown} data
 * @returns {string}
 */
export function errorMessageFrom(data) {
  if (isObject(data) && isObject(data.error)) {
    const message = data.error.message;
    if (typeof message === "string" && message.length > 0 && message.length <= 120) return message;
  }
  return CLIENT_ERRORS.generic;
}

/**
 * 相槌を1回リクエストする。例外は投げず、結果オブジェクトで返す。
 * @param {AizuchiRequestBody} body
 * @param {{ fetch: FetchLike, timeoutMs?: number }} options
 * @returns {Promise<AizuchiResult>}
 */
export async function requestAizuchi(body, options) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    /** @type {Response} */
    let response;
    try {
      response = await options.fetch(API_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      return { ok: false, message: timedOut ? CLIENT_ERRORS.timeout : CLIENT_ERRORS.network, status: null };
    }

    /** @type {unknown} */
    let data = null;
    try {
      data = await response.json();
    } catch {
      if (timedOut) return { ok: false, message: CLIENT_ERRORS.timeout, status: null };
      data = null;
    }

    if (!response.ok) return { ok: false, message: errorMessageFrom(data), status: response.status };
    const reply = parseReply(data);
    if (!reply) return { ok: false, message: CLIENT_ERRORS.invalid, status: response.status };
    return { ok: true, value: reply };
  } finally {
    clearTimeout(timer);
  }
}
