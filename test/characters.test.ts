import { describe, expect, it } from "vitest";
import {
  CharacterDataError,
  UnknownCharacterError,
  loadCharacter,
  loadCharacterIndex,
  validateCharacter,
  validateCharacterIndex,
} from "../src/characters";
import { AIZUCHI_TYPES, BANDS } from "../src/types";
import productIndex from "../public/characters/index.json";
import unazuki from "../public/characters/unazuki.json";
import { assetsWith, makeCharacterData, mockAssets } from "./helpers";

describe("製品キャラクターデータ", () => {
  it("登録一覧が正しい形式で、宇奈月さんが既定", () => {
    const result = validateCharacterIndex(productIndex);
    expect(result.ok).toBe(true);
    expect(productIndex.default_character_id).toBe("unazuki");
  });

  it("宇奈月さんのデータが正しい形式（5種×3バンド×6文、重複なし）", () => {
    const result = validateCharacter(unazuki, "unazuki");
    if (!result.ok) throw new Error(result.reason);
    let total = 0;
    for (const type of AIZUCHI_TYPES) {
      for (const band of BANDS) {
        expect(result.value.dictionary[type][band]).toHaveLength(6);
        total += result.value.dictionary[type][band].length;
      }
    }
    expect(total).toBe(90);
    expect(result.value.anger_responses).toHaveLength(6);
  });

  it("anger_responses が欠けている・少なすぎる・辞書と重複するなら不正", () => {
    const missing = makeCharacterData("a");
    delete missing.anger_responses;
    expect(validateCharacter(missing, "a").ok).toBe(false);
    expect(validateCharacter(makeCharacterData("a", { anger_responses: ["x", "y"] }), "a").ok).toBe(false);
    expect(
      validateCharacter(makeCharacterData("a", { anger_responses: ["a:nod_listen:弱:0", "b", "c"] }), "a").ok,
    ).toBe(false);
    expect(
      validateCharacter(makeCharacterData("a", { anger_responses: ["b", "b", "c"] }), "a").ok,
    ).toBe(false);
  });
});

describe("登録一覧の検証", () => {
  it.each([
    ["オブジェクトでない", []],
    ["characters が空", { default_character_id: "a", characters: [] }],
    ["既定IDが一覧にない", { default_character_id: "b", characters: ["a"] }],
    ["IDの形式が不正", { default_character_id: "a", characters: ["a", "../etc"] }],
    ["IDが重複", { default_character_id: "a", characters: ["a", "a"] }],
    ["未知フィールド", { default_character_id: "a", characters: ["a"], extra: 1 }],
  ])("%s なら不正", (_, data) => {
    expect(validateCharacterIndex(data).ok).toBe(false);
  });
});

describe("キャラクター情報の検証", () => {
  it("テスト用データは正しい", () => {
    expect(validateCharacter(makeCharacterData("a"), "a").ok).toBe(true);
  });

  it("ファイル名と id が違えば不正", () => {
    expect(validateCharacter(makeCharacterData("a"), "b").ok).toBe(false);
  });

  it.each([
    ["display_name が空", { display_name: " " }],
    ["avatar がパスを含む", { avatar: "../x.webp" }],
    ["partner_description がない", { partner_description: undefined }],
    ["未知フィールド", { color: "red" }],
  ])("%s なら不正", (_, overrides) => {
    const data = makeCharacterData("a", overrides);
    if ("partner_description" in overrides) delete data.partner_description;
    expect(validateCharacter(data, "a").ok).toBe(false);
  });

  function withDictionary(mutate: (d: Record<string, Record<string, unknown>>) => void): unknown {
    const data = makeCharacterData("a");
    const dictionary = structuredClone(data.dictionary) as Record<string, Record<string, unknown>>;
    mutate(dictionary);
    return { ...data, dictionary };
  }

  it.each([
    ["タイプが欠けている", (d: Record<string, Record<string, unknown>>) => delete d.closing],
    ["未知のタイプ", (d: Record<string, Record<string, unknown>>) => (d.question_back = d.closing!)],
    ["バンドが欠けている", (d: Record<string, Record<string, unknown>>) => delete d.surprise!["強"]],
    ["セルの文が少なすぎる", (d: Record<string, Record<string, unknown>>) => (d.surprise!["強"] = ["x", "y"])],
    ["空文字を含む", (d: Record<string, Record<string, unknown>>) => (d.surprise!["強"] = ["x", "y", ""])],
    ["文字列以外を含む", (d: Record<string, Record<string, unknown>>) => (d.surprise!["強"] = ["x", "y", 3])],
    ["辞書内で重複", (d: Record<string, Record<string, unknown>>) => (d.surprise!["強"] = ["a:closing:弱:0", "y", "z"])],
  ])("辞書: %s なら不正", (_, mutate) => {
    expect(validateCharacter(withDictionary(mutate), "a").ok).toBe(false);
  });
});

describe("ASSETS からの読み込み", () => {
  it("登録一覧を読んでから <id>.json を読む", async () => {
    const assets = assetsWith(["alpha", "beta"]);
    const character = await loadCharacter(assets, "beta");
    expect(character.display_name).toBe("テストbeta");
    expect(assets.requested).toEqual(["/characters/index.json", "/characters/beta.json"]);
  });

  it("キャラクターを切り替えると、人物説明と辞書も切り替わる", async () => {
    const assets = assetsWith(["alpha", "beta"]);
    const alpha = await loadCharacter(assets, "alpha");
    const beta = await loadCharacter(assets, "beta");
    expect(alpha.partner_description).not.toBe(beta.partner_description);
    expect(alpha.dictionary.nod_listen["弱"][0]).toBe("alpha:nod_listen:弱:0");
    expect(beta.dictionary.nod_listen["弱"][0]).toBe("beta:nod_listen:弱:0");
  });

  it("一覧に追加するだけで新キャラクターを読める（コード変更不要）", async () => {
    const index = await loadCharacterIndex(assetsWith(["alpha", "gamma"]));
    expect(index.characters).toEqual(["alpha", "gamma"]);
  });

  it("一覧にないIDは、ファイルがあっても読まない", async () => {
    const assets = mockAssets({
      "/characters/index.json": { default_character_id: "alpha", characters: ["alpha"] },
      "/characters/alpha.json": makeCharacterData("alpha"),
      "/characters/hidden.json": makeCharacterData("hidden"),
    });
    await expect(loadCharacter(assets, "hidden")).rejects.toBeInstanceOf(UnknownCharacterError);
    expect(assets.requested).not.toContain("/characters/hidden.json");
  });

  it("形式不正なIDはアセットを読まずに拒否", async () => {
    const assets = assetsWith(["alpha"]);
    await expect(loadCharacter(assets, "../index")).rejects.toBeInstanceOf(UnknownCharacterError);
    expect(assets.requested).toEqual([]);
  });

  it("登録済みなのにファイルがなければデータ不備", async () => {
    const assets = mockAssets({
      "/characters/index.json": { default_character_id: "alpha", characters: ["alpha"] },
    });
    await expect(loadCharacter(assets, "alpha")).rejects.toBeInstanceOf(CharacterDataError);
  });

  it("JSON が壊れていればデータ不備", async () => {
    const assets = mockAssets({ "/characters/index.json": "{not json" });
    await expect(loadCharacterIndex(assets)).rejects.toBeInstanceOf(CharacterDataError);
  });

  it("中身の形式が不正ならデータ不備", async () => {
    const assets = mockAssets({
      "/characters/index.json": { default_character_id: "alpha", characters: ["alpha"] },
      "/characters/alpha.json": makeCharacterData("alpha", { dictionary: {} }),
    });
    await expect(loadCharacter(assets, "alpha")).rejects.toBeInstanceOf(CharacterDataError);
  });
});
