# AQSC — AIMQL Security Check

問い合わせフォームと、業務での生成AI利用について、情報の扱いを項目ごとに確かめるための基準です。AI MQL合同会社が策定し、第三者審査に使っています（https://ai-mql.com/aqsc ）。

> **自己適合宣言の登録状況（2027年1月2日確認）**　現在利用できるのは宣言ファイルの作成と登録前チェックです。登録の一般受付と自己適合宣言用バナーの発行は準備中です。公開リポジトリの閲覧や機械点検で登録が完了することはありません。申請用の Issue や証跡を投稿しないでください。[受付状況](https://ai-mql.com/aqsc/status)と[公開API](https://aqsc.ai-mql.com/api/v1/declaration-kit)の `registration.open` をご確認ください。

[運営体制と利益相反](https://ai-mql.com/aqsc/governance) · [15項目と外部指針の対応](https://ai-mql.com/aqsc/standards-mapping) · [判断例](https://ai-mql.com/aqsc/methodology) · [公開意見募集](https://ai-mql.com/aqsc/public-comment) · [更新履歴](https://ai-mql.com/aqsc/changelog)

このリポジトリには次のものがあります。

| | 内容 |
|---|---|
| [`criteria/`](criteria/) | 基準 第1.0版。[AQSC-I Webフォーム（8項目）](criteria/aqsc-i-1.0.md)、[AQSC-II 生成AI利用（7項目）](criteria/aqsc-ii-1.0.md)、[機械可読の形式](criteria/aqsc-1.0.json) |
| [`self-declaration/`](self-declaration/) | 自己適合宣言の[規程](self-declaration/RULES.md)、宣言ファイルの[書式](self-declaration/declaration.schema.json)と[見本](self-declaration/examples/aqsc-declaration.example.json) |
| [`skills/aqsc-self-declaration/`](skills/aqsc-self-declaration/SKILL.md) | Claude に自己点検の進行と記録を任せるためのスキル |
| [`tools/`](tools/) | 登録簿が使う検証の手順そのもの。手元でも同じ検証を実行できます |
| [`registry/`](registry/) | 自己適合宣言の登録簿と、出来事の記録。記録は公開の透明性ログに固定します |

## 二つの区分

AQSCへの適合を示す方法は二つあり、表示も照会先も別です。

- **自己適合宣言**（このリポジトリ）　運営者が自分で点検し、自分の責任で適合を表明します。宣言ファイルは無料で作成できます。登録は準備中です。AI MQL合同会社は内容を審査しません。
- **第三者審査**（https://ai-mql.com/aqsc ）　AI MQL合同会社の審査員が設定・記録・実演を確認し、別の担当者が判定します。1区分・1対象 税込50,000円。

自己適合宣言は、審査でも認証でもありません。違いは[規程の第1条](self-declaration/RULES.md#1-位置づけ)にまとめています。https://ai-mql.com/aqsc/self-check の無料セルフチェック（5問）とも別のものです。

## 自社のフォームを点検し、宣言ファイルを作成する

対象は AQSC-I（一般的な問い合わせフォーム、1サイト・1フォーム）です。

### 1. Claude で点検する

Claude に、次のように頼みます。

```text
https://raw.githubusercontent.com/veritaschain/aqsc/main/skills/aqsc-self-declaration/SKILL.md を読んで、
その手順どおりに当社の問い合わせフォーム（https://……）の自己点検を進めてください。
```

`skills/aqsc-self-declaration` フォルダをスキルとして追加して使うこともできます。

Claude は8項目を一つずつ聞き、あなたが確かめた内容を記録します。証跡は1件ごとにファイルで残し、そのSHA-256を宣言ファイルに書きます（原本は手元に置き、公開しません）。全項目が適合のときだけ、宣言ファイル `aqsc-declaration.json` ができます。足りない項目があれば、直すことの一覧が出ます。

Claude は進行と記録の係で、判定者ではありません。パスワード、認証コード、実在の顧客情報、宛先のアドレス一覧は渡さないでください。

### 2. 設置場所の仕様（一般受付の開始後）

現段階では手元での作成・検証までで止めてください。宣言ファイルの公開は不要です。

フォームと同じホストの、次の場所に置きます。

```text
https://（フォームのホスト名）/.well-known/aqsc-declaration.json
```

### 3. 登録前チェックと申請の違い

ファイルを置く前でも登録前チェックを実行できます。申請の受付開始日や登録の所要時間は未定です。第三者審査は別の手続きです。

登録簿が外から確かめるのは次の5点です。それ以外の項目は、運営者の宣言によります。

1. 対象のホストに宣言ファイルが置かれている
2. 宣言の書式と日付が規程どおりで、8項目すべてが適合として宣言されている
3. フォームのページがHTTPSで開く
4. ページのHTMLに書かれたフォームの送信先がすべてHTTPSである
5. 利用目的の案内のページがHTTPSで開く

有効期間は宣言日を含めて90日です。

### 手元で確かめる

Node.js 22 以上があれば、登録簿と同じ検証を手元で実行できます。追加のパッケージは要りません。

```sh
node tools/precheck.mjs https://www.example.co.jp/contact/   # 登録前チェック：どこまで通るかを最後まで見る
node tools/hash.mjs ./証跡/*                                 # 証跡ファイルのSHA-256
node tools/verify.mjs --file ./aqsc-declaration.json        # 公開前：書式と日付
node tools/verify.mjs https://www.example.co.jp/contact/     # 公開後：登録と同じ検証
node tools/audit.mjs --verify                                # 登録簿の記録が書き換えられていないか
```

登録前チェックは、宣言ファイルをまだ置いていない段階でも使えます。登録簿の検証は最初の不備で止まりますが、登録前チェックは残りの検査も進めて、次の3つを示します。

- 機械検証5件（M-01〜M-05）のうち、どれが通り、どれが残るか
- 規程2の「対象外」に当たりそうな作り（ファイル添付の欄、外部フォームの埋め込みなど）。HTMLからの読み取りなので、見落としも誤検出もありえます
- ページから読み取った必須の入力欄と、利用目的の案内らしいリンク

「登録できる状態」と出る条件は、登録簿の検証が通る条件と同じです（同じ手順を使っています。[`tools/lib/core.mjs`](tools/lib/core.mjs)）。登録前チェックは登録をしません。登録簿にも何も書きません。I-03〜I-08 は外から確かめられないので、結果に関係なく、運営者の点検と宣言が必要です。

### API と MCP から使う

同じ検証と基準を、HTTP の API と、MCP（Claude などのAIから使う接続）でも使えるようにしています。基準の参照、登録前チェック、宣言ファイルの確認、登録簿の照会ができます。公開先は `https://aqsc.ai-mql.com` です（MCP は `/mcp`、API は `/api/v1`）。コードと使い方は [`api/`](api/README.md) にあります。

## 合否の決め方

登録の可否は [`tools/lib/core.mjs`](tools/lib/core.mjs) に書いた決まった手順だけで決まります。同じ入力には同じ結果を返すので、誰でも再実行して確かめられます。AIの判断は合否に使いません。AIが関わるのは、運営者の点検の進行と記録だけです。

## 記録を書き換えられないようにする仕組み

基準を作った会社が登録簿も運営しているので、「運営者があとから登録簿を書き換えていない」ことを、運営者を信用せずに確かめられるようにしています。

- 登録・停止・再開・取り下げ・期限切れ・抹消は、出来事ごとに1件の記録として追記します。各記録は直前の記録のSHA-256を持ちます。
- 記録を追記するたびに、GitHub Actions がそのSHA-256に署名し、Sigstore の公開の透明性ログに載せます。このログは運営者には書き換えられません。署名には、どのコミットの手順が作った記録かが含まれます。
- 運営による停止・抹消も同じ仕組みを通り、操作した人と理由の区分が残ります。

確かめ方は[登録簿の説明](registry/README.md#自分で確かめる)にあります。

この仕組みが示すのは、記録の出どころと、書き換えがないことです。宣言の内容が事実であることは示しません。「ブロックチェーンで証明された適合」のような意味はありません。

## 運営と開示

- 基準の策定、登録簿の運営　AI MQL合同会社（https://ai-mql.com ）
- 掲載場所　VeritasChain Standards Organization（VSO）のGitHub

VSOは掲載場所を提供しているだけで、基準の策定にも個々の登録にも関与しません。AI MQL合同会社とVSOは代表者が同じで、独立した関係ではありません。

AQSCは民間の基準です。公的な認定、ISO認証、法令適合の保証ではありません。

## 関連資料と掲載情報

**2027年1月2日**　AI MQL合同会社は、[Press Release Network 掲載のプレスリリース（英語）](https://pressrelease.network/press-release-distribution/ai-mql-adds-ten-guides-on-missing-files-form-privacy-and-everyday-technology-problems)で、無料ガイド10本の追加を発表しました。日本語、英語、中国語（簡体字）、韓国語、スペイン語、フランス語の各言語で計90本になりました。

掲載文で紹介した[Googleフォームの事例](https://ai-mql.com/features/forms-branching)では、図録の「会場受取」を選んでも、受取日時を入力した後に配送先の住所を求められます。原因は受取日時の回答後に進む画面の設定です。[AQSC-Iの項目I-02「収集する情報」](criteria/aqsc-i-1.0.md)を考える参考に、会場受取と配送の両方を最後まで試し、それぞれの必須項目を利用目的と照らし合わせてみてください。

## ライセンス

- 基準と文書（`criteria/`、`self-declaration/`、`skills/`、各 `README`）　[CC BY 4.0](LICENSE-docs.md)
- プログラム（`tools/`、`.github/`）　[Apache License 2.0](LICENSE)
- 「AQSC」「AIMQL Security Check」の名称、バナーの表示は、どちらのライセンスの対象にも含みません。使い方は[規程](self-declaration/RULES.md)と https://ai-mql.com/aqsc/policy によります。

## 連絡先

- 事実と違う宣言、バナーの不正使用の連絡　このリポジトリのIssue、または info@ai-mql.com
- 第三者審査の相談　https://ai-mql.com/aqsc

---

**English summary.** AQSC (AIMQL Security Check) is a private set of criteria by AI MQL LLC for how a contact form (AQSC-I, 8 criteria) and business use of generative AI (AQSC-II, 7 criteria) handle information. This repository publishes the criteria (v1.0) and the implementation of a free AQSC-I self-declaration register. File preparation and prechecks are available. Public registration and badge issuance are not open yet. Do not submit a registration issue. See [service availability](https://ai-mql.com/en/aqsc/status). Each registry event is hash-chained and attested to the public Sigstore transparency log, so the operator cannot quietly rewrite the registry; this shows where a record came from and that it has not changed, not that a declaration is true. A self-declaration is a first-party statement. It is not a review, certification or assurance by AI MQL. Third-party reviews are offered separately at https://ai-mql.com/aqsc.

**Related reading.** On 2 January 2027, Press Release Network published AI MQL LLC’s [announcement of ten new guides](https://pressrelease.network/press-release-distribution/ai-mql-adds-ten-guides-on-missing-files-form-privacy-and-everyday-technology-problems). The [Google Forms example](https://ai-mql.com/en/features/forms-branching) shows how a customer who chooses pickup can still be asked for a delivery address. It illustrates how to check the purpose of required fields under AQSC-I item I-02.
