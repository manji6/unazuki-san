// キャラクター登録一覧の読み込みと選択（DOM に依存しない）
import { AIZUCHI_TYPES, BANDS, STORAGE_KEY } from "./config.js";

const ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const AVATAR_PATTERN = /^[a-z0-9][a-z0-9_-]*\.(webp|png|jpe?g|avif|svg)$/;

/**
 * @typedef {Record<string, Record<string, string[]>>} Dictionary
 * @typedef {object} Character
 * @property {string} id
 * @property {string} display_name
 * @property {string} avatar
 * @property {string} profile
 * @property {Dictionary} dictionary
 * @typedef {object} Registry
 * @property {string} defaultId
 * @property {Character[]} characters
 * @typedef {(path: string) => Promise<unknown>} JsonLoader
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function isText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * topic_wrap セル（弱/中/強が非空の文字列配列）を確認する。不正なら null。
 * @param {unknown} value
 * @returns {Record<string, string[]> | null}
 */
function parseTopicWrap(value) {
  if (!isObject(value)) return null;
  /** @type {Record<string, string[]>} */
  const cells = {};
  for (const band of BANDS) {
    const texts = value[band];
    if (!Array.isArray(texts) || texts.length === 0 || !texts.every(isText)) return null;
    cells[band] = [...texts];
  }
  return cells;
}

/**
 * 表示に必要な項目だけを確認して取り出す。不備があれば null。
 * @param {unknown} data
 * @param {string} expectedId
 * @returns {Character | null}
 */
export function parseCharacter(data, expectedId) {
  if (!isObject(data) || data.id !== expectedId) return null;
  if (!isText(data.display_name) || !isText(data.profile)) return null;
  if (typeof data.avatar !== "string" || !AVATAR_PATTERN.test(data.avatar)) return null;
  const source = data.dictionary;
  if (!isObject(source)) return null;
  /** @type {Dictionary} */
  const dictionary = {};
  for (const type of AIZUCHI_TYPES) {
    const cells = source[type];
    if (!isObject(cells)) return null;
    dictionary[type] = {};
    for (const band of BANDS) {
      const texts = cells[band];
      if (!Array.isArray(texts) || texts.length === 0 || !texts.every(isText)) return null;
      dictionary[type][band] = [...texts];
    }
  }
  // 話題の区切り（なるほど型）は任意。不正なら無かったものとして扱い、キャラクターは落とさない
  const topicWrap = parseTopicWrap(source.topic_wrap);
  if (topicWrap) dictionary.topic_wrap = topicWrap;
  return {
    id: expectedId,
    display_name: data.display_name,
    avatar: data.avatar,
    profile: data.profile,
    dictionary,
  };
}

/**
 * characters/index.json と各キャラクター情報を読み込む。
 * 読めなかったキャラクターは除外し、1人も残らなければエラーにする。
 * @param {JsonLoader} loadJson
 * @returns {Promise<Registry>}
 */
export async function loadRegistry(loadJson) {
  const index = await loadJson("/characters/index.json");
  if (!isObject(index) || !Array.isArray(index.characters)) {
    throw new Error("キャラクター一覧を読み込めませんでした");
  }
  const ids = [...new Set(index.characters.filter((id) => typeof id === "string" && ID_PATTERN.test(id)))];
  const loaded = await Promise.all(
    ids.map(async (id) => {
      try {
        return parseCharacter(await loadJson(`/characters/${id}.json`), id);
      } catch {
        return null;
      }
    }),
  );
  /** @type {Character[]} */
  const characters = loaded.filter((c) => c !== null);
  const first = characters[0];
  if (!first) throw new Error("キャラクターを読み込めませんでした");
  const defaultId =
    typeof index.default_character_id === "string" && characters.some((c) => c.id === index.default_character_id)
      ? index.default_character_id
      : first.id;
  return { defaultId, characters };
}

/**
 * 保存済みIDが登録されていればそれ、なければ既定のキャラクター。
 * @param {Registry} registry
 * @param {string | null} storedId
 * @returns {string}
 */
export function resolveInitialCharacterId(registry, storedId) {
  if (storedId && registry.characters.some((c) => c.id === storedId)) return storedId;
  return registry.defaultId;
}

/**
 * @param {Registry} registry
 * @param {string} id
 * @returns {Character | undefined}
 */
export function findCharacter(registry, id) {
  return registry.characters.find((c) => c.id === id);
}

/**
 * 「相手を変える」を出すかどうか（2人以上のときだけ）。
 * @param {Registry} registry
 */
export function canSwitchCharacter(registry) {
  return registry.characters.length >= 2;
}

/**
 * アバター画像のURL
 * @param {Character} character
 */
export function avatarUrl(character) {
  return `/characters/${encodeURIComponent(character.avatar)}`;
}

/**
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} StorageLike
 */

/**
 * 選択中キャラクターIDを読む（保存できない環境では null）。
 * @param {StorageLike | null | undefined} storage
 * @returns {string | null}
 */
export function readSelectedId(storage) {
  try {
    const value = storage?.getItem(STORAGE_KEY) ?? null;
    return value && ID_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * 選択中キャラクターIDだけを保存する（履歴は保存しない）。
 * @param {StorageLike | null | undefined} storage
 * @param {string} id
 */
export function writeSelectedId(storage, id) {
  try {
    storage?.setItem(STORAGE_KEY, id);
  } catch {
    // 保存できなくても動作には影響しない
  }
}
