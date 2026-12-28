#!/usr/bin/env node
// 登録前チェック。登録簿と同じ検証を、途中で止めずに最後まで進めて、どこまで通るかを示す。
// 登録はしない。登録簿にも何も書かない。
//
//   node tools/precheck.mjs https://www.example.co.jp/contact/
//   node tools/precheck.mjs https://www.example.co.jp/contact/ --notice https://www.example.co.jp/privacy/
//     （宣言ファイルをまだ置いていないときに、利用目的の案内のURLを参考として確かめる）
//   （--json をつけると結果をJSONで出す）
import { precheck } from './lib/checks.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const noticeAt = args.indexOf('--notice');
const target = args.find((arg, index) => !arg.startsWith('--') && (noticeAt === -1 || index !== noticeAt + 1));

if (!target) {
  console.error('使い方: node tools/precheck.mjs <フォームのURL> [--notice <利用目的の案内のURL>] [--json]');
  process.exit(2);
}

const result = await precheck(target, { noticeUrl: noticeAt === -1 ? undefined : args[noticeAt + 1] });

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const word = { pass: '合格  ', fail: '不合格', skip: '未検査' };
  console.log(`登録前チェック（規程${result.rules_version}）  ${result.form_url || target}\n`);
  for (const check of result.checks) console.log(`${word[check.result]} ${check.id}${check.item ? `（${check.item}）` : ''} ${check.label} … ${check.detail}`);
  for (const note of result.notes) console.log(`        ${note}`);
  if (result.scope.length) {
    console.log('\n規程2の対象外に当たるおそれ（運営者が確かめてください）');
    for (const item of result.scope) console.log(`  - ${item.id} ${item.label}：${item.detail}`);
  }
  if (result.observed) {
    console.log('\nページから読み取った入力欄（参考）');
    result.observed.forms.forEach((form, index) => {
      const required = form.fields.filter(field => field.required).map(field => field.name || field.type);
      const optional = form.fields.length - required.length;
      console.log(`  フォーム${index + 1}${form.kind === 'search' ? '（検索）' : ''}：必須 ${required.length ? required.join('、') : 'なし'}／任意 ${optional}件`);
    });
    if (result.observed.formCount > result.observed.forms.length) console.log(`  ほかに${result.observed.formCount - result.observed.forms.length}件のフォームがあります`);
    if (result.observed.noticeLinks.length) console.log(`  利用目的の案内らしいリンク：${result.observed.noticeLinks.join(' , ')}`);
  }
  console.log(`\n外から確かめられない項目：${result.declared_only.join('、')}（運営者の点検と宣言によります）`);
  console.log(result.registrable ? '\n登録できる状態です。' : ['\nまだ登録できません。', ...result.errors.map(error => `  - ${error}`)].join('\n'));
}
process.exit(result.registrable ? 0 : 1);
