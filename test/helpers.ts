import type { AssetFetcher } from "../src/characters";
import type { FetchLike } from "../src/jev";
import { AIZUCHI_TYPES, BANDS, type AizuchiType } from "../src/types";

/** テスト専用キャラクター（製品データとは別）。各セルの文は `<id>:<type>:<band>:<n>` */
export function makeCharacterData(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const dictionary: Record<string, Record<string, string[]>> = {};
  for (const type of AIZUCHI_TYPES) {
    dictionary[type] = {};
    for (const band of BANDS) {
      dictionary[type][band] = Array.from({ length: 6 }, (_, i) => `${id}:${type}:${band}:${i}`);
    }
  }
  dictionary.topic_wrap = {};
  for (const band of BANDS) {
    dictionary.topic_wrap[band] = Array.from({ length: 6 }, (_, i) => `${id}:topic_wrap:${band}:${i}`);
  }
  return {
    id,
    display_name: `テスト${id}`,
    avatar: `${id}-avatar.webp`,
    profile: "テスト用の人物",
    partner_description: `テスト用の聞き役 ${id}`,
    tone: "テスト用の口調",
    dictionary,
    anger_responses: Array.from({ length: 6 }, (_, i) => `${id}:anger:${i}`),
    ...overrides,
  };
}

/** パス → JSON（または生文字列）で応答する ASSETS モック */
export function mockAssets(files: Record<string, unknown>): AssetFetcher & { requested: string[] } {
  const requested: string[] = [];
  return {
    requested,
    async fetch(input: string) {
      const path = new URL(input).pathname;
      requested.push(path);
      if (!Object.hasOwn(files, path)) return new Response("Not Found", { status: 404 });
      const content = files[path];
      return new Response(typeof content === "string" ? content : JSON.stringify(content), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

export function assetsWith(ids: string[], defaultId = ids[0]): ReturnType<typeof mockAssets> {
  const files: Record<string, unknown> = {
    "/characters/index.json": { default_character_id: defaultId, characters: ids },
  };
  for (const id of ids) files[`/characters/${id}.json`] = makeCharacterData(id);
  return mockAssets(files);
}

export interface AnswerOptions {
  choice?: AizuchiType;
  confidence?: number;
  typeProbabilities?: Partial<Record<AizuchiType, number>>;
  isFinished?: number;
  needsEmpathy?: number;
  intensityProbabilities?: [number, number, number, number, number];
  /** 既定 0.9（立場が示されている＝ガードが発動しない値） */
  stanceShown?: number;
  /** 既定 0.1 */
  selfDeprecation?: number;
  /** 既定 0.05（当たり口調ではない＝ゲートキーパーは発動しない値） */
  hostilityToPartner?: number;
  /** 既定 0.1（話題の区切りではない＝なるほど型が発動しない値） */
  topicWrap?: number;
  /** 既定は段階3（ガードが発動しない値） */
  expressedProbabilities?: [number, number, number, number, number];
}

/** Jev の生応答（API 形式）を作る */
export function jevResponseBody(options: AnswerOptions = {}): Record<string, unknown> {
  const choice = options.choice ?? "empathize_positive";
  const probabilities: Record<string, number> = {
    nod_listen: 0.1,
    empathize_positive: 0.1,
    empathize_negative: 0.1,
    surprise: 0.1,
    closing: 0.1,
    [choice]: 0.6,
    ...options.typeProbabilities,
  };
  const intensity = options.intensityProbabilities ?? [0, 0, 1, 0, 0];
  const expressed = options.expressedProbabilities ?? [0, 0, 1, 0, 0];
  return {
    answers: {
      aizuchi_type: { choice, confidence: options.confidence ?? 0.9, probabilities },
      is_finished: { noul: options.isFinished ?? 0.9 },
      needs_empathy: { noul: options.needsEmpathy ?? 0.9 },
      intensity: {
        score: 2,
        confidence: 0.7,
        probabilities: Object.fromEntries(intensity.map((p, i) => [String(i), p])),
      },
      stance_shown: { noul: options.stanceShown ?? 0.9 },
      expressed_intensity: {
        score: 2,
        confidence: 0.7,
        probabilities: Object.fromEntries(expressed.map((p, i) => [String(i), p])),
      },
      self_deprecation: { noul: options.selfDeprecation ?? 0.1 },
      hostility_to_partner: { noul: options.hostilityToPartner ?? 0.05 },
      topic_wrap: { noul: options.topicWrap ?? 0.1 },
    },
  };
}

export interface RecordedCall {
  url: string;
  init: RequestInit;
}

/** 決まった応答を返す fetch モック。呼び出し内容を記録する。 */
export function mockFetch(
  respond: (call: RecordedCall) => Response | Promise<Response>,
): FetchLike & { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fn = async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return respond(call);
  };
  return Object.assign(fn, { calls });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** 正しい /api/aizuchi リクエスト本文 */
export function validRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    character_id: "alpha",
    latest_user_message: "今日ね、すごくいいことがあったの",
    recent_turns: [
      { role: "user", text: "ねぇねぇ聞いてよ" },
      { role: "friend", text: "うんうん" },
    ],
    consecutive_user_messages: 1,
    last_aizuchi_type: "nod_listen",
    recent_aizuchi_texts: ["うんうん"],
    ...overrides,
  };
}

/** 常に同じ値を返す乱数 */
export function fixedRandom(value: number): () => number {
  return () => value;
}
