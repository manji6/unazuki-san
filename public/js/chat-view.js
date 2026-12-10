// 会話の表示。追加分だけを差分で描画し、読み上げ（role="log"）が重複しないようにする。
import { avatarUrl } from "./characters.js";
import { canRetry } from "./chat-store.js";
import { h } from "./dom.js";

/**
 * @typedef {import("./chat-store.js").Conversation} Conversation
 * @typedef {import("./chat-store.js").ChatMessage} ChatMessage
 * @typedef {import("./characters.js").Character} Character
 */

/** この距離以内なら「最下部を見ている」とみなして自動で追従する */
const STICKY_BOTTOM_PX = 80;

/**
 * @param {{ list: HTMLElement, scroller: HTMLElement, typing: HTMLElement, typingAvatar: HTMLImageElement }} elements
 * @param {{ onRetry: (messageId: number) => void }} handlers
 */
export function createChatView(elements, handlers) {
  const { list, scroller, typing, typingAvatar } = elements;
  /** @type {Conversation | null} */
  let renderedFor = null;
  /** @type {Map<number, { element: HTMLElement, key: string }>} */
  const nodes = new Map();

  function isNearBottom() {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= STICKY_BOTTOM_PX;
  }

  function scrollToBottom() {
    scroller.scrollTop = scroller.scrollHeight;
  }

  /**
   * @param {Conversation} conversation
   * @param {ChatMessage} message
   * @param {ChatMessage | undefined} previous
   * @param {Character} character
   */
  function renderMessage(conversation, message, previous, character) {
    if (message.role === "friend") {
      const startsGroup = !(previous && previous.role === "friend" && previous.replyTo === message.replyTo);
      return h("li", { class: `message message--friend${startsGroup ? " message--group-start" : ""}` }, [
        startsGroup
          ? h("img", { class: "avatar avatar--message", src: avatarUrl(character), alt: "", width: 36, height: 36 })
          : h("span", { class: "avatar-spacer", "aria-hidden": "true" }),
        h("div", { class: "message-body" }, [
          startsGroup ? h("p", { class: "message-name", "aria-hidden": "true" }, character.display_name) : null,
          h("p", { class: "bubble bubble--friend" }, [
            h("span", { class: "visually-hidden" }, `${character.display_name}: `),
            message.text,
          ]),
        ]),
      ]);
    }

    const failed = message.status === "failed";
    const retryable = canRetry(conversation, message);
    const item = h("li", { class: `message message--user${failed ? " message--failed" : ""}` }, [
      h("p", { class: "bubble bubble--user" }, [h("span", { class: "visually-hidden" }, "あなた: "), message.text]),
    ]);
    if (failed) {
      const retry = retryable
        ? h("button", { type: "button", class: "retry-button" }, "再送する")
        : null;
      retry?.addEventListener("click", () => handlers.onRetry(message.id));
      item.append(
        h("div", { class: "send-error" }, [
          h("span", { class: "send-error-icon", "aria-hidden": "true" }, "!"),
          h("span", { class: "send-error-text" }, retryable ? (message.error ?? "") : "送信できませんでした"),
          retry,
        ]),
      );
    }
    return item;
  }

  /**
   * 見た目が変わるときだけ作り直すためのキー（送信中と送信済みは同じ見た目）
   * @param {ChatMessage} message @param {Conversation} conversation
   */
  function keyOf(message, conversation) {
    if (message.role === "friend") return "friend";
    if (message.status !== "failed") return "ok";
    return canRetry(conversation, message) ? "failed-retry" : "failed";
  }

  /**
   * 会話を描画する。会話が切り替わったときは作り直す。
   * @param {Conversation} conversation
   * @param {Character} character
   * @param {{ forceScroll?: boolean }} [options]
   */
  function render(conversation, character, options = {}) {
    const stick = options.forceScroll || isNearBottom();
    const switched = renderedFor !== conversation;
    if (switched) {
      list.setAttribute("aria-busy", "true");
      list.replaceChildren();
      nodes.clear();
      renderedFor = conversation;
    }

    conversation.messages.forEach((message, index) => {
      const key = keyOf(message, conversation);
      const existing = nodes.get(message.id);
      if (existing && existing.key === key) return;
      const element = renderMessage(conversation, message, conversation.messages[index - 1], character);
      if (existing) existing.element.replaceWith(element);
      else list.append(element);
      nodes.set(message.id, { element, key });
    });

    typingAvatar.src = avatarUrl(character);
    typing.hidden = !conversation.typing;
    if (switched) list.removeAttribute("aria-busy");
    if (stick || switched) scrollToBottom();
  }

  return { render, scrollToBottom };
}
