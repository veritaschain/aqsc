#!/usr/bin/env node
// 登録から透明性ログへの固定までを、本物の登録簿に何も書かずに通しで確かめる。
// .github/workflows/selftest.yml から呼ばれる。対象のサイトは架空で、通信のかわりに決めた応答を返す。
// 登録簿の置き場所は AQSC_REGISTRY_DIR で一時フォルダに向ける（未設定なら止まる）。
import fs from 'node:fs';

if (!process.env.AQSC_REGISTRY_DIR || !process.env.AQSC_RUN_DIR) {
  console.error('AQSC_REGISTRY_DIR と AQSC_RUN_DIR を一時フォルダに設定してから実行してください。本物の登録簿には書きません。');
  process.exit(2);
}
const { run } = await import('./register.mjs');
const { auditAll, writeRunFiles } = await import('./lib/events.mjs');

const today = new Date().toISOString().slice(0, 10);
const plus = days => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const declaration = JSON.parse(fs.readFileSync(new URL('../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8'));
declaration.issued_on = today;
declaration.valid_until = plus(89);
for (const item of declaration.items) item.checked_on = today;
declaration.declarant.legal_name = '自己点検用の架空の法人（selftest）';

const form = declaration.object.form_url;
const host = new URL(form).host;
const routes = {
  [`https://${host}/.well-known/aqsc-declaration.json`]: JSON.stringify(declaration),
  [form]: '<html><body><a href="/privacy/">利用目的</a><form action="/contact/" method="post"></form></body></html>',
  [declaration.object.purpose_notice_url]: '<html>利用目的</html>'
};
const transport = {
  async get(url) {
    if (!(url in routes)) throw new Error('接続できません');
    return { url, status: 200, headers: {}, body: Buffer.from(routes[url]) };
  }
};
const body = `### 問い合わせフォームのURL\n\n${form}\n\n### 確認事項\n\n- [X] a\n- [X] b\n- [X] c\n`;

const outcome = await run({ body, transport });
if (!outcome.ok) {
  console.error(outcome.comment);
  process.exit(1);
}
const report = auditAll();
if (report.problems.length) {
  console.error(report.problems.join('\n'));
  process.exit(1);
}
writeRunFiles();
// 透明性ログに載る名前に selftest/ を付け、本物の登録の記録と区別できるようにする。照合はハッシュ値で行うので、検証には影響しない。
const subjects = `${process.env.AQSC_RUN_DIR}/subjects.txt`;
fs.writeFileSync(subjects, fs.readFileSync(subjects, 'utf8').replace(/^([0-9a-f]{64})  /gm, '$1  selftest/'));
console.log(`自己点検用の登録を作りました: ${outcome.entry.id}`);
console.log(fs.readFileSync(subjects, 'utf8').trim());
