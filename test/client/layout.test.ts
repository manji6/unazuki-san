// レスポンシブ表示とアクセシビリティの要所が CSS から消えていないかを確かめる
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import html from "../../public/index.html?raw";
import appJs from "../../public/js/app.js?raw";
import chatViewJs from "../../public/js/chat-view.js?raw";

// CSS は Vitest が ?raw でも空に差し替えるので、ファイルを直接読む（実行はリポジトリ直下から）
const css = readFileSync("public/css/app.css", "utf8");
/** コメントを除いた CSS */
const source = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** カスタムプロパティの px 値 */
function pxVar(name: string): number {
  const match = source.match(new RegExp(`${name}:\\s*(\\d+)px`));
  if (!match) throw new Error(`${name} is not defined`);
  return Number(match[1]);
}

/** 指定した幅以上で効く @media ブロックの中身をまとめて返す */
function mediaMinWidth(px: number): string {
  const blocks: string[] = [];
  const pattern = new RegExp(`@media \\(min-width: ${px}px\\)\\s*\\{`, "g");
  for (const match of source.matchAll(pattern)) {
    let depth = 1;
    let i = (match.index ?? 0) + match[0].length;
    const start = i;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
    blocks.push(source.slice(start, i - 1));
  }
  return blocks.join("\n");
}

describe("シェル幅", () => {
  it("チャットは 800〜880px、仕組みは 1040〜1120px まで広がる", () => {
    expect(pxVar("--shell-chat-max")).toBeGreaterThanOrEqual(800);
    expect(pxVar("--shell-chat-max")).toBeLessThanOrEqual(880);
    expect(pxVar("--shell-how-max")).toBeGreaterThanOrEqual(1040);
    expect(pxVar("--shell-how-max")).toBeLessThanOrEqual(1120);
  });

  it("ページ状態でシェル幅を切り替える（HTML の初期値と app.js の更新）", () => {
    expect(source).toMatch(/\.app\[data-page="how"\]\s*\{[^}]*--shell-max:\s*var\(--shell-how-max\)/);
    expect(html).toMatch(/class="app"[^>]*data-page="chat"/);
    expect(appJs).toContain("dataset.page");
  });

  it("横あふれを overflow-x: hidden で隠さない", () => {
    expect(source).not.toMatch(/overflow-x:\s*hidden/);
  });
});

describe("チャットの行長", () => {
  it("スマホは従来どおり、768px 以上ではユーザー吹き出しを 68% かつ 560px までにする", () => {
    expect(source).toMatch(/--bubble-user-max:\s*78%/);
    expect(mediaMinWidth(768)).toMatch(/--bubble-user-max:\s*min\(68%,\s*560px\)/);
    expect(mediaMinWidth(768)).toMatch(/--bubble-friend-max:\s*min\(/);
    expect(source).toMatch(/\.bubble--user\s*\{[^}]*max-width:\s*var\(--bubble-user-max\)/);
    expect(source).toMatch(/\.message-body\s*\{[^}]*max-width:\s*var\(--bubble-friend-max\)/);
  });

  it("長い文字列やURLは吹き出しの中で折り返す", () => {
    expect(source).toMatch(/\.bubble\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});

describe("仕組みページ", () => {
  it("全体フローは段組みにし、段組みでは下向き矢印を外す", () => {
    expect(mediaMinWidth(960)).toMatch(/\.flow\s*\{[^}]*repeat\(3,/);
    expect(mediaMinWidth(600)).toMatch(/\.flow-step \+ \.flow-step::before\s*\{[^}]*content:\s*none/);
  });

  it("リード文は読みやすい行長に制限する", () => {
    expect(source).toMatch(/\.how-lead\s*\{[^}]*max-width:\s*var\(--measure\)/);
  });
});

describe("維持すべきもの", () => {
  it("dvh・safe-area・focus-visible・動きを減らす・強制カラー", () => {
    expect(source).toContain("100dvh");
    expect(source).toContain("env(safe-area-inset-bottom)");
    expect(source).toContain(":focus-visible");
    expect(source).toContain("@media (prefers-reduced-motion: reduce)");
    expect(source).toContain("@media (forced-colors: active)");
  });

  it("主要なボタンは 44px 級のタップ領域", () => {
    expect(source).toMatch(/\.icon-button\s*\{[^}]*height:\s*44px/);
    expect(source).toMatch(/\.text-button\s*\{[^}]*min-height:\s*44px/);
  });
});

describe("送信エラー表示の撤去", () => {
  it("エラー吹き出し・再送ボタンの CSS と描画が残っていない", () => {
    for (const name of ["send-error", "retry-button", "message--failed"]) {
      expect(source, name).not.toContain(name);
      expect(chatViewJs, name).not.toContain(name);
    }
    expect(chatViewJs).not.toContain("再送");
  });
});
