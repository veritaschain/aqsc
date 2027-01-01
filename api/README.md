# AQSC API・MCP

AQSC（AIMQL Security Check）を、プログラムとAIから使うための窓口です。Cloudflare Workers で動きます。

- 公開先　`https://aqsc.ai-mql.com`（公開準備中。公開後にこの行を更新します）
- MCP　`https://aqsc.ai-mql.com/mcp`（Streamable HTTP、サインイン不要）
- API　`https://aqsc.ai-mql.com/api/v1`（JSON）。仕様は `/openapi.json`

すべて読み取りです。登録や変更は行いません。結果は機械で確かめた範囲の報告で、AI MQL合同会社による審査・認証・保証ではありません。

## できること

| MCP の道具 | API | 内容 |
|---|---|---|
| `aqsc_get_criteria` | `GET /api/v1/criteria?category=AQSC-I` | 基準 第1.0版。AQSC-I は8項目、AQSC-II は7項目 |
| `aqsc_precheck_form` | `GET` `POST /api/v1/precheck` | 問い合わせフォームの登録前チェック。登録簿と同じ機械検証5件（M-01〜M-05）を実行し、登録できる状態かを返す |
| `aqsc_validate_declaration` | `POST /api/v1/declarations/validate` | 宣言ファイルを、サイトに置く前に確かめる（書式と日付） |
| `aqsc_get_declaration_kit` | `GET /api/v1/declaration-kit` | 自己適合宣言の手順、規程の数値、宣言ファイルの見本、登録の受付状況 |
| `aqsc_lookup_registrations` | `GET /api/v1/registrations`、`/api/v1/registrations/{番号}` | 自己適合宣言の登録簿の照会（登録番号、ホスト名） |

第三者審査の認証番号は対象外です。照会は <https://ai-mql.com/verify> で行えます。

## Claude につなぐ

Claude のコネクタの設定で「カスタムコネクタを追加」を選び、MCP のURLを入力します。サインインは要りません。
つないだあとは、たとえば次のように頼めます。

- 「https://example.co.jp/contact が自己適合宣言を登録できる状態か調べて」
- 「AQSC-I の8項目を、うちの問い合わせフォームに当てはめて確認したい」
- 「この宣言ファイルに不備がないか見て」

## API の例

```sh
curl 'https://aqsc.ai-mql.com/api/v1/precheck?form_url=https://example.co.jp/contact'

curl -X POST https://aqsc.ai-mql.com/api/v1/declarations/validate \
  -H 'content-type: application/json' \
  -d '{"declaration": {"aqsc_declaration": "0.2"}}'
```

不備は `{"error": {"code": "...", "message": "..."}}` の形で返します。

## 登録前チェックが読むもの

公開ページを数回読むだけです。フォームの送信、ログイン、ポートスキャンはしません。

- 読むのは、宣言ファイル（`/.well-known/aqsc-declaration.json`）、フォームのページ、利用目的のページ。1回の確認で最大14回まで
- `https://` の公開ホストだけ。IPアドレス、ポート番号つきのURL、公開されていないアドレスに解決されるホストは確認しません
- 転送は自動では追わず、1段ずつ同じ検査をします
- 呼び出し元ごとに毎分30回、対象ホストごとに毎分12回まで。超えると `429` を返します
- 送る `User-Agent` は `AQSC-Check/1.0 (+https://github.com/veritaschain/aqsc)`

## 登録簿と同じ検証

検証の本体は、登録簿が使う [`tools/lib/core.mjs`](../tools/lib/core.mjs) をそのまま取り込んでいます。基準（`criteria/`）、宣言ファイルのスキーマと見本（`self-declaration/`）も、同じコミットのものを使います。登録簿の内容だけは、呼び出しのたびにこのリポジトリの `registry/index.json` を読みます。

登録の受付を始めるときは、`src/service.mjs` の `REGISTRATION_OPEN` を `true` にして公開し直します。

## 開発

```sh
cd api
npm ci
npm test                 # 13件。ネットワークは使いません
npx wrangler dev         # 手元で起動（http://127.0.0.1:8787）
node test/live-check.mjs http://127.0.0.1:8787 https://example.co.jp/contact
```

`test/live-check.mjs` は、動いているサーバーに公式の MCP クライアントでつなぎ、5つの道具を順に呼びます。

## 公開の手順

`ai-mql.com` のゾーンがある Cloudflare アカウントに公開します。鍵や環境変数は要りません。

```sh
git clone https://github.com/veritaschain/aqsc && cd aqsc/api
npm ci
npm test
npx wrangler deployments list --name aqsc-api   # 「見つからない」という結果になることを確かめる。一覧が出たら、ここで止める
npx wrangler deploy
node test/live-check.mjs https://aqsc.ai-mql.com https://ai-mql.com/contact
```

- 作られるのは、Worker `aqsc-api` と、カスタムドメイン `aqsc.ai-mql.com`（DNSレコードが1件増えます）。どちらも `wrangler.jsonc` に書いてあります
- サイト本体の Worker（`aimql-aqsc`）とその設定には触れません
- 同じ名前の Worker がすでにある場合は、上書きになります。公開せずに確認してください
- Wrangler がアカウントを尋ねたら、`ai-mql.com` のゾーンがあるアカウント（サイト本体の Worker と同じ）を選びます
- 公開後、`/health` が `{"ok": true}` を返し、`live-check` が最後まで通れば完了です
