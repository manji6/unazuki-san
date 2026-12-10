// 画面全体の組み立て。状態は chat-store、判定に関わる処理はサーバー側にある。
import { requestAizuchi } from "./api.js";
import {
  avatarUrl,
  findCharacter,
  loadRegistry,
  readSelectedId,
  resolveInitialCharacterId,
  writeSelectedId,
} from "./characters.js";
import {
  acceptReply,
  appendFriendMessage,
  beginSend,
  buildRequest,
  charLength,
  createChatStore,
  fallbackReply,
  finishSend,
  isSending,
  prepareMessage,
} from "./chat-store.js";
import { createChatView } from "./chat-view.js";
import { DOUBLE_BUBBLE_GAP_MS, LIMITS } from "./config.js";
import { h, query } from "./dom.js";
import { renderHowPage } from "./how-view.js";
import { shouldSubmitOnKey } from "./keyboard.js";
import { buildMenuItems, parseRoute } from "./navigation.js";
import { pickTypingDelay, remainingDelay, wait } from "./timing.js";

/**
 * @typedef {import("./characters.js").Registry} Registry
 * @typedef {import("./characters.js").Character} Character
 * @typedef {import("./chat-store.js").Conversation} Conversation
 * @typedef {import("./chat-store.js").UserMessage} UserMessage
 */

const APP_NAME = "ねぇねぇ聞いてよ！";
/** ブラウザタブに表示するページタイトル（チャット／仕組みで共通） */
const PAGE_TITLE = "ねぇねぇ聞いてよ宇奈月さん！";
/** 文字数カウンターを出し始める文字数 */
const COUNTER_FROM = LIMITS.maxMessageChars - 100;

const el = {
  app: query("#app", HTMLElement),
  partnerAvatar: query("#partner-avatar", HTMLImageElement),
  partnerName: query("#partner-name", HTMLElement),
  menuButton: query("#menu-button", HTMLButtonElement),
  menuPanel: query("#site-menu", HTMLElement),
  menuList: query("#menu-list", HTMLUListElement),
  chatPage: query("#chat-page", HTMLElement),
  chatHeading: query("#chat-heading", HTMLElement),
  chatIntro: query("#chat-intro", HTMLElement),
  scroller: query("#chat-scroll", HTMLElement),
  messages: query("#messages", HTMLOListElement),
  typing: query("#typing", HTMLElement),
  typingAvatar: query("#typing-avatar", HTMLImageElement),
  typingLabel: query("#typing-label", HTMLElement),
  loadError: query("#load-error", HTMLElement),
  composer: query("#composer", HTMLFormElement),
  input: query("#composer-input", HTMLTextAreaElement),
  sendButton: query("#send-button", HTMLButtonElement),
  counter: query("#composer-counter", HTMLElement),
  howPage: query("#how-page", HTMLElement),
  switchDialog: query("#switch-dialog", HTMLDialogElement),
  switchList: query("#switch-list", HTMLUListElement),
  status: query("#sr-status", HTMLElement),
};

const store = createChatStore();
/** @type {Registry | null} */
let registry = null;
/** @type {string | null} */
let currentId = null;
let composing = false;

const view = createChatView({
  list: el.messages,
  scroller: el.scroller,
  typing: el.typing,
  typingAvatar: el.typingAvatar,
});

/** @returns {Character | null} */
function currentCharacter() {
  return registry && currentId ? (findCharacter(registry, currentId) ?? null) : null;
}

/** @returns {Conversation | null} */
function currentConversation() {
  return currentId ? store.get(currentId) : null;
}

/** スクリーンリーダー向けの短いお知らせ */
function announce(/** @type {string} */ text) {
  el.status.textContent = "";
  // 同じ文でも読み上げられるよう、空にしてから入れる
  requestAnimationFrame(() => {
    el.status.textContent = text;
  });
}

// ---------- 入力欄 ----------

function autosize() {
  el.input.style.height = "auto";
  el.input.style.height = `${el.input.scrollHeight}px`;
}

function updateComposer() {
  const conversation = currentConversation();
  const ready = Boolean(conversation);
  const sending = conversation ? isSending(conversation) : false;
  const length = charLength(el.input.value.trim());
  const tooLong = length > LIMITS.maxMessageChars;

  el.input.disabled = !ready;
  el.sendButton.disabled = !ready || sending || length === 0 || tooLong;
  el.sendButton.setAttribute("aria-busy", String(sending));

  const showCounter = charLength(el.input.value) >= COUNTER_FROM;
  el.counter.hidden = !showCounter;
  el.counter.textContent = tooLong
    ? `${length} / ${LIMITS.maxMessageChars}文字（長すぎます）`
    : `${length} / ${LIMITS.maxMessageChars}文字`;
  el.counter.classList.toggle("composer-counter--over", tooLong);
  el.input.setAttribute("aria-invalid", String(tooLong));
}

/** 送信（送信ボタンまたは Enter のときだけ呼ばれる） */
function submit() {
  const conversation = currentConversation();
  if (!conversation || isSending(conversation)) return;
  const prepared = prepareMessage(el.input.value);
  if (!prepared.ok) {
    if (prepared.reason === "too_long") announce(`${LIMITS.maxMessageChars}文字以内で送ってください`);
    return;
  }
  const message = beginSend(store, conversation, prepared.text);
  if (!message) return;
  el.input.value = "";
  conversation.draft = "";
  autosize();
  void deliver(conversation, message);
}

// ---------- 送受信 ----------

/** 表示中の会話なら描き直す */
function refresh(/** @type {Conversation} */ conversation, forceScroll = false) {
  const character = currentCharacter();
  if (character && conversation === currentConversation()) {
    view.render(conversation, character, { forceScroll });
    updateComposer();
  }
}

/**
 * 1送信 = 1リクエスト。ユーザーバブル → タイピング表示（最低時間あり）→ 相槌。
 * 判定を受け取れなかったとき（通信失敗・タイムアウト・非成功応答・形の違う応答）も
 * エラーは出さず、選択中キャラクターの辞書から無難な相槌を通常の返信として返す。
 * @param {Conversation} conversation
 * @param {UserMessage} message
 */
async function deliver(conversation, message) {
  const character = registry ? findCharacter(registry, conversation.characterId) : undefined;
  const name = character?.display_name ?? "";
  const startedAt = performance.now();
  const minimum = pickTypingDelay(Math.random);

  conversation.typing = true;
  refresh(conversation, true);
  if (conversation === currentConversation()) announce(`${name}が入力中`);

  const received = await requestAizuchi(buildRequest(conversation, message), {
    fetch: (input, init) => fetch(input, init),
  });
  await wait(remainingDelay(startedAt, performance.now(), minimum));

  const reply = received ?? (character ? fallbackReply(conversation, character, Math.random) : null);
  if (!reply) {
    // キャラクター辞書がない（初期ロード失敗）場合だけ。会話は止めずに入力を戻す。
    finishSend(conversation);
    refresh(conversation);
    return;
  }

  const texts = acceptReply(conversation, reply);
  for (const [index, text] of texts.entries()) {
    if (index > 0) {
      conversation.typing = true;
      refresh(conversation);
      await wait(DOUBLE_BUBBLE_GAP_MS);
    }
    conversation.typing = false;
    appendFriendMessage(store, conversation, message.id, text, index === 0 ? reply.judgment : undefined);
    refresh(conversation);
  }
  finishSend(conversation);
  refresh(conversation);
}

// ---------- メニューとページ ----------

function closeMenu(returnFocus = false) {
  el.menuPanel.hidden = true;
  el.menuButton.setAttribute("aria-expanded", "false");
  if (returnFocus) el.menuButton.focus();
}

function openMenu() {
  renderMenu();
  el.menuPanel.hidden = false;
  el.menuButton.setAttribute("aria-expanded", "true");
  // 最初の項目は常にリンク（チャット）
  el.menuList.querySelector("a")?.focus();
}

function renderMenu() {
  const route = parseRoute(location.hash);
  const items = buildMenuItems(registry?.characters.length ?? 0, route);
  el.menuList.replaceChildren(
    ...items.map((item) => {
      if (item.id === "switch") {
        const button = h("button", { type: "button", class: "menu-item" }, item.label);
        button.addEventListener("click", () => {
          closeMenu();
          openSwitchDialog();
        });
        return h("li", {}, button);
      }
      const link = h(
        "a",
        { class: "menu-item", href: item.href, "aria-current": item.current ? "page" : null },
        item.label,
      );
      link.addEventListener("click", () => closeMenu());
      return h("li", {}, link);
    }),
  );
}

function renderHeader() {
  const character = currentCharacter();
  if (!character) return;
  el.partnerAvatar.src = avatarUrl(character);
  el.partnerAvatar.hidden = false;
  el.partnerName.textContent = character.display_name;
  el.chatHeading.textContent = `${character.display_name}とのチャット`;
  el.chatIntro.textContent = `${character.display_name}に話しかけてみてください。相槌だけを返します。`;
  el.typingLabel.textContent = `${character.display_name}が入力中`;
  el.input.placeholder = `${character.display_name}に話す`;
}

/** @param {{ focus?: boolean }} [options] */
function showRoute(options = {}) {
  const route = parseRoute(location.hash);
  const character = currentCharacter();
  // ページごとにシェル幅を変える（CSS の .app[data-page]）
  el.app.dataset.page = route;
  el.chatPage.hidden = route !== "chat";
  el.howPage.hidden = route !== "how";
  document.title = PAGE_TITLE;
  if (route === "how" && registry && character) {
    renderHowPage(el.howPage, registry, character);
    el.howPage.scrollTop = 0;
    if (options.focus) document.getElementById("how-title")?.focus();
  } else if (route === "chat") {
    const conversation = currentConversation();
    if (conversation && character) view.render(conversation, character, { forceScroll: true });
    if (options.focus && !el.input.disabled) el.input.focus();
  }
  if (!el.menuPanel.hidden) renderMenu();
}

/** @param {string} id */
function selectCharacter(id) {
  if (!registry || !findCharacter(registry, id)) return;
  const previous = currentConversation();
  if (previous) previous.draft = el.input.value;
  currentId = id;
  writeSelectedId(safeStorage(), id);
  const conversation = store.get(id);
  el.input.value = conversation.draft;
  autosize();
  renderHeader();
  showRoute();
  updateComposer();
}

function openSwitchDialog() {
  if (!registry) return;
  el.switchList.replaceChildren(
    ...registry.characters.map((character) => {
      const current = character.id === currentId;
      const button = h("button", { type: "button", class: "switch-item", "aria-current": current ? "true" : null }, [
        h("img", { class: "avatar", src: avatarUrl(character), alt: "", width: 40, height: 40 }),
        h("span", { class: "switch-text" }, [
          h("span", { class: "switch-name" }, character.display_name),
          h("span", { class: "switch-profile" }, character.profile),
        ]),
        current ? h("span", { class: "switch-current" }, "選択中") : null,
      ]);
      button.addEventListener("click", () => {
        el.switchDialog.close();
        selectCharacter(character.id);
        announce(`${character.display_name}に切り替えました`);
        if (parseRoute(location.hash) === "chat") el.input.focus();
      });
      return h("li", {}, button);
    }),
  );
  el.switchDialog.showModal();
}

/** @returns {Storage | null} */
function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ---------- イベント ----------

el.input.addEventListener("compositionstart", () => {
  composing = true;
});
el.input.addEventListener("compositionend", () => {
  // 一部ブラウザは compositionend の直後に確定の Enter の keydown を送るため、1ティック遅らせる
  setTimeout(() => {
    composing = false;
  }, 0);
});
el.input.addEventListener("keydown", (event) => {
  if (shouldSubmitOnKey(event, composing)) {
    event.preventDefault();
    submit();
  }
});
el.input.addEventListener("input", () => {
  autosize();
  updateComposer();
});
el.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  submit();
  el.input.focus();
});

el.menuButton.addEventListener("click", () => {
  if (el.menuPanel.hidden) openMenu();
  else closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el.menuPanel.hidden) closeMenu(true);
});
document.addEventListener("click", (event) => {
  const target = event.target;
  if (el.menuPanel.hidden || !(target instanceof Node)) return;
  if (!el.menuPanel.contains(target) && !el.menuButton.contains(target)) closeMenu();
});
el.switchDialog.addEventListener("click", (event) => {
  // 背景（dialog 自身）をクリックしたら閉じる
  if (event.target === el.switchDialog) el.switchDialog.close();
});
query("#switch-close", HTMLButtonElement).addEventListener("click", () => el.switchDialog.close());
window.addEventListener("hashchange", () => showRoute({ focus: true }));

// ---------- 起動 ----------

/** @param {string} path */
async function loadJson(path) {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

async function start() {
  try {
    registry = await loadRegistry(loadJson);
  } catch {
    el.partnerName.textContent = APP_NAME;
    el.loadError.hidden = false;
    query("#reload-button", HTMLButtonElement).addEventListener("click", () => location.reload());
    return;
  }
  selectCharacter(resolveInitialCharacterId(registry, readSelectedId(safeStorage())));
}

updateComposer();
void start();
