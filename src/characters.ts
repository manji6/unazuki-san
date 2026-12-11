import { isValidCharacterId, type ValidationResult } from "./validate";
import {
  AIZUCHI_TYPES,
  BANDS,
  TOPIC_WRAP,
  isPlainObject,
  type Character,
  type CharacterIndex,
  type Dictionary,
} from "./types";

/** 静的アセットを読むための最小インターフェース（ASSETS binding 互換） */
export interface AssetFetcher {
  fetch(input: string): Promise<Response>;
}

/** アセット取得用のダミーオリジン。ASSETS binding はパス部分だけを見る。 */
const ASSET_ORIGIN = "https://assets.invalid";

export const CHARACTER_INDEX_PATH = "/characters/index.json";

export function characterPath(id: string): string {
  return `/characters/${id}.json`;
}

/** 1セルあたりの文の数（直近2回を避けて選べるよう最低3文） */
export const DICTIONARY_CELL_MIN = 3;
export const DICTIONARY_CELL_MAX = 20;
const MAX_TEXT_CHARS = 100;
const MAX_DESCRIPTION_CHARS = 500;
const AVATAR_PATTERN = /^[a-z0-9][a-z0-9_-]*\.(webp|png|jpe?g|avif|svg)$/;

const CHARACTER_KEYS = [
  "id",
  "display_name",
  "avatar",
  "profile",
  "partner_description",
  "tone",
  "dictionary",
  "anger_responses",
] as const;

/** キャラクターデータの不備（設定ミス）。利用者には内部エラーとして扱う。 */
export class CharacterDataError extends Error {
  override name = "CharacterDataError";
}

/** 未登録のキャラクターIDが指定された */
export class UnknownCharacterError extends Error {
  override name = "UnknownCharacterError";
}

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function isNonEmptyString(value: unknown, maxChars: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && [...value].length <= maxChars;
}

export function validateCharacterIndex(data: unknown): ValidationResult<CharacterIndex> {
  if (!isPlainObject(data)) return fail("index must be an object");
  for (const key of Object.keys(data)) {
    if (key !== "default_character_id" && key !== "characters") return fail(`unknown field: ${key}`);
  }
  const ids = data.characters;
  if (!Array.isArray(ids) || ids.length === 0) return fail("characters must be a non-empty array");
  for (const id of ids) {
    if (!isValidCharacterId(id)) return fail(`invalid character id: ${String(id)}`);
  }
  if (new Set(ids).size !== ids.length) return fail("characters must not contain duplicates");
  const defaultId = data.default_character_id;
  if (!isValidCharacterId(defaultId) || !ids.includes(defaultId)) {
    return fail("default_character_id must be one of characters");
  }
  return { ok: true, value: { default_character_id: defaultId, characters: [...ids] as string[] } };
}

function validateDictionary(data: unknown, seenOut?: Set<string>): ValidationResult<Dictionary> {
  if (!isPlainObject(data)) return fail("dictionary must be an object");
  for (const key of Object.keys(data)) {
    if (key !== TOPIC_WRAP && !(AIZUCHI_TYPES as readonly string[]).includes(key)) {
      return fail(`unknown aizuchi type: ${key}`);
    }
  }
  const seen = new Set<string>();
  const result = {} as Record<string, Record<string, string[]>>;
  // topic_wrap は任意キー（無くてもよい）。ある場合は相槌5種と同じセル規則で検証する
  const cellKeys: string[] = [...AIZUCHI_TYPES];
  if (Object.hasOwn(data, TOPIC_WRAP)) cellKeys.push(TOPIC_WRAP);
  for (const type of cellKeys) {
    const cells = data[type];
    if (!isPlainObject(cells)) return fail(`dictionary.${type} must be an object`);
    for (const key of Object.keys(cells)) {
      if (!(BANDS as readonly string[]).includes(key)) return fail(`unknown band: ${type}.${key}`);
    }
    result[type] = {};
    for (const band of BANDS) {
      const texts = cells[band];
      if (!Array.isArray(texts)) return fail(`dictionary.${type}.${band} must be an array`);
      if (texts.length < DICTIONARY_CELL_MIN || texts.length > DICTIONARY_CELL_MAX) {
        return fail(`dictionary.${type}.${band} must have ${DICTIONARY_CELL_MIN}-${DICTIONARY_CELL_MAX} texts`);
      }
      for (const text of texts) {
        if (!isNonEmptyString(text, MAX_TEXT_CHARS)) return fail(`dictionary.${type}.${band} has an invalid text`);
        if (seen.has(text)) return fail(`dictionary has a duplicate text: ${text}`);
        seen.add(text);
      }
      result[type][band] = [...texts] as string[];
    }
  }
  if (seenOut) for (const text of seen) seenOut.add(text);
  return { ok: true, value: result as unknown as Dictionary };
}

function validateAngerResponses(data: unknown, seen: ReadonlySet<string>): ValidationResult<string[]> {
  if (!Array.isArray(data)) return fail("anger_responses must be an array");
  if (data.length < DICTIONARY_CELL_MIN || data.length > DICTIONARY_CELL_MAX) {
    return fail(`anger_responses must have ${DICTIONARY_CELL_MIN}-${DICTIONARY_CELL_MAX} texts`);
  }
  const local = new Set<string>();
  for (const text of data) {
    if (!isNonEmptyString(text, MAX_TEXT_CHARS)) return fail("anger_responses has an invalid text");
    if (local.has(text) || seen.has(text)) return fail(`anger_responses has a duplicate text: ${text}`);
    local.add(text);
  }
  return { ok: true, value: [...data] as string[] };
}

export function validateCharacter(data: unknown, expectedId: string): ValidationResult<Character> {
  if (!isPlainObject(data)) return fail("character must be an object");
  for (const key of Object.keys(data)) {
    if (!(CHARACTER_KEYS as readonly string[]).includes(key)) return fail(`unknown field: ${key}`);
  }
  if (data.id !== expectedId) return fail("id does not match the file name");
  if (!isNonEmptyString(data.display_name, 40)) return fail("display_name is invalid");
  if (typeof data.avatar !== "string" || !AVATAR_PATTERN.test(data.avatar)) return fail("avatar is invalid");
  if (!isNonEmptyString(data.profile, MAX_DESCRIPTION_CHARS)) return fail("profile is invalid");
  if (!isNonEmptyString(data.partner_description, MAX_DESCRIPTION_CHARS)) {
    return fail("partner_description is invalid");
  }
  if (!isNonEmptyString(data.tone, MAX_DESCRIPTION_CHARS)) return fail("tone is invalid");
  const seen = new Set<string>();
  const dictionary = validateDictionary(data.dictionary, seen);
  if (!dictionary.ok) return dictionary;
  const anger = validateAngerResponses(data.anger_responses, seen);
  if (!anger.ok) return anger;
  return {
    ok: true,
    value: {
      id: expectedId,
      display_name: data.display_name,
      avatar: data.avatar,
      profile: data.profile,
      partner_description: data.partner_description,
      tone: data.tone,
      dictionary: dictionary.value,
      anger_responses: anger.value,
    },
  };
}

async function fetchJson(assets: AssetFetcher, path: string): Promise<unknown> {
  let response: Response;
  try {
    response = await assets.fetch(`${ASSET_ORIGIN}${path}`);
  } catch {
    throw new CharacterDataError(`failed to fetch ${path}`);
  }
  if (!response.ok) throw new CharacterDataError(`${path} returned ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new CharacterDataError(`${path} is not valid JSON`);
  }
}

export async function loadCharacterIndex(assets: AssetFetcher): Promise<CharacterIndex> {
  const result = validateCharacterIndex(await fetchJson(assets, CHARACTER_INDEX_PATH));
  if (!result.ok) throw new CharacterDataError(`characters/index.json: ${result.reason}`);
  return result.value;
}

/**
 * 登録一覧を確認したうえで、指定IDのキャラクター情報を読み込む。
 * 一覧にないIDは UnknownCharacterError、データ不備は CharacterDataError。
 */
export async function loadCharacter(assets: AssetFetcher, id: string): Promise<Character> {
  if (!isValidCharacterId(id)) throw new UnknownCharacterError(id);
  const index = await loadCharacterIndex(assets);
  if (!index.characters.includes(id)) throw new UnknownCharacterError(id);
  const result = validateCharacter(await fetchJson(assets, characterPath(id)), id);
  if (!result.ok) throw new CharacterDataError(`characters/${id}.json: ${result.reason}`);
  return result.value;
}
