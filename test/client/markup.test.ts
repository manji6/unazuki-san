import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import html from "../../public/index.html?raw";
import appJs from "../../public/js/app.js?raw";

describe("index.html", () => {
  it("app.js が参照する要素がすべてある", () => {
    const ids = [...appJs.matchAll(/query\("#([a-z-]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) expect(html, `#${id}`).toContain(`id="${id}"`);
  });

  it("日本語・入力欄のラベル・会話のライブリージョン", () => {
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain('<label class="visually-hidden" for="composer-input">');
    expect(html).toMatch(/id="messages"[^>]*role="log"/);
    expect(html).toMatch(/id="menu-button"[^>]*aria-expanded="false"/);
  });

  it("ページタイトルはチャット／仕組みとも新しいタイトル", () => {
    expect(html).toContain("<title>ねぇねぇ聞いてよ宇奈月さん！</title>");
    expect(appJs).toContain('const PAGE_TITLE = "ねぇねぇ聞いてよ宇奈月さん！"');
    expect(appJs).toContain("document.title = PAGE_TITLE;");
    expect(appJs).not.toContain("仕組み - ");
  });

  it("外部のスクリプト・画像・フォントを読み込まない", () => {
    expect(html).not.toMatch(/<(script|img)[^>]*src="https?:/);
    expect(html).not.toMatch(/<link[^>]*rel="stylesheet"[^>]*href="https?:/);
  });

  it("SNSプレビュー用のmetaタグがある", () => {
    expect(html).toContain('<link rel="canonical" href="https://unazuki-san.amanohashi.date/" />');
    expect(html).toMatch(/<meta name="description" content="[^"]*宇奈月さん[^"]*"/);
    for (const prop of ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:image", "og:image:width", "og:image:height", "og:image:alt"]) {
      expect(html, prop).toContain(`property="${prop}"`);
    }
    expect(html).toContain('property="og:image" content="https://unazuki-san.amanohashi.date/og.png"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    for (const name of ["twitter:card", "twitter:title", "twitter:description", "twitter:image"]) {
      expect(html, name).toContain(`name="${name}"`);
    }
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });
});

describe("og.png", () => {
  it("1200x630のPNGとして実在する", () => {
    const png = readFileSync("public/og.png");
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });
});
