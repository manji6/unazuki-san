import {
  CharacterDataError,
  UnknownCharacterError,
  loadCharacter,
  type AssetFetcher,
} from "./characters";
import { composeMessages, decide, fallback, type Decision, type Random } from "./decide";
import { JevError, askJev, buildState, type FetchLike, type JevAnswers } from "./jev";
import { buildJudgmentSummary } from "./summary";
import type { AizuchiResponse } from "./types";
import { LIMITS, validateAizuchiRequest } from "./validate";

export const API_PATH = "/api/aizuchi";

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface HandlerDeps {
  assets: AssetFetcher;
  apiKey: string | undefined;
  fetch: FetchLike;
  rateLimiter?: RateLimiter;
  random?: Random;
  timeoutMs?: number;
  logError?: (message: string) => void;
}

type ErrorCode =
  | "not_found"
  | "method_not_allowed"
  | "rate_limited"
  | "unsupported_media_type"
  | "payload_too_large"
  | "invalid_request"
  | "unknown_character"
  | "internal_error";

/**
 * 検証・ルーティング用の短いメッセージ。内部詳細は含めない。
 * Jev の失敗はエラーにせず、無難な相槌で応答する（handleAizuchi 参照）。
 */
const ERROR_MESSAGES: Record<ErrorCode, string> = {
  not_found: "見つかりませんでした。",
  method_not_allowed: "この方法では送信できません。",
  rate_limited: "少し時間をおいてから、もう一度送ってください。",
  unsupported_media_type: "送信形式が正しくありません。",
  payload_too_large: "送信内容が長すぎます。",
  invalid_request: "送信内容が正しくありません。",
  unknown_character: "その相手は見つかりませんでした。",
  internal_error: "問題が発生しました。",
};

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
} as const;

function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

function errorResponse(code: ErrorCode, status: number, extraHeaders: Record<string, string> = {}): Response {
  return json({ error: { code, message: ERROR_MESSAGES[code] } }, status, extraHeaders);
}

function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(";")[0]?.trim().toLowerCase() === "application/json";
}

/** 本文を上限バイト数まで読む。超えたら null。 */
async function readBodyWithLimit(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length > maxBytes) return null;
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function handleAizuchi(request: Request, deps: HandlerDeps): Promise<Response> {
  const log = deps.logError ?? ((message: string) => console.error(message));

  // 上流 API へ行く前にレート制限を判定する
  if (deps.rateLimiter) {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    try {
      const { success } = await deps.rateLimiter.limit({ key });
      if (!success) return errorResponse("rate_limited", 429, { "retry-after": "60" });
    } catch {
      log("rate limiter unavailable");
    }
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return errorResponse("unsupported_media_type", 415);
  }

  const bytes = await readBodyWithLimit(request, LIMITS.maxBodyBytes);
  if (bytes === null) return errorResponse("payload_too_large", 413);

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return errorResponse("invalid_request", 400);
  }
  const validated = validateAizuchiRequest(body);
  if (!validated.ok) return errorResponse("invalid_request", 400);
  const input = validated.value;

  let character;
  try {
    character = await loadCharacter(deps.assets, input.character_id);
  } catch (error) {
    if (error instanceof UnknownCharacterError) return errorResponse("unknown_character", 400);
    log(error instanceof CharacterDataError ? error.message : "failed to load character");
    return errorResponse("internal_error", 500);
  }

  // ここから先は入力もキャラクターも正しい。判定が得られなくても会話を止めず、
  // いちばん無難な相槌（うなずき・弱）を通常の応答として返す。
  // ログには発話内容やキー、上流の本文を残さない（JevError の message は定型文のみ）。
  let decision: Decision;
  let answers: JevAnswers | null = null;
  if (!deps.apiKey) {
    log("TYPESAFE_API_KEY is not configured; using fallback aizuchi");
    decision = fallback("unavailable");
  } else {
    try {
      answers = await askJev(buildState(input, character), {
        apiKey: deps.apiKey,
        fetch: deps.fetch,
        ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
      });
      const chain = input.empathy_chain ?? { prev_reply_empathy: false, streak: 0, pending: 0 };
      decision = decide(answers, {
        state: { streak: chain.streak, pending: chain.pending },
        prevReplyEmpathy: chain.prev_reply_empathy,
        userText: input.latest_user_message,
      });
    } catch (error) {
      log(
        error instanceof JevError
          ? `${error.message} (${error.kind}); using fallback aizuchi`
          : "unexpected error while calling Jev; using fallback aizuchi",
      );
      decision = fallback("unavailable");
    }
  }

  const messages = composeMessages(decision, character, input.recent_aizuchi_texts, deps.random ?? Math.random);
  const response: AizuchiResponse = {
    messages,
    aizuchi_type: decision.type,
    band: decision.band,
    anger: decision.anger ?? false,
    topic_wrap: decision.topicWrap ?? false,
    empathy_chain: decision.chain?.nextState ?? {
      streak: input.empathy_chain?.streak ?? 0,
      pending: input.empathy_chain?.pending ?? 0,
    },
    judgment: buildJudgmentSummary(answers, decision),
  };
  return json(response, 200);
}

/** /api/* のリクエストを処理する。依存はすべて引数で受け取る。 */
export async function handleRequest(request: Request, deps: HandlerDeps): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === API_PATH) {
    if (request.method !== "POST") return errorResponse("method_not_allowed", 405, { allow: "POST" });
    try {
      return await handleAizuchi(request, deps);
    } catch {
      (deps.logError ?? console.error)("unhandled error");
      return errorResponse("internal_error", 500);
    }
  }

  return errorResponse("not_found", 404);
}
