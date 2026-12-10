// ページ切り替えと上部メニューの項目（DOM に依存しない）

/** @typedef {"chat" | "how"} Route */
/** @typedef {{ id: "chat" | "how" | "switch", label: string, href?: string, current: boolean }} MenuItem */

/**
 * URL のハッシュから表示ページを決める。
 * @param {string} hash
 * @returns {Route}
 */
export function parseRoute(hash) {
  return hash === "#how" ? "how" : "chat";
}

/**
 * 上部メニューの項目。「相手を変える」は登録キャラクターが2人以上のときだけ出す。
 * @param {number} characterCount
 * @param {Route} route
 * @returns {MenuItem[]}
 */
export function buildMenuItems(characterCount, route) {
  /** @type {MenuItem[]} */
  const items = [
    { id: "chat", label: "チャット", href: "#chat", current: route === "chat" },
    { id: "how", label: "仕組み", href: "#how", current: route === "how" },
  ];
  if (characterCount >= 2) items.push({ id: "switch", label: "相手を変える", current: false });
  return items;
}
