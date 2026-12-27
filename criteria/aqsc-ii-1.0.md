# AQSC-II　生成AIの利用管理　第1.0版

AQSC-II — Generative AI — version 1.0

- 策定　AI MQL合同会社（https://ai-mql.com/aqsc）
- 審査の単位　1部門・1業務・1契約環境（One department, one task and one contract environment）
- 適合の条件　全7項目を満たすこと

## 範囲

対象は申請した業務と契約環境に限ります。生成AI製品自体の安全性、出力の正しさ、全従業員の行動や法令遵守を保証するものではありません。自動送信や自律型エージェントの技術検証は含みません。

> The review covers only the submitted task and subscription environment. It gives no assurance about the AI product itself, the accuracy of its output, the conduct of all staff or legal compliance. Technical testing of automatic sending and autonomous agents is excluded.

## 項目

### II-01　対象と責任者

**利用目的と契約プランが明確で、許可する業務とその責任者が決まっている。**

- 確認例　利用台帳と承認記録
- 確認の方法　担当者に業務の開始から終了までを説明していただき、実際の契約プラン、用途、責任者を台帳と承認記録に照らします。
- 基準を満たさない例　許可された業務の範囲や責任者が決まっていない。

> **II-01 Scope and ownership** — The purpose and subscription plan are documented. The approved task and the person responsible are clearly identified.

### II-02　アカウント管理

**業務用アカウントを管理し、個人契約の業務利用を禁止し、退職者のアクセス権を外している。**

- 確認例　利用者一覧と権限の見直し記録
- 確認の方法　業務用と個人用をどう見分けるかを実演していただき、利用者一覧と退職・異動時の権限見直し記録を見ます。
- 基準を満たさない例　個人契約で業務を行っている、または退職者が利用者の一覧に残っている。

> **II-02 Account management** — The company manages work accounts, prohibits personal subscriptions for business use and removes access when staff leave.

### II-03　入力制限

**個人情報、営業秘密、認証情報の直接入力を禁じ、架空のサンプルで除去手順を示せる。**

- 確認例　入力ルールと処理前後の例
- 確認の方法　架空のメールを用意し、氏名や注文番号、署名、引用履歴などを外す前後を比較します。営業秘密・認証情報の入力禁止も確認します。
- 基準を満たさない例　本文だけを伏せ、引用した過去のメールに氏名が残っている。

> **II-03 Input restrictions** — Direct entry of personal data, trade secrets and credentials is prohibited. Staff can demonstrate how to remove them using fictional examples.

### II-04　学習と保存

**入力内容をモデルの学習に利用しない契約または設定で、保持期間と削除手順を説明できる。**

- 確認例　契約条件とデータ利用設定
- 確認の方法　会話をAIの学習に使わせない契約や設定になっているかを見ます。さらに、会話がいつまで残り、どうすれば消せるかも確認します。
- 基準を満たさない例　AIの学習に使われなくても、会話がいつまで残るか、どう消すかを説明できない。

> **II-04 Training and retention** — The contract or settings exclude inputs from model training. Staff can explain retention periods and deletion procedures.

### II-05　共有と外部連携

**公開リンクと外部への連携を無効にするか、承認された範囲に制限している。**

- 確認例　共有範囲と連携先の設定
- 確認の方法　会話を公開するリンクを誰が作れるか、他のサービスに情報を送っているかを見ます。許可を得て、以前のリンクを確認し、架空の会話で誰が開けるかも試します。
- 基準を満たさない例　担当者だけが読めるはずの会話を、他の人も開ける。

> **II-05 Sharing and integrations** — Public links and external integrations are disabled or limited to approved uses.

### II-06　出力の確認

**社外に送る前に担当者が宛先と回答内容を確認している。**

- 確認例　承認手順と架空の処理例
- 確認の方法　生成AIが用意した下書きで、担当者が宛先や日付、金額、約束の内容を元の記録と照合してから送る手順を見ます。
- 基準を満たさない例　納期を確認していないのに、AIが書いた確約をそのまま送信する。

> **II-06 Output review** — A staff member checks the recipient and the content before sending a reply outside the company.

### II-07　教育と事故対応

**利用者にルールを周知し、誤入力時の利用停止、連絡、記録保全の手順がある。**

- 確認例　周知記録と対応手順
- 確認の方法　利用者への周知記録を見て、誤入力を想定し、利用停止、社内連絡、記録の保全を誰が行うか順に伺います。
- 基準を満たさない例　誤入力した人が会話を消すだけで、社内への報告先が決まっていない。

> **II-07 Training staff and responding to incidents** — Users have received the rules. If someone enters information by mistake, there are procedures to stop use, report the incident and preserve records.

---

この文書は `criteria/aqsc-1.0.json` から生成しています。「確認の方法」と「基準を満たさない例」は、AI MQL合同会社が第三者審査で用いる進め方の説明です（https://ai-mql.com/aqsc/inspection）。
