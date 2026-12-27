# AQSC-I　Webフォームの情報管理　第1.0版

AQSC-I — Web form — version 1.0

- 策定　AI MQL合同会社（https://ai-mql.com/aqsc）
- 審査の単位　1サイト・1フォーム（One form on one site）
- 適合の条件　全8項目を満たすこと

## 範囲

標準の対象は一般的なWordPressの問い合わせ窓口です。決済、会員機能、医療情報、ファイル添付や複数システムと連携するフォームは、事前に対応範囲をご相談ください。サイト全体の脆弱性診断、侵害調査、継続監視は含みません。

> The standard review covers a typical WordPress contact form. Ask us first about payments, accounts, medical data, attachments or connections to multiple systems. Site-wide vulnerability testing, breach investigations and continuous monitoring are outside the scope.

## 項目

### I-01　対象と通信

**申請したURLと一致し、入力ページと送信先の両方でHTTPSを使用している。**

- 確認例　対象ページと送信先の設定
- 確認の方法　ページのアドレス（URL）が申請どおりかを調べます。入力画面と送信先の両方で、通信を暗号化する仕組み（HTTPS）を使っているか確かめます。
- 基準を満たさない例　入力画面はHTTPSでも、送信先が暗号化されていないHTTPになっている。

> **I-01 Form address and connection** — The address matches the application. Both the form page and the submission endpoint use HTTPS.

### I-02　収集する情報

**必須項目を利用目的に照らして説明でき、利用者も目的を確認できる。**

- 確認例　公開フォームと利用目的の案内
- 確認の方法　必須欄を一つずつ読み、担当者に用途を伺います。送信前に利用者が読める案内と照合します。
- 基準を満たさない例　電話番号が必須なのに、何に使うかを説明できない。

> **I-02 Data collected** — Each required field has a clear purpose that visitors can check.

### I-03　通知・転送先

**通知先と転送先が承認済みの一覧と一致し、旧委託先や退職者が残っていない。**

- 確認例　宛先の一覧と転送設定を画面で照合
- 確認の方法　宛先のほか、同じメールが届く相手（CC・BCC）や、受信した後の転送先も確認します。会社が許可した相手だけかを一覧と見比べます。
- 基準を満たさない例　契約が終わった制作会社への転送ルールが残っている。

> **I-03 Recipients and forwarding** — Notification and forwarding addresses match the approved list. Former providers and staff have been removed.

### I-04　保存と削除

**保存場所ごとに保存期間と削除の担当者が決まり、削除手順を確認できる。**

- 確認例　保存設定とテスト用データの削除記録
- 確認の方法　フォームの履歴や受信箱など、控えが残る場所ごとに期限と担当者を聞き、テスト用の控えを消す手順と記録を見ます。
- 基準を満たさない例　フォーム側は削除しているが、受信箱の保存期限がない。

> **I-04 Retention and deletion** — Each storage location has a retention period and someone responsible for deletion. The deletion procedure can be demonstrated.

### I-05　閲覧権限

**必要な担当者にだけ閲覧を認め、管理者ごとに個別アカウントと多要素認証を使用している。**

- 確認例　権限一覧と認証設定
- 確認の方法　必要な人だけが回答を読めるか調べます。管理者が一人ずつ自分のアカウントを使い、パスワードとスマホの確認などを組み合わせているか（多要素認証）も見ます。
- 基準を満たさない例　複数人で管理者アカウントを共有している。

> **I-05 Read access** — Only staff who need the information can view it. Each administrator uses a separate account and multifactor authentication.

### I-06　外部連携

**外部保存や生成AIなどの連携設定が申告と一致し、未承認の送信先がない。**

- 確認例　連携設定と社内の承認記録
- 確認の方法　フォームから外部へ情報を渡す設定があるかを見て、連携先と送る情報を承認記録と比較します。
- 基準を満たさない例　申告にない外部の表計算サービスにも回答が送られる。

> **I-06 External integrations** — Connections to external storage, generative AI and other services match the declaration. No data goes to unapproved destinations.

### I-07　更新管理

**本体とフォーム関連部品の更新担当が決まり、サポート切れや未処理の重要更新がない。**

- 確認例　運用側の更新履歴と保守記録
- 確認の方法　WordPress本体とフォーム関連の部品について、更新担当、サポート状況、重要な更新の適用履歴を照合します。
- 基準を満たさない例　サポートが終了したフォーム部品を使い続けている。

> **I-07 Updates** — Someone is responsible for updating the site software and form components. All are supported and no critical updates are outstanding.

### I-08　受信確認と初動

**許可を得て送った架空の問い合わせが指定先に届き、誤送信時の停止・連絡手順がある。**

- 確認例　テスト結果と事故対応手順
- 確認の方法　送信先の確認と許可を得てから、架空の問い合わせを送ります。指定先での受信を確認し、誤送信時に誰が止めて誰に知らせるかを伺います。
- 基準を満たさない例　指定先に届かない、または誤送信時の停止・連絡手順が決まっていない。

> **I-08 Delivery and incident response** — An authorized test with fictional data reaches the intended recipient. Staff know how to stop misdirected messages and whom to notify.

---

この文書は `criteria/aqsc-1.0.json` から生成しています。「確認の方法」と「基準を満たさない例」は、AI MQL合同会社が第三者審査で用いる進め方の説明です（https://ai-mql.com/aqsc/inspection）。
