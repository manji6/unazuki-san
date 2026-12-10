// 会話の表示。追加分だけを差分で描画し、読み上げ（role="log"）が重複しないようにする。
import { avatarUrl } from "./characters.js";
import { h } from "./dom.js";
import { judgmentFlow } from "./judgment.js";

/**
 * @typedef {import("./chat-store.js").Conversation} Conversation
 * @typedef {import("./chat-store.js").ChatMessage} ChatMessage
 * @typedef {import("./characters.js").Character} Character
 * @typedef {import("./dom.js").Child} Child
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
  /** 情報アイコン（SVG） */
  function infoIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9");
    circle.setAttribute("fill", "none");
    circle.setAttribute("stroke", "currentColor");
    circle.setAttribute("stroke-width", "1.8");
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", "12");
    dot.setAttribute("cy", "8");
    dot.setAttribute("r", "1.4");
    dot.setAttribute("fill", "currentColor");
    const bar = document.createElementNS("http://www.w3.org/2000/svg", "path");
    bar.setAttribute("d", "M12 11v5");
    bar.setAttribute("stroke", "currentColor");
    bar.setAttribute("stroke-width", "1.8");
    bar.setAttribute("stroke-linecap", "round");
    svg.append(circle, dot, bar);
    return svg;
  }

  /**
   * 判定カードの開閉。開いているカードは1つだけにする。
   * @param {HTMLElement} card
   * @param {HTMLElement} button
   */
  function toggleJudgment(card, button) {
    const willOpen = card.hidden;
    for (const other of list.querySelectorAll(".judgment-card")) {
      if (other instanceof HTMLElement) other.hidden = true;
    }
    for (const other of list.querySelectorAll(".judgment-button")) {
      if (other instanceof HTMLElement) other.setAttribute("aria-expanded", "false");
    }
    card.hidden = !willOpen;
    button.setAttribute("aria-expanded", String(willOpen));
  }

  /**
   * 質問ブロック群 → 矢印 → 門番ステップ列 → 矢印 → 最終ブロック
   * @param {import("./judgment.js").JudgmentFlow} flow
   */
  function renderJudgmentFlow(flow) {
    /** @type {Child[]} */
    const children = [];
    if (flow.questions.length > 0) {
      children.push(
        h(
          "div",
          { class: "flow-group" },
          flow.questions.map((q) =>
            h("div", { class: "flow-question" }, [
              h("span", { class: "flow-tag" }, q.tag),
              h("p", { class: "flow-title" }, q.title),
              h("p", { class: "flow-body" }, q.body),
            ]),
          ),
        ),
        h("div", { class: "flow-arrow", "aria-hidden": "true" }, "↓"),
      );
    }
    children.push(
      h(
        "ol",
        { class: "flow-steps" },
        flow.steps.map((step) => h("li", { class: "flow-step" }, step)),
      ),
      h("div", { class: "flow-arrow", "aria-hidden": "true" }, "↓"),
      h("p", { class: "flow-final" }, flow.final),
    );
    return h("div", { class: "flow" }, children);
  }

  /**
   * @param {ChatMessage} message
   * @param {ChatMessage | undefined} previous
   * @param {Character} character
   */
  function renderMessage(message, previous, character) {
    if (message.role === "friend") {
      const startsGroup = !(previous && previous.role === "friend" && previous.replyTo === message.replyTo);
      /** @type {Child[]} */
      const bodyChildren = [];
      if (startsGroup) {
        if (message.judgment) {
          const card = h(
            "div",
            { class: "judgment-card", hidden: true },
            renderJudgmentFlow(judgmentFlow(message.judgment)),
          );
          const button = h(
            "button",
            { type: "button", class: "judgment-button", "aria-expanded": "false", "aria-label": "この返信の判定を見る" },
            [infoIcon()],
          );
          button.addEventListener("click", () => toggleJudgment(card, button));
          bodyChildren.push(
            h("div", { class: "message-name-row" }, [
              h("p", { class: "message-name", "aria-hidden": "true" }, character.display_name),
              button,
            ]),
          );
          bodyChildren.push(
            h("p", { class: "bubble bubble--friend" }, [
              h("span", { class: "visually-hidden" }, `${character.display_name}: `),
              message.text,
            ]),
          );
          bodyChildren.push(card);
        } else {
          bodyChildren.push(h("p", { class: "message-name", "aria-hidden": "true" }, character.display_name));
          bodyChildren.push(
            h("p", { class: "bubble bubble--friend" }, [
              h("span", { class: "visually-hidden" }, `${character.display_name}: `),
              message.text,
            ]),
          );
        }
      } else {
        bodyChildren.push(
          h("p", { class: "bubble bubble--friend" }, [
            h("span", { class: "visually-hidden" }, `${character.display_name}: `),
            message.text,
          ]),
        );
      }
      return h("li", { class: `message message--friend${startsGroup ? " message--group-start" : ""}` }, [
        startsGroup
          ? h("img", { class: "avatar avatar--message", src: avatarUrl(character), alt: "", width: 36, height: 36 })
          : h("span", { class: "avatar-spacer", "aria-hidden": "true" }),
        h("div", { class: "message-body" }, bodyChildren),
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
