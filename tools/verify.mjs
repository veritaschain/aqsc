#!/usr/bin/env node
// 自己適合宣言を、登録簿と同じ手順で手元から確かめる。
//
//   node tools/verify.mjs --file ./aqsc-declaration.json   公開前に、書式と日付だけを確かめる
//   node tools/verify.mjs https://www.example.co.jp/contact/   公開後に、登録と同じ検証を行う
//   （--json をつけると結果をJSONで出す）
import fs from 'node:fs';
import { checkDeclaration, verify } from './lib/checks.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const fileAt = args.indexOf('--file');
const target = args.find((arg, index) => !arg.startsWith('--') && (fileAt === -1 || index !== fileAt + 1));

if (fileAt === -1 && !target) {
  console.error('使い方: node tools/verify.mjs --file <宣言ファイル>  または  node tools/verify.mjs <フォームのURL>');
  process.exit(2);
}

if (fileAt !== -1) {
  let declaration;
  try {
    declaration = JSON.parse(fs.readFileSync(args[fileAt + 1], 'utf8'));
  } catch (error) {
    console.error(`宣言ファイルを読めません: ${error.message}`);
    process.exit(2);
  }
  const errors = checkDeclaration(declaration);
  if (json) console.log(JSON.stringify({ ok: !errors.length, errors }, null, 2));
  else if (errors.length) console.log(['書式または日付に不備があります。', ...errors.map(error => `  - ${error}`)].join('\n'));
  else console.log('書式と日付に不備はありません。対象ホストの /.well-known/aqsc-declaration.json に置いて、登録を申請できます。');
  process.exit(errors.length ? 1 : 0);
}

const result = await verify(target);
if (json) {
  console.log(JSON.stringify({ ok: result.ok, errors: result.errors, checks: result.checks, notes: result.notes }, null, 2));
} else {
  for (const check of result.checks) console.log(`${check.result === 'pass' ? '合格  ' : '不合格'} ${check.id}${check.item ? `（${check.item}）` : ''} ${check.label} … ${check.detail}`);
  for (const note of result.notes) console.log(`        ${note}`);
  console.log(result.ok ? '\n登録できる状態です。' : ['\n登録できません。', ...result.errors.map(error => `  - ${error}`)].join('\n'));
}
process.exit(result.ok ? 0 : 1);
