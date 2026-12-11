import { JEV_MODEL, QUESTIONS } from "./questions";
import {
  AIZUCHI_TYPES,
  isAizuchiType,
  isPlainObject,
  type AizuchiRequest,
  type AizuchiType,
  type Character,
} from "./types";
import type { ValidationResult } from "./validate";

export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const DEFAULT_JEV_TIMEOUT_MS = 10_000;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Jev に渡す会話 State */
export interface JevState {
  conversation: {
    partner: string;
    recent_turns: { role: "user" | "friend"; text: string }[];
    latest_user_message: string;
    consecutive_user_messages: number;
    last_aizuchi_type: AizuchiType | null;
  };
}

/** 検証済みの Jev 判定値 */
export interface JevAnswers {
  aizuchiType: {
    choice: AizuchiType;
    confidence: number;
    probabilities: Record<AizuchiType, number>;
  };
  isFinished: number;
  needsEmpathy: number;
  intensity: {
    score: number;
    confidence: number;
    /** 段階1〜5に対応する確率（API の "0".."4"） */
    probabilities: [number, number, number, number, number];
  };
  stanceShown: number;
  selfDeprecation: number;
  /** 聞き手（宇奈月さん）に向けた攻撃・叱責・侮辱の確率 */
  hostilityToPartner: number;
  /** 話題の一区切りで「なるほど」型の受け止めが自然な位置にある確率 */
  topicWrap: number;
  /** ユーザーが言葉の上で表している感情の強さ（Score） */
  expressedIntensity: {
    score: number;
    confidence: number;
    probabilities: [number, number, number, number, number];
  };
}

type ScoreAnswer = JevAnswers["intensity"];

export type JevErrorKind = "timeout" | "upstream_status" | "invalid_response" | "network";

export class JevError extends Error {
  override name = "JevError";
  constructor(
    readonly kind: JevErrorKind,
    message: string,
  ) {
    super(message);
  }
}

/** State はサーバー側で組み立てる。partner は選択中キャラクターの人物説明。 */
export function buildState(request: AizuchiRequest, character: Character): JevState {
  return {
    conversation: {
      partner: character.partner_description,
      recent_turns: request.recent_turns.map((turn) => ({ role: turn.role, text: turn.text })),
      latest_user_message: request.latest_user_message,
      consecutive_user_messages: request.consecutive_user_messages,
      last_aizuchi_type: request.last_aizuchi_type,
    },
  };
}

export function buildJevRequestBody(state: JevState): string {
  return JSON.stringify({ model: JEV_MODEL, state, questions: QUESTIONS });
}

function isProbability(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/** Score 回答を検証して取り出す。不正なら理由の文字列を返す */
function parseScore(value: unknown, name: string): ScoreAnswer | string {
  if (!isPlainObject(value)) return `${name} is missing`;
  if (typeof value.score !== "number" || !Number.isFinite(value.score)) return `${name}.score is invalid`;
  if (!isProbability(value.confidence)) return `${name}.confidence is invalid`;
  if (!isPlainObject(value.probabilities)) return `${name}.probabilities is invalid`;
  const levels: number[] = [];
  for (const key of ["0", "1", "2", "3", "4"]) {
    const p = value.probabilities[key];
    if (!isProbability(p)) return `${name}.probabilities.${key} is invalid`;
    levels.push(p);
  }
  return {
    score: value.score,
    confidence: value.confidence,
    probabilities: levels as ScoreAnswer["probabilities"],
  };
}

/** Jev 応答を検証し、必要な値だけを取り出す */
export function parseJevAnswers(data: unknown): ValidationResult<JevAnswers> {
  if (!isPlainObject(data) || !isPlainObject(data.answers)) return fail("answers is missing");
  const answers = data.answers;

  const type = answers.aizuchi_type;
  if (!isPlainObject(type)) return fail("aizuchi_type is missing");
  if (!isAizuchiType(type.choice)) return fail("aizuchi_type.choice is invalid");
  if (!isProbability(type.confidence)) return fail("aizuchi_type.confidence is invalid");
  if (!isPlainObject(type.probabilities)) return fail("aizuchi_type.probabilities is invalid");
  const typeProbabilities = {} as Record<AizuchiType, number>;
  for (const key of AIZUCHI_TYPES) {
    const p = type.probabilities[key];
    if (!isProbability(p)) return fail(`aizuchi_type.probabilities.${key} is invalid`);
    typeProbabilities[key] = p;
  }

  const finished = answers.is_finished;
  if (!isPlainObject(finished) || !isProbability(finished.noul)) return fail("is_finished is invalid");
  const empathy = answers.needs_empathy;
  if (!isPlainObject(empathy) || !isProbability(empathy.noul)) return fail("needs_empathy is invalid");

  const intensity = parseScore(answers.intensity, "intensity");
  if (typeof intensity === "string") return fail(intensity);
  const expressed = parseScore(answers.expressed_intensity, "expressed_intensity");
  if (typeof expressed === "string") return fail(expressed);
  const stance = answers.stance_shown;
  if (!isPlainObject(stance) || !isProbability(stance.noul)) return fail("stance_shown is invalid");
  const selfDep = answers.self_deprecation;
  if (!isPlainObject(selfDep) || !isProbability(selfDep.noul)) return fail("self_deprecation is invalid");
  const hostility = answers.hostility_to_partner;
  if (!isPlainObject(hostility) || !isProbability(hostility.noul)) {
    return fail("hostility_to_partner is invalid");
  }
  const topicWrap = answers.topic_wrap;
  if (!isPlainObject(topicWrap) || !isProbability(topicWrap.noul)) return fail("topic_wrap is invalid");

  return {
    ok: true,
    value: {
      aizuchiType: { choice: type.choice, confidence: type.confidence, probabilities: typeProbabilities },
      isFinished: finished.noul,
      needsEmpathy: empathy.noul,
      intensity,
      stanceShown: stance.noul,
      selfDeprecation: selfDep.noul,
      hostilityToPartner: hostility.noul,
      topicWrap: topicWrap.noul,
      expressedIntensity: expressed,
    },
  };
}

export interface JevClientOptions {
  apiKey: string;
  fetch: FetchLike;
  timeoutMs?: number;
  endpoint?: string;
}

/** Jev に State と固定 Questions を1回で送り、検証済みの判定値を返す */
export async function askJev(state: JevState, options: JevClientOptions): Promise<JevAnswers> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_JEV_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await options.fetch(options.endpoint ?? JEV_ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        body: buildJevRequestBody(state),
        signal: controller.signal,
      });
    } catch {
      if (timedOut) throw new JevError("timeout", "Jev request timed out");
      throw new JevError("network", "Jev request failed");
    }

    if (!response.ok) {
      // 本文は内部情報を含み得るので読み捨てる
      await response.body?.cancel().catch(() => {});
      throw new JevError("upstream_status", `Jev returned ${response.status}`);
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      if (timedOut) throw new JevError("timeout", "Jev response timed out");
      throw new JevError("invalid_response", "Jev response is not JSON");
    }
    const parsed = parseJevAnswers(data);
    if (!parsed.ok) throw new JevError("invalid_response", `Jev response is invalid: ${parsed.reason}`);
    return parsed.value;
  } finally {
    clearTimeout(timer);
  }
}
