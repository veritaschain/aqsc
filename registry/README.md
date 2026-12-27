# 登録簿

運営者による**自己適合宣言**の一覧です。AI MQL合同会社による審査・判定・保証ではありません。
決まりは[自己適合宣言 規程](../self-declaration/RULES.md)にあります。

| | |
|---|---|
| [`index.json`](index.json) | 全登録の一覧（番号、ホスト名、状態、有効期限）と、最後に確認した時刻 `checked_at` |
| `declarations/<ホスト名>.json` | 登録の内容。機械で確かめた項目と、宣言だけによる項目を分けて記録 |
| `badges/<ホスト名>.svg` | バナー。状態が変わると表示も変わる |

このフォルダは、登録の申請と毎日の確認で自動的に書き換わります。手で編集しないでください。

## 状態

| `status` | 意味 |
|---|---|
| `active` | 有効。宣言ファイルが登録時のまま公開されており、期限内 |
| `expired` | 期限切れ（宣言日を含めて90日を過ぎた） |
| `suspended` | 停止中。`status_reason` が理由（`declaration_changed` 宣言ファイルの変更、`declaration_unreachable` 3日続けて取得できない、`manual` 運営による停止） |
| `withdrawn` | 取り下げ（運営者が宣言ファイルを削除した） |
| `revoked` | 抹消（虚偽の宣言、表示の規程違反など） |

## 登録の見方

- `machine_checks` … 登録簿が外から確かめたこと（M-01〜M-05）
- `declared_only` … 外から確かめられず、運営者の宣言だけによる項目
- `declarant.verified` … 常に `false`。法人名と法人番号は運営者の申告で、登録簿は確認していません
- `declaration.sha256` … 登録時の宣言ファイルのハッシュ値
