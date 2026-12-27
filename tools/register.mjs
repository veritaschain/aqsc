#!/usr/bin/env node
// 登録の申請（GitHub Issue）を受けて、検証し、通れば登録簿に書く。
// .github/workflows/register.yml から呼ばれる。人の判断もAIの判断も入らない。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { clean, verify } from './lib/checks.mjs';
import { REPOSITORY, bannerHtml, entryUrl, readEntry, writeEntry, writeIndex } from './lib/registry.mjs';

export const REQUIRED_CONFIRMATIONS = 3;
const RULES_URL = `https://github.com/${REPOSITORY}/blob/main/self-declaration/RULES.md`;

function section(body, keyword) {
  const parts = String(body || '').split(/^###\s+/m);
  const found = parts.find(part => part.split('\n', 1)[0].includes(keyword));
  return found ? found.slice(found.indexOf('\n') + 1) : '';
}

export function parseIssue(body) {
  const url = section(body, 'フォームのURL').match(/https:\/\/[^\s<>"'`)\]]+/);
  const confirmations = (section(body, '確認事項').match(/^\s*-\s*\[[xX]\]/gm) || []).length;
  return { formUrl: url ? url[0] : null, confirmations };
}

// 相手のページから読んだ文字列をコメントに出すときは、コードブロックに閉じ込める。
const block = lines => '```text\n' + lines.map(line => clean(line, 400).replaceAll('`', "'")).join('\n') + '\n```';

export async function run({ body, now = Date.now(), transport } = {}) {
  const { formUrl, confirmations } = parseIssue(body);
  if (!formUrl) {
    return { ok: false, comment: '## 登録できませんでした\n\n「問い合わせフォームのURL」に `https://` で始まるURLが見つかりません。Issueを編集して入れ直すと、自動でもう一度確認します。' };
  }
  if (confirmations < REQUIRED_CONFIRMATIONS) {
    return { ok: false, comment: `## 登録できませんでした\n\n「確認事項」の${REQUIRED_CONFIRMATIONS}項目すべてにチェックが必要です。Issueを編集してチェックを入れると、自動でもう一度確認します。` };
  }

  const result = await verify(formUrl, { transport, now });
  const checked = result.checks.map(check => `${check.result === 'pass' ? '合格' : '不合格'}  ${check.id}${check.item ? `（${check.item}）` : ''} ${check.label} … ${check.detail}`);

  if (!result.ok) {
    const comment = [
      '## 登録できませんでした',
      '',
      '次の点を直してから、このIssueに `/recheck` とコメントしてください。自動でもう一度確認します。',
      '',
      block(result.errors),
      ...(checked.length ? ['', '確認の記録', '', block(checked)] : []),
      '',
      `手順と宣言ファイルの書き方は [自己適合宣言 規程](${RULES_URL}) にあります。`
    ].join('\n');
    return { ok: false, comment, result };
  }

  const previous = readEntry(result.host);
  const entry = { ...result.entry, ...(previous ? { previous_id: previous.id } : {}) };
  writeEntry(entry);
  writeIndex({ now });

  const comment = [
    '## 登録しました',
    '',
    `- 登録番号　\`${entry.id}\``,
    `- 対象　\`${entry.form_url.replaceAll('`', '%60')}\``,
    `- 有効期限　${entry.valid_until}`,
    `- 登録簿　${entryUrl(entry.host)}`,
    ...(previous ? [`- これまでの登録 \`${previous.id}\` は、この登録に置き換えました。`] : []),
    '',
    'これは運営者による**自己適合宣言**の登録です。AI MQL合同会社は内容を審査・判定・保証していません。',
    '',
    '### 登録簿が外から確かめたこと',
    '',
    block(checked),
    '',
    '### 外から確かめられず、宣言によること',
    '',
    block(result.notes),
    '',
    '### バナー',
    '',
    '対象フォームのあるページに、次のコードをそのまま貼ってください。',
    '',
    '```html',
    bannerHtml(entry),
    '```',
    '',
    `- 画像の改変、リンクの削除、ほかのフォームや法人への転用はできません。「認証」「審査済み」などの言葉を添えることもできません。詳しくは[規程](${RULES_URL})をご覧ください。`,
    '- 設定に重要な変更があったとき、事故や漏えいの疑いがあるときは、宣言ファイルを削除してバナーを外してください。登録簿は毎日の確認で「取り下げ」に変わります。',
    '- 第三者による審査をご希望の場合は https://ai-mql.com/aqsc をご覧ください。今回の証跡はそのまま準備資料になります。'
  ].join('\n');
  return { ok: true, comment, entry, result };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let outcome;
  try {
    outcome = await run({ body: process.env.ISSUE_BODY });
  } catch (error) {
    // 想定外の失敗でも、申請者に返事が届くようにする。詳細は実行ログに残す。
    console.error(error);
    outcome = { ok: false, comment: '## 登録できませんでした\n\n検証の途中で想定外のエラーが起きました。時間をおいて `/recheck` とコメントしてください。続く場合は info@ai-mql.com へご連絡ください。' };
  }
  fs.writeFileSync(process.env.COMMENT_FILE || 'comment.md', outcome.comment + '\n');
  if (process.env.GITHUB_OUTPUT) {
    const host = outcome.entry ? outcome.entry.host : '';
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `result=${outcome.ok ? 'pass' : 'fail'}\nhost=${host}\n`);
  }
  console.log(outcome.ok ? `登録: ${outcome.entry.id}` : '登録なし');
}
