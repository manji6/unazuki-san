// /api/aizuchi の呼び出し。fetch を注入できるようにしてテスト可能にする。
import { AIZUCHI_TYPES, API_PATH, BANDS, REQUEST_TIMEOUT_MS } from "./config.js";
import { FALLBACK_JUDGMENT } from "./judgment.js";

/**
 * @typedef {import("./chat-store.js").AizuchiRequestBody} AizuchiRequestBody
 * @typedef {import("./chat-store.js").AizuchiReply} AizuchiReply
 * @typedef {(input: string, init: RequestInit) => Promise<Response>} FetchLike
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * サーバー応答の形を確かめる。
 * @param {unknown} data
 * @returns {AizuchiReply | null}
 */
/**
 * 判定サマリーの形を軽く確かめる。壊れていたらフォールバック扱いにする。
 * @param {unknown} value
 * @returns {import("./judgment.js").JudgmentSummary}
 */
function parseJudgment(value) {
  if (!isObject(value) || typeof value.available !== "boolean") return { ...FALLBACK_JUDGMENT };
  if (!value.available) return { ...FALLBACK_JUDGMENT };
  return {
    available: true,
    final_type: typeof value.final_type === "string" ? value.final_type : "",
    final_type_label: typeof value.final_type_label === "string" ? value.final_type_label : "",
    final_band: typeof value.final_band === "string" ? value.final_band : "",
    raw_type: typeof value.raw_type === "string" ? value.raw_type : null,
    raw_type_label: typeof value.raw_type_label === "string" ? value.raw_type_label : null,
    top: Array.isArray(value.top)
      ? value.top
          .filter((t) => isObject(t) && typeof t.label === "string" && typeof t.percent === "number")
          .map((t) => ({ type: typeof t.type === "string" ? t.type : "", label: t.label, percent: t.percent }))
      : [],
    confidence_percent: typeof value.confidence_percent === "number" ? value.confidence_percent : null,
    is_finished_percent: typeof value.is_finished_percent === "number" ? value.is_finished_percent : null,
    needs_empathy_percent: typeof value.needs_empathy_percent === "number" ? value.needs_empathy_percent : null,
    intensity_level: typeof value.intensity_level === "number" ? value.intensity_level : null,
    intensity_percent: typeof value.intensity_percent === "number" ? value.intensity_percent : null,
    intensity_stages: Array.isArray(value.intensity_stages)
      ? value.intensity_stages
          .filter((s) => isObject(s) && typeof s.level === "number" && typeof s.percent === "number")
          .map((s) => ({ level: s.level, percent: s.percent }))
      : [],
    stance_shown_percent: typeof value.stance_shown_percent === "number" ? value.stance_shown_percent : null,
    self_deprecation_percent: typeof value.self_deprecation_percent === "number" ? value.self_deprecation_percent : null,
    hostility_percent: typeof value.hostility_percent === "number" ? value.hostility_percent : null,
    topic_wrap_percent: typeof value.topic_wrap_percent === "number" ? value.topic_wrap_percent : null,
    topic_wrap: value.topic_wrap === true,
    anger: value.anger === true,
    expressed_intensity_level:
      typeof value.expressed_intensity_level === "number" ? value.expressed_intensity_level : null,
    expressed_intensity_percent:
      typeof value.expressed_intensity_percent === "number" ? value.expressed_intensity_percent : null,
    expressed_intensity_stages: Array.isArray(value.expressed_intensity_stages)
      ? value.expressed_intensity_stages
          .filter((s) => isObject(s) && typeof s.level === "number" && typeof s.percent === "number")
          .map((s) => ({ level: s.level, percent: s.percent }))
      : [],
    follow_up: value.follow_up === true,
    steps: Array.isArray(value.steps) ? value.steps.filter((s) => typeof s === "string") : [],
    gated: value.gated === true,
    note: typeof value.note === "string" ? value.note : null,
  };
}

/** @param {unknown} data @returns {AizuchiReply | null} */
export function parseReply(data) {
  if (!isObject(data)) return null;
  const { messages, aizuchi_type: type, band } = data;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 2) return null;
  if (!messages.every((m) => typeof m === "string" && m.trim().length > 0)) return null;
  if (typeof type !== "string" || !AIZUCHI_TYPES.includes(type)) return null;
  if (typeof band !== "string" || !BANDS.includes(band)) return null;
  const chain = data.empathy_chain;
  const empathyChain =
    isObject(chain) && typeof chain.streak === "number" && typeof chain.pending === "number"
      ? { streak: chain.streak, pending: chain.pending }
      : undefined;
  return {
    messages: [...messages],
    aizuchi_type: type,
    band,
    anger: data.anger === true,
    topic_wrap: data.topic_wrap === true,
    empathy_chain: empathyChain,
    judgment: parseJudgment(data.judgment),
  };
}

/**
 * 相槌を1回だけリクエストする（再試行しない）。例外は投げない。
 * 通信失敗・タイムアウト・非成功応答・形の違う応答はすべて null を返し、
 * 呼び出し側が無難な相槌にフォールバックする。
 * @param {AizuchiRequestBody} body
 * @param {{ fetch: FetchLike, timeoutMs?: number }} options
 * @returns {Promise<AizuchiReply | null>}
 */
export async function requestAizuchi(body, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const response = await options.fetch(API_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    return parseReply(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
