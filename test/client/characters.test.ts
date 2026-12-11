import { describe, expect, it } from "vitest";
import {
  avatarUrl,
  canSwitchCharacter,
  findCharacter,
  loadRegistry,
  parseCharacter,
  readSelectedId,
  resolveInitialCharacterId,
  writeSelectedId,
} from "../../public/js/characters.js";
import { STORAGE_KEY } from "../../public/js/config.js";
import { buildMenuItems, parseRoute } from "../../public/js/navigation.js";
import productIndex from "../../public/characters/index.json";
import unazuki from "../../public/characters/unazuki.json";
import { makeCharacterData } from "../helpers";

/** パス → JSON の読み込みモック（見つからなければ例外） */
function loaderFor(files: Record<string, unknown>) {
  const requested: string[] = [];
  const load = async (path: string) => {
    requested.push(path);
    if (!Object.hasOwn(files, path)) throw new Error(`404 ${path}`);
    return structuredClone(files[path]);
  };
  return Object.assign(load, { requested });
}

function filesWith(ids: string[], defaultId = ids[0]) {
  const files: Record<string, unknown> = {
    "/characters/index.json": { default_character_id: defaultId, characters: ids },
  };
  for (const id of ids) files[`/characters/${id}.json`] = makeCharacterData(id);
  return files;
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("loadRegistry", () => {
  it("製品の登録一覧（1人）を読み込める", async () => {
    const registry = await loadRegistry(
      loaderFor({ "/characters/index.json": productIndex, "/characters/unazuki.json": unazuki }),
    );
    expect(registry.defaultId).toBe("unazuki");
    expect(registry.characters.map((c) => c.id)).toEqual(["unazuki"]);
    expect(canSwitchCharacter(registry)).toBe(false);
  });

  it("一覧に書かれたIDの分だけ動的に読み込む", async () => {
    const loader = loaderFor(filesWith(["alpha", "beta", "gamma"], "beta"));
    const registry = await loadRegistry(loader);
    expect(registry.characters.map((c) => c.display_name)).toEqual(["テストalpha", "テストbeta", "テストgamma"]);
    expect(registry.defaultId).toBe("beta");
    expect(loader.requested).toEqual([
      "/characters/index.json",
      "/characters/alpha.json",
      "/characters/beta.json",
      "/characters/gamma.json",
    ]);
  });

  it("読めないキャラクターは除外し、既定が消えたら先頭にする", async () => {
    const files = filesWith(["alpha", "beta"], "alpha");
    delete files["/characters/alpha.json"];
    const registry = await loadRegistry(loaderFor(files));
    expect(registry.characters.map((c) => c.id)).toEqual(["beta"]);
    expect(registry.defaultId).toBe("beta");
  });

  it("不正なIDやパス文字は読み込まない", async () => {
    const files = filesWith(["alpha"]);
    files["/characters/index.json"] = { default_character_id: "alpha", characters: ["alpha", "../secret", "Beta"] };
    const loader = loaderFor(files);
    const registry = await loadRegistry(loader);
    expect(registry.characters.map((c) => c.id)).toEqual(["alpha"]);
    expect(loader.requested).not.toContain("/characters/../secret.json");
  });

  it("1人も読めなければエラー", async () => {
    await expect(loadRegistry(loaderFor({}))).rejects.toThrow();
    const files = filesWith(["alpha"]);
    delete files["/characters/alpha.json"];
    await expect(loadRegistry(loaderFor(files))).rejects.toThrow();
  });
});

describe("parseCharacter", () => {
  it("IDがファイル名と違う、辞書が欠けている等は null", () => {
    expect(parseCharacter(makeCharacterData("alpha"), "beta")).toBeNull();
    const broken = makeCharacterData("alpha") as { dictionary: Record<string, unknown> };
    delete broken.dictionary.closing;
    expect(parseCharacter(broken, "alpha")).toBeNull();
    expect(parseCharacter(makeCharacterData("alpha", { avatar: "../x.webp" }), "alpha")).toBeNull();
  });

  it("topic_wrap は正しければ取り込み、不正ならキャラクターは残して無かった扱いにする", () => {
    expect(parseCharacter(unazuki, "unazuki")!.dictionary.topic_wrap).toEqual(unazuki.dictionary.topic_wrap);
    const withWrap = (wrap: unknown) => {
      const data = makeCharacterData("alpha") as { dictionary: Record<string, unknown> };
      data.dictionary.topic_wrap = wrap;
      return parseCharacter(data, "alpha");
    };
    const ok = { 弱: ["a"], 中: ["b"], 強: ["c"] };
    expect(withWrap(ok)?.dictionary.topic_wrap).toEqual(ok);
    for (const bad of [{ ...ok, 強: [] }, { ...ok, 中: [" "] }, { 弱: ["a"], 中: ["b"] }, "x", null]) {
      const character = withWrap(bad);
      expect(character).not.toBeNull();
      expect(character?.dictionary.topic_wrap).toBeUndefined();
    }
  });

  it("アバターURLは characters 配下", () => {
    const character = parseCharacter(unazuki, "unazuki")!;
    expect(avatarUrl(character)).toBe("/characters/unazuki-avatar.webp");
  });
});

describe("上部メニュー", () => {
  it("1人のときは「相手を変える」を出さない", () => {
    expect(buildMenuItems(1, "chat").map((i) => i.label)).toEqual(["チャット", "仕組み"]);
  });

  it("2人以上で「相手を変える」を出す", async () => {
    const registry = await loadRegistry(loaderFor(filesWith(["alpha", "beta"])));
    expect(canSwitchCharacter(registry)).toBe(true);
    expect(buildMenuItems(registry.characters.length, "chat").map((i) => i.label)).toEqual([
      "チャット",
      "仕組み",
      "相手を変える",
    ]);
  });

  it("現在のページに印を付ける", () => {
    expect(buildMenuItems(1, "how").find((i) => i.current)?.id).toBe("how");
    expect(parseRoute("#how")).toBe("how");
    expect(parseRoute("")).toBe("chat");
    expect(parseRoute("#chat")).toBe("chat");
    expect(parseRoute("#unknown")).toBe("chat");
  });
});

describe("選択中キャラクターの保存", () => {
  it("保存済みIDが登録されていれば使い、なければ既定", async () => {
    const registry = await loadRegistry(loaderFor(filesWith(["alpha", "beta"], "alpha")));
    expect(resolveInitialCharacterId(registry, "beta")).toBe("beta");
    expect(resolveInitialCharacterId(registry, "removed")).toBe("alpha");
    expect(resolveInitialCharacterId(registry, null)).toBe("alpha");
    expect(findCharacter(registry, "beta")?.display_name).toBe("テストbeta");
  });

  it("保存するのは選択IDだけ", () => {
    const storage = memoryStorage();
    writeSelectedId(storage, "beta");
    expect([...storage.data.entries()]).toEqual([[STORAGE_KEY, "beta"]]);
    expect(readSelectedId(storage)).toBe("beta");
  });

  it("壊れた値や使えないストレージでも落ちない", () => {
    expect(readSelectedId(memoryStorage({ [STORAGE_KEY]: "<script>" }))).toBeNull();
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readSelectedId(throwing)).toBeNull();
    expect(() => writeSelectedId(throwing, "alpha")).not.toThrow();
    expect(readSelectedId(null)).toBeNull();
  });
});
