// 仕組みページの描画。図はすべて HTML/CSS の図形とテキストで描く。
import { TYPE_LABELS } from "./config.js";
import { h } from "./dom.js";
import { EXAMPLE, THRESHOLDS, VALIDATION } from "./mechanism-data.js";
import {
  buildMatrix,
  intensityLevel,
  percent,
  totalTexts,
  uniformCellCount,
  walkGates,
} from "./mechanism-model.js";

/**
 * @typedef {import("./characters.js").Character} Character
 * @typedef {import("./characters.js").Registry} Registry
 */

/** @param {keyof typeof TYPE_LABELS | string} type */
function typeLabel(type) {
  return TYPE_LABELS[/** @type {keyof typeof TYPE_LABELS} */ (type)] ?? type;
}

/**
 * @param {string} id
 * @param {string} number
 * @param {string} title
 * @param {(Node | string | null)[]} children
 */
function section(id, number, title, children) {
  return h("section", { class: "how-section", "aria-labelledby": id }, [
    h("h2", { id, class: "how-heading" }, [h("span", { class: "how-number", "aria-hidden": "true" }, number), title]),
    ...children,
  ]);
}

/**
 * 1本の確率バー（値は文字でも併記する）
 * @param {string} label
 * @param {number} value 0〜1
 * @param {{ highlight?: boolean, note?: string }} [options]
 */
function bar(label, value, options = {}) {
  const fill = h("span", { class: "bar-fill" });
  fill.style.setProperty("--value", `${Math.round(value * 100)}%`);
  return h("li", { class: `bar-row${options.highlight ? " bar-row--highlight" : ""}` }, [
    h("span", { class: "bar-label" }, label),
    h("span", { class: "bar-track", "aria-hidden": "true" }, fill),
    h("span", { class: "bar-value" }, percent(value)),
    options.note ? h("span", { class: "bar-note" }, options.note) : null,
  ]);
}

/** @param {string} name */
function flowSection(name) {
  const steps = [
    ["あなたが送信", "送信ボタンか Enter を押したときだけ動きます"],
    ["会話を State（JSON）にまとめる", "直近の会話と、いまの発話をひとまとめに"],
    ["Jev に9つの質問を1回で聞く", "返ってくるのは確率や段階などの数値だけ"],
    ["門番チェック", "迷いがあれば、軽いうなずきに倒します"],
    ["相槌辞書から1文選ぶ", `${name}の辞書から、直近2回と被らない文を`],
    [`${name}が返す`, "強いおどろきのときは、2つ続けて返すことも"],
  ];
  return section("how-flow", "1", "全体の流れ", [
    h(
      "ol",
      { class: "flow" },
      steps.map(([title, description], i) =>
        h("li", { class: `flow-step${i === 2 ? " flow-step--jev" : ""}` }, [
          h("span", { class: "flow-index", "aria-hidden": "true" }, String(i + 1)),
          h("div", { class: "flow-text" }, [
            h("p", { class: "flow-title" }, title ?? ""),
            h("p", { class: "flow-description" }, description ?? ""),
          ]),
        ]),
      ),
    ),
    h("p", { class: "callout" }, [
      h("strong", {}, "Jev は文章を作りません。"),
      "判断の数値だけを返し、言葉は辞書から選ばれます。",
    ]),
    h(
      "p",
      { class: "how-note" },
      "チャットの返信の横にある情報アイコンを押すと、その返信について「質問ごとの結果 → 門番の分岐 → 最終結果」の流れが見られます。",
    ),
  ]);
}

function questionsSection() {
  const ex = EXAMPLE;
  const level = intensityLevel(ex.intensityProbabilities);
  const walk = walkGates(ex);

  const stateExcerpt = [
    '{ "conversation": {',
    '    "partner": "（相手の人物説明）",',
    '    "recent_turns": [ … ],',
    `    "latest_user_message": "${ex.utterance}",`,
    '    "consecutive_user_messages": 1, …',
    "} }",
  ].join("\n");
  const questionsExcerpt = [
    "{",
    '  "aizuchi_type":  { "type": "choice", … },',
    '  "is_finished":   { "type": "noul", … },',
    '  "needs_empathy": { "type": "noul", … },',
    '  "intensity":     { "type": "score", … },',
    '  "stance_shown":  { "type": "noul", … },',
    '  "expressed_intensity": { "type": "score", … },',
    '  "self_deprecation": { "type": "noul", … },',
    '  "hostility_to_partner": { "type": "noul", … },',
    '  "topic_wrap": { "type": "noul", … }',
    "}",
  ].join("\n");

  const typeOrder = /** @type {(keyof typeof ex.typeProbabilities)[]} */ (Object.keys(ex.typeProbabilities));

  return section("how-questions", "2", "9つの質問（実例）", [
    h(
      "p",
      { class: "how-text" },
      "Jev には9つの質問を1回で聞きます。まず、種類と強さを決める4つの質問について、サンプルの発話1件に当てた実際の結果です。",
    ),
    h("div", { class: "example-utterance" }, [
      h("span", { class: "example-label" }, "発話"),
      h("p", { class: "bubble bubble--user bubble--static" }, ex.utterance),
    ]),
    h("div", { class: "question-grid" }, [
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Choice・種類を選ぶ"),
        h("h3", { class: "question-title" }, "どの種類の相槌が合う？"),
        h(
          "ul",
          { class: "bars" },
          typeOrder.map((type) =>
            bar(typeLabel(type), ex.typeProbabilities[type], {
              highlight: type === ex.selectedType,
              note: type === ex.selectedType ? "選ばれた" : undefined,
            }),
          ),
        ),
        h("p", { class: "question-result" }, `自信の強さ ${percent(ex.confidence)}`),
        h(
          "p",
          { class: "how-note" },
          "候補ごとの%は「その候補の支持率」です。自信の強さは「判定全体への確信の度合い」で、別の数字です。門番の一部は、この自信の強さで判定します。",
        ),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Noul・はい／いいえ"),
        h("h3", { class: "question-title" }, "話し終えた？"),
        h("ul", { class: "bars" }, [bar("はい", ex.isFinished, { highlight: true })]),
        h("p", { class: "question-result" }, ex.isFinished >= THRESHOLDS.finished ? "→ 話し終えた" : "→ まだ途中"),
        h(
          "p",
          { class: "how-note" },
          "見ているのは「話全体が終わったか」ではなく「この発話自体が意味として完結しているか」。「聞いてほしいことがあって」のような前置き・予告だけの発話は、中身がまだ述べられていないので「まだ途中」です。逆に「〜けど」「〜から」「〜ので」で終わっていても、中身が既に述べられていれば「言い終わり」として一区切りになりえます。「〜て」「〜し」は文脈しだいです。「まず〜、次に〜」のような列挙・手順の途中も、まだ続きがあるので「まだ途中」です。",
        ),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Noul・はい／いいえ"),
        h("h3", { class: "question-title" }, "気持ちへの同調が要る？"),
        h("ul", { class: "bars" }, [bar("はい", ex.needsEmpathy, { highlight: true })]),
        h("p", { class: "question-result" }, ex.needsEmpathy >= THRESHOLDS.needsEmpathy ? "→ 要る" : "→ 要らない"),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Score・段階"),
        h("h3", { class: "question-title" }, "どのくらい大きな出来事？"),
        h(
          "ul",
          { class: "bars" },
          ex.intensityProbabilities.map((p, i) =>
            bar(`段階${i + 1}`, p, {
              highlight: i + 1 === level,
              note: i + 1 === level ? "いちばん高い" : undefined,
            }),
          ),
        ),
        h("p", { class: "question-result" }, `→ 段階${level}＝強さ「${walk.band}」`),
      ]),
    ]),
    h("h3", { class: "how-subheading" }, "そのほかの質問"),
    h(
      "p",
      { class: "how-text" },
      "そのほかの質問は、強さを抑えるガードや話題の区切りなど、細部の判断に使います。こちらは実測の数値例を載せず、何を聞くかと使い道だけを説明します。",
    ),
    h("div", { class: "question-grid" }, [
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Noul・はい／いいえ"),
        h("h3", { class: "question-title" }, "本人が評価や感情を出した？"),
        h(
          "p",
          { class: "how-note" },
          "「うれしい」「最悪だった」のように、本人が自分の評価や気持ちを言葉にしているかを聞きます。出来事を淡々と報告しているだけなら「ほぼ出ていない」になり、下の門番チェックのフラット報告ガードで使います。",
        ),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Score・段階"),
        h("h3", { class: "question-title" }, "本人の表明はどのくらい強い？"),
        h(
          "p",
          { class: "how-note" },
          "出来事の大きさではなく、本人の言葉に表れた気持ちの強さを段階で聞きます。いちばん弱い段階のときは、気持ちがほとんど表れていないと見て、フラット報告ガードで使います。",
        ),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Noul・はい／いいえ"),
        h("h3", { class: "question-title" }, "自分を低く評価している？"),
        h(
          "p",
          { class: "how-note" },
          "「私がダメで」のように、自分を下げる言い方かどうかを聞きます。当てはまるときは、強い相槌が逆効果になりやすいので、自己卑下ガードで使います。",
        ),
      ]),
      h("article", { class: "question-card" }, [
        h("p", { class: "question-kind" }, "Noul・はい／いいえ"),
        h("h3", { class: "question-title" }, "話題の区切りとして『なるほど』が合う？"),
        h(
          "p",
          { class: "how-note" },
          "新しい情報や経緯がひと通り出そろい、聞き手の理解が更新される場面かどうかを聞きます。当てはまるときは、ふつうのうなずきの代わりに『なるほど』型の相槌に差し替えます。",
        ),
      ]),
    ]),
    h("details", { class: "excerpt" }, [
      h("summary", {}, "送っている State と Questions（抜粋）"),
      h("p", { class: "excerpt-label" }, "State"),
      h("pre", { class: "code" }, stateExcerpt),
      h("p", { class: "excerpt-label" }, "Questions"),
      h("pre", { class: "code" }, questionsExcerpt),
    ]),
  ]);
}

function gatesSection() {
  const walk = walkGates(EXAMPLE);
  /** @param {"finished" | "confidence" | "empathy"} id */
  const stepOf = (id) => walk.steps.find((s) => s.id === id);
  const fallback = "軽いうなずき（うなずき・弱）";

  /**
   * @param {"finished" | "confidence" | "empathy"} id
   * @param {string} question
   * @param {string} rule
   * @param {string} exampleText
   * @param {string} [extra]
   */
  const gate = (id, question, rule, exampleText, extra) => {
    const step = stepOf(id);
    return h("li", { class: "gate" }, [
      h("div", { class: "gate-node" }, [
        h("p", { class: "gate-question" }, question),
        h("p", { class: "gate-rule" }, rule),
        extra ? h("p", { class: "gate-extra" }, extra) : null,
        step
          ? h(
              "p",
              { class: "gate-example" },
              `実例: ${step.skipped ? "素通り" : `${exampleText} → ${step.passed ? "はい" : "いいえ"}`}`,
            )
          : null,
      ]),
      h("div", { class: "gate-no" }, [
        h("span", { class: "branch-label branch-label--no" }, "いいえ"),
        h("span", { class: "gate-fallback" }, fallback),
      ]),
      h("p", { class: "gate-yes" }, [h("span", { class: "branch-label branch-label--yes" }, "はい"), "次へ"]),
    ]);
  };

  return section("how-gates", "3", "門番チェック", [
    h("p", { class: "how-text" }, "Jev の数値をそのまま使わず、迷いがあるときは控えめな相槌に倒します。"),
    h("ol", { class: "gates" }, [
      gate(
        "finished",
        "話し終えた？",
        `「話し終えた」が${percent(THRESHOLDS.finished)}以上`,
        percent(EXAMPLE.isFinished),
        "この発話自体が意味として完結していれば「はい」。前置き・予告だけの発話や、列挙・手順の途中は「いいえ」。話の途中でも共感の気持ちがはっきりしていれば、弱めの共感で返す",
      ),
      gate(
        "confidence",
        "種類の判断に自信がある？",
        `自信の強さが${percent(THRESHOLDS.lowConfidence)}以上`,
        percent(EXAMPLE.confidence),
      ),
      gate(
        "empathy",
        "共感を選んだとき: 同調が要る？",
        `同調が${percent(THRESHOLDS.needsEmpathy)}以上、または自信が${percent(THRESHOLDS.highConfidence)}以上`,
        `同調 ${percent(EXAMPLE.needsEmpathy)}`,
        "おどろき・しめくくりは素通り",
      ),
    ]),
    h("p", { class: "how-text" }, "種類と強さが決まったあと、強さを抑える後段のガードが2つあります。"),
    h("ol", { class: "gates" }, [
      h("li", { class: "gate" }, [
        h("div", { class: "gate-node" }, [
          h("p", { class: "gate-question" }, "フラット報告ガード"),
          h(
            "p",
            { class: "gate-rule" },
            "本人が評価・感情をほとんど言葉にしておらず（立場・感情の表明がほぼ無い）、表明の強さも一番弱いとき",
          ),
          h("p", { class: "gate-extra" }, "出来事が大きくても、相槌の強さを「弱」に抑える。おどろき（surprise）のときは対象外"),
        ]),
      ]),
      h("li", { class: "gate" }, [
        h("div", { class: "gate-node" }, [
          h("p", { class: "gate-question" }, "自己卑下ガード"),
          h("p", { class: "gate-rule" }, "自分を低く評価する発話（「私がダメで」など）のとき"),
          h("p", { class: "gate-extra" }, "強さを「強」にせず、「中」までに抑える"),
        ]),
      ]),
    ]),
    h(
      "p",
      { class: "how-text" },
      "強さの調整は、会話の流れにも合わせます。共感の相槌への反応が薄かったり、流されたりしたときは、次の共感を1段弱めます。続くようなら、共感を1回休んで軽いうなずきに退きます。話題が変わったら調整は持ち越さず、「ありがとう、すっきりした」のような締めの言葉は、共感が受け止められたものとして扱います。",
    ),
    h(
      "p",
      { class: "how-note" },
      "なお、相手に向けた強い当たり口調が検知されたときは、相槌ではなく怒り応答を返すことがあります。",
    ),
    h("div", { class: "gate-result" }, [
      h("p", { class: "gate-result-title" }, "選んだ種類 × 強さで返す"),
      h("p", { class: "gate-rule" }, "強さは段階1〜2が「弱」、3が「中」、4〜5が「強」"),
      h("p", { class: "gate-extra" }, "「強」のおどろきは、おどろき → 共感の2連で返すことも"),
      h("p", { class: "gate-example" }, `実例: ${typeLabel(walk.type)} ×「${walk.band}」`),
    ]),
  ]);
}

/** @param {Character} character */
function matrixSection(character) {
  const rows = buildMatrix(character.dictionary);
  const perCell = uniformCellCount(rows);
  const total = totalTexts(rows);
  const walk = walkGates(EXAMPLE);
  const caption = perCell
    ? `${character.display_name}の辞書（各マス${perCell}文・全${total}文。表は各マスの1文目）`
    : `${character.display_name}の辞書（全${total}文。表は各マスの1文目）`;

  return section("how-matrix", "4", "相槌辞書", [
    h("p", { class: "how-text" }, "文章はこの表から選ばれるだけです。新しく作られることはありません。"),
    h("div", { class: "matrix-wrap", role: "region", "aria-labelledby": "matrix-caption", tabindex: 0 }, [
      h("table", { class: "matrix" }, [
        h("caption", { id: "matrix-caption" }, caption),
        h("thead", {}, [
          h("tr", {}, [
            h("th", { scope: "col" }, [h("span", { class: "visually-hidden" }, "種類")]),
            ...["弱", "中", "強"].map((band) => h("th", { scope: "col" }, band)),
          ]),
        ]),
        h(
          "tbody",
          {},
          rows.map((row) =>
            h("tr", {}, [
              h("th", { scope: "row" }, row.label),
              ...row.cells.map((cell) => {
                const isExample = row.type === walk.type && cell.band === walk.band;
                return h("td", { class: isExample ? "matrix-cell--example" : null }, [
                  cell.text,
                  isExample ? h("span", { class: "matrix-mark" }, "実例") : null,
                ]);
              }),
            ]),
          ),
        ),
      ]),
    ]),
  ]);
}

/** @param {string} measuredName */
function validationSection(measuredName) {
  return section("how-validation", "5", "検証の数字", [
    h("p", { class: "how-text" }, `サンプル${VALIDATION.samples}件での一致率`),
    h(
      "ul",
      { class: "stats" },
      VALIDATION.results.map((item) =>
        h("li", { class: "stat" }, [
          h("span", { class: "stat-value" }, item.value),
          h("span", { class: "stat-label" }, item.label),
        ]),
      ),
    ),
    h("p", { class: "miss" }, [h("span", { class: "miss-label" }, "外した例"), VALIDATION.missExample]),
    h(
      "p",
      { class: "how-note" },
      `実例と数字は、${measuredName}の人物説明で測ったものです。相手が変わると判定が少し動くことがあります。`,
    ),
  ]);
}

/**
 * 仕組みページ全体を描画する。キャラクターを切り替えたら呼び直す。
 * @param {HTMLElement} container
 * @param {Registry} registry
 * @param {Character} character
 */
export function renderHowPage(container, registry, character) {
  const measured = registry.characters.find((c) => c.id === EXAMPLE.measuredWithCharacterId);
  const measuredName = measured?.display_name ?? "初期の相手";
  container.replaceChildren(
    h("div", { class: "how-inner" }, [
      h("h1", { id: "how-title", class: "how-title", tabindex: -1 }, "仕組み"),
      h(
        "p",
        { class: "how-lead" },
        `相槌に要るのは長い文章ではなく「どんな相槌が合うか」の判断です。判断だけを Jev に任せ、言葉は${character.display_name}の辞書から選びます。だから話をさえぎったり、意見を言ったりしません。`,
      ),
      flowSection(character.display_name),
      questionsSection(),
      gatesSection(),
      matrixSection(character),
      validationSection(measuredName),
    ]),
  );
}
