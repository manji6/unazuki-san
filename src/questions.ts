/**
 * Jev に送る固定 Questions（最終形: 相槌5種・4問）。
 * サーバー側でのみ組み立て、クライアントからは変更できない。
 * 文言は検証済みの正本と一字一句同じに保つこと。
 */
export const QUESTIONS = {
  aizuchi_type: {
    type: "choice",
    instructions: "最新のユーザー発話に対して、友達として最も自然な相槌の種類はどれか",
    criteria: {
      nod_listen:
        "話がまだ続く途中。または出来事の報告だが、良い・悪い・おいしい等の評価語や感情語が一切ない場合のみ",
      empathize_positive:
        "嬉しい・うまくいった・褒められた等の良い出来事で、喜びを一緒に祝うのが自然。『おいしかった』『よかった』等の弱い評価語でも、良い出来事として扱う。弱いポジティブもここ",
      empathize_negative: "残念・つらい・失敗・疲れた等の悪い出来事で、同情や労いが自然",
      surprise: "予想外の事実や大きな数字・転機があり、驚きが最も自然",
      closing:
        "ユーザーが感謝（ありがとう等）や話し終えた満足・締めの挨拶を述べている。内容への共感ではなく、聞いたことへの受けと締めが自然",
    },
  },
  is_finished: {
    type: "noul",
    instructions:
      "ユーザーは一区切り話し終えたか（まだ文や話が続く途中ではないか）。文末が『さ』『ね』等で終わっていても、内容が完結していれば true とする",
    criteria: { true: "", false: "" },
  },
  needs_empathy: {
    type: "noul",
    instructions: "この発話には単なる頷きではなく、感情への同調が必要か",
    criteria: { true: "", false: "" },
  },
  intensity: {
    type: "score",
    instructions: "この出来事の重大さ・感情の大きさはどのくらいか",
    criteria: [
      "1: 些細な日常の出来事、感情はほぼ動いていない",
      "2: 小さな出来事、軽い感情",
      "3: はっきりした感情が伴う出来事",
      "4: 大きな出来事、強い感情",
      "5: 人生レベルの重大事、最大級の感情",
    ],
  },
} as const;

export const JEV_MODEL = "jev-latest";
