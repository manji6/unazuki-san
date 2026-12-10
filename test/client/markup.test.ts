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
    expect(html).not.toMatch(/(src|href)="https?:/);
  });
});
