# ねぇねぇ聞いてよ！

LINE風のチャット画面で友達に話しかけると、適度な相槌だけが返ってくるアプリです。初期キャラクターは聞き役の「宇奈月さん」です。

- 判断には Jev（TypeSafe System One、`jev-latest`）を使い、文章生成は行いません。
- 1回の送信で Jev に4つの質問（相槌の種類・話し終えたか・同調が要るか・強さ）をまとめて聞き、返ってきた数値をアプリ側のルール（門番）で確かめてから、キャラクターごとの相槌辞書から1文を選びます。
- 画面はチャットと「仕組み」の2ページです。仕組みページでは、流れ・実例・門番・辞書・検証の数字を図で説明しています。
- 判定がどうしても得られなかったとき（Jev の失敗・タイムアウト・不正な応答、通信失敗など）も、エラー表示や再送ボタンは出しません。タイピング表示のあと、選択中キャラクターの「うなずき・弱」から直近2回と被らない文を、いつもの返信として返します。
- 会話履歴はブラウザのメモリ内だけに持ち、リロードで消えます。保存するのは選択中キャラクターのIDだけです。
- スマホでは全幅、PC ではチャットを読みやすい幅に、仕組みページを図が一望できる幅に広げて表示します。

LINE の公式ロゴや素材は使っていません。色・文字サイズ・余白は LINE Design System の公開値に合わせ、規定のないバブルの色は公開値から流用しています（受信 = Gray 100、送信 = LINE Green）。

## 構成

Cloudflare Workers（静的アセット + API 用 Worker）、TypeScript、フレームワークなし。

```
public/                 静的アセット（ビルドなしでそのまま配信）
  index.html
  css/app.css
  js/                   素の ES モジュール（JSDoc で型検査）
    app.js              画面の組み立て
    chat-store.js       キャラクターごとの会話状態と送信本文の組み立て
    api.js              /api/aizuchi の呼び出し
    characters.js       キャラクター一覧の読み込みと選択
    chat-view.js        会話の描画
    how-view.js         仕組みページの描画
    mechanism-*.js      仕組みページの実測値と図の計算
  characters/
    index.json          登録一覧（default_character_id と ID の配列）
    <id>.json           キャラクター情報（名前・人物説明・口調・相槌辞書）
    <id>-avatar.webp    アバター
  _headers              静的アセットのセキュリティヘッダー
src/                    Worker（POST /api/aizuchi）
  handler.ts            入力検証・レート制限・判定失敗時の無難な相槌
  jev.ts                Jev への State 組み立てと呼び出し・応答検証
  questions.ts          固定の Questions（4問）
  decide.ts             門番ルール・強さバンド・辞書からの文選択
  characters.ts         キャラクター情報の読み込みと検証
test/                   Vitest（サーバー側・クライアント側）
```

API は `POST /api/aizuchi` だけです。ブラウザから受け取るのは `character_id`、`latest_user_message`、直近の会話（最大10件）、続けて送った数、前回の相槌の種類、直近の相槌文（最大2件）だけで、State と Questions はサーバー側で組み立てます。

## ローカル開発

Node.js 22.12 以上が必要です。

```sh
npm ci
```

Jev の API キーは、プロジェクト直下の `.dev.vars` に置きます（このファイルは `.gitignore` 済みで、コミットしません）。

```sh
TYPESAFE_API_KEY=<your-api-key>
```

```sh
npm run dev
```

表示された URL をブラウザで開きます。キーがない場合も画面は表示され、送信すると Jev を呼ばずに、いつも「うなずき・弱」の相槌が返ります。

## テストと確認

| コマンド | 内容 |
|---|---|
| `npm test` | Vitest（Jev とアセットはモック。実 API は呼びません） |
| `npm run typecheck` | Worker・テストの型検査と、`public/js` の JSDoc 型検査 |
| `npm run types:check` | `worker-configuration.d.ts` が設定と一致しているか |
| `npm run check` | 上の3つをまとめて実行 |
| `npm run dry-run` | デプロイせずにバンドルを `.wrangler/dry-run` に出力 |

`wrangler.jsonc` を変えたときは `npm run types` で `worker-configuration.d.ts` を作り直します（手で編集しないでください）。

## キャラクターを追加する

コードの変更は要りません。

1. `public/characters/<id>.json` を追加します。`<id>` は英小文字で始まる英小文字・数字・`-`・`_`（32文字以内）で、ファイル内の `id` と同じにします。
   - 項目: `id` / `display_name` / `avatar` / `profile` / `partner_description`（Jev の State に入る人物説明）/ `tone` / `dictionary`
   - `dictionary` は5種（`nod_listen` / `empathize_positive` / `empathize_negative` / `surprise` / `closing`）× 強さ（`弱` / `中` / `強`）の15セル。各セル6文が基本形です（最低3文。全体で重複なし）。
2. アバター画像を `public/characters/` に置き、`avatar` にファイル名を書きます。
3. `public/characters/index.json` の `characters` に ID を足します。

2人以上になると、上部メニューに「相手を変える」が出ます。会話履歴・前回の相槌の種類・直近の相槌は相手ごとに分かれます。

検証済みの数値は宇奈月さんの人物説明で測ったものです。`partner_description` が変わると Jev の判定が少し動くことがあるため、追加したら実際の発話サンプル（20件程度）で、相槌の種類と強さが大きく崩れていないか確かめてください。

## リリース前チェック

1. `npm run check` と `npm run dry-run` が通ること。
2. Worker secret `TYPESAFE_API_KEY` を登録していること（下記）。
3. `wrangler.jsonc` のレート制限 `namespace_id` がアカウント内で重複していないこと（下記）。
4. ローカル（`npm run dev`）で、送信・タイピング表示・判定失敗時の無難な相槌・仕組みページを、スマホ幅と PC 幅の両方で確認すること。

### secret の登録

API キーは Worker secret としてだけ登録します。リポジトリや `wrangler.jsonc` には書きません。

```sh
npx wrangler secret put TYPESAFE_API_KEY
```

`wrangler.jsonc` の `secrets.required` は名前の宣言だけで、値は含みません。

### レート制限の namespace_id

`wrangler.jsonc` の `ratelimits` で、接続元 IP ごとに 60 秒あたり 30 回までに制限しています（上流の Jev を呼ぶ前に判定し、超えたら 429。画面側では会話を止めず、無難な相槌を返します）。Cloudflare のレート制限は近似・結果整合のため、厳密な回数制限ではありません。`period` に指定できるのは 10 か 60 秒です。

`namespace_id`（現在 `"1001"`）は、同じ Cloudflare アカウント内で同じ値を使うと制限のカウントが共有されます。リリース前に、アカウント内の他の Worker が同じ `namespace_id` を使っていないことを確認し、使われていれば別の正の整数に変えてください。

## カスタムドメインを後から付ける

設定には独自ドメインを入れていません（誤ってデプロイしたときに DNS レコードや証明書が作られないようにするため）。付けるときは、ドメインが同じ Cloudflare アカウントのゾーンにあることを確認してから、`wrangler.jsonc` に次を足してデプロイします。

```jsonc
"routes": [
  { "pattern": "chat.example.com", "custom_domain": true }
]
```

`chat.example.com` は実際のホスト名に置き換えてください。`npm run dry-run` で設定エラーがないことを確かめてから `npm run deploy` します。
