# 登録簿

運営者による**自己適合宣言**の一覧です。AI MQL合同会社による審査・判定・保証ではありません。
決まりは[自己適合宣言 規程](../self-declaration/RULES.md)にあります。

| | |
|---|---|
| [`index.json`](index.json) | 全登録の一覧（番号、ホスト名、状態、有効期限）と、最後に確認した時刻 `checked_at` |
| `declarations/<ホスト名>.json` | 現在の登録内容。機械で確かめた項目と、宣言だけによる項目を分けて記録 |
| `badges/<ホスト名>.svg` | バナー。状態が変わると表示も変わる |
| `events/<登録番号>/` | 出来事の記録。登録・停止・再開・取り下げ・期限切れ・抹消を、1件1ファイルで追記する |

このフォルダは、登録の申請、毎日の確認、運営の手続きで自動的に書き換わります。手で編集しないでください。手で書き換えると、記録とのつながりが合わなくなり、点検で止まります。

## 状態

| `status` | 意味 |
|---|---|
| `active` | 有効。宣言ファイルが登録時のまま公開されており、期限内 |
| `expired` | 期限切れ（宣言日を含めて90日を過ぎた） |
| `suspended` | 停止中。`status_reason` が理由（`declaration_changed` 宣言ファイルの変更、`declaration_unreachable` 3日続けて取得できない、`manual` 運営による停止） |
| `withdrawn` | 取り下げ（運営者が宣言ファイルを削除した） |
| `revoked` | 抹消（虚偽の宣言、表示の規程違反など）。`manual_reason` が理由の区分 |

## 登録の見方

- `machine_checks` … 登録簿が外から確かめたこと（M-01〜M-05）
- `declared_only` … 外から確かめられず、運営者の宣言だけによる項目
- `declarant.verified` … 常に `false`。法人名と法人番号は運営者の申告で、登録簿は確認していません
- `declaration.sha256` … 登録時の宣言ファイルのハッシュ値
- `evidence_files` … 宣言ファイルにハッシュ値が書かれた証跡の件数。登録簿は原本を見ていません
- `log.head` … 最新の出来事の記録（通し番号、種類、SHA-256）
- `log.attested` … 最新の記録が公開の透明性ログに固定されているか

## 出来事の記録

`events/<登録番号>/0001-registered.json` のように、通し番号つきで追記します。追記した記録は書き換えません。

- `prev` … 同じ登録番号の、直前の記録のSHA-256。最初の記録は `null`
- `event` と `status` … 出来事の種類と、その直後の状態
- `reason` … 停止・取り下げなどの理由。運営の手続きによるものは `manual:` で始まり、`actor` に操作した人のGitHubユーザー名が入る
- `registration` … 登録の時点で確定した内容（`registered` の記録だけ）
- `tool` … 記録を作った手順のリポジトリ、コミット、実行番号
- `<記録名>.sigstore.json` … その記録を公開の透明性ログ（Sigstore）に固定したときの証明

## 自分で確かめる

Node.js 22 以上があれば、手元で確かめられます。

```sh
node tools/audit.mjs            # 記録のつながりと、現在の登録内容が食い違っていないか
node tools/audit.mjs --verify   # 加えて、各記録の証明を GitHub CLI で検証する
```

1件だけを GitHub CLI で検証する場合：

```sh
gh attestation verify registry/events/<登録番号>/0001-registered.json \
  --repo veritaschain/aqsc --signer-repo veritaschain/aqsc \
  --bundle registry/events/<登録番号>/0001-registered.sigstore.json
```

通れば、その記録が「このリポジトリのワークフローで作られ、作られたあと1バイトも変わっていない」ことがわかります。`--bundle` を外すと、GitHub に保管された証明を取りに行きます。

確かめられるのは記録の出どころと、書き換えがないことです。宣言の内容が事実かどうかは、この仕組みでは確かめられません。
