// 会話の表示。追加分だけを差分で描画し、読み上げ（role="log"）が重複しないようにする。
import { avatarUrl } from "./characters.js";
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
 */
export function createChatView(elements) {
  const { list, scroller, typing, typingAvatar } = elements;
  /** @type {Conversation | null} */
  let renderedFor = null;
  /** @type {Set<number>} 描画済みのメッセージID */
  const rendered = new Set();

  function isNearBottom() {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= STICKY_BOTTOM_PX;
  }

  function scrollToBottom() {
    scroller.scrollTop = scroller.scrollHeight;
  }

  /**
   * @param {ChatMessage} message
   * @param {ChatMessage | undefined} previous
   * @param {Character} character
   */
  function renderMessage(message, previous, character) {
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

    return h("li", { class: "message message--user" }, [
      h("p", { class: "bubble bubble--user" }, [h("span", { class: "visually-hidden" }, "あなた: "), message.text]),
    ]);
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
      rendered.clear();
      renderedFor = conversation;
    }

    // メッセージは追加されるだけで見た目が変わらないので、未描画の分だけ足す
    conversation.messages.forEach((message, index) => {
      if (rendered.has(message.id)) return;
      list.append(renderMessage(message, conversation.messages[index - 1], character));
      rendered.add(message.id);
    });

    typingAvatar.src = avatarUrl(character);
    typing.hidden = !conversation.typing;
    if (switched) list.removeAttribute("aria-busy");
    if (stick || switched) scrollToBottom();
  }

  return { render, scrollToBottom };
}
