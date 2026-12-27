import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// 登録簿の置き場所を一時フォルダに向けてから読み込む。
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-registry-'));
process.env.AQSC_REGISTRY_DIR = dir;
process.env.GITHUB_REPOSITORY = 'veritaschain/aqsc';
const { parseIssue, run } = await import('../register.mjs');
const { maintain } = await import('../maintain.mjs');
const { badge, bannerHtml, readEntry, writeEntry } = await import('../lib/registry.mjs');
const { render, outputs } = await import('../build-docs.mjs');

const NOW = Date.parse('2026-12-28T03:00:00Z');
const DAY = 86_400_000;
const FORM = 'https://www.example.co.jp/contact/';
const WELL_KNOWN = 'https://www.example.co.jp/.well-known/aqsc-declaration.json';
const declarationText = fs.readFileSync(new URL('../../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8');
const html = '<html><body><a href="/privacy/">利用目的</a><form action="/contact/" method="post"></form></body></html>';

function fake(routes) {
  return {
    async get(url) {
      const route = routes[url];
      if (route === undefined) throw new Error('接続できません');
      const { status = 200, headers = {}, body = '' } = typeof route === 'string' ? { body: route } : route;
      return { url, status, headers, body: Buffer.from(body) };
    }
  };
}
const site = (overrides = {}) => fake({ [WELL_KNOWN]: declarationText, [FORM]: html, 'https://www.example.co.jp/privacy/': 'ok', ...overrides });

const issue = (url = FORM, checks = 3) =>
  `### 問い合わせフォームのURL\n\n${url}\n\n### 確認事項\n\n${['自社が運営', '審査ではない', '規程に同意'].map((label, i) => `- [${i < checks ? 'X' : ' '}] ${label}`).join('\n')}\n`;

test('申請の本文を読む', () => {
  assert.deepEqual(parseIssue(issue()), { formUrl: FORM, confirmations: 3 });
  assert.deepEqual(parseIssue(issue('_No response_', 2)), { formUrl: null, confirmations: 2 });
  // 見出しの外に書かれたURLは使わない
  assert.equal(parseIssue('https://evil.example/\n\n### 問い合わせフォームのURL\n\n_No response_').formUrl, null);
});

test('確認事項がそろわなければ検証に進まない', async () => {
  const outcome = await run({ body: issue(FORM, 2), now: NOW, transport: fake({}) });
  assert.equal(outcome.ok, false);
  assert.match(outcome.comment, /チェックが必要/);
  assert.equal(readEntry('www.example.co.jp'), null);
});

test('通れば登録簿・バナー・一覧を書き、コードを返す', async () => {
  const outcome = await run({ body: issue(), now: NOW, transport: site() });
  assert.equal(outcome.ok, true, outcome.comment);
  const entry = readEntry('www.example.co.jp');
  assert.equal(entry.status, 'active');
  assert.equal(entry.valid_until, '2027-03-27');
  assert.match(outcome.comment, /登録しました/);
  assert.match(outcome.comment, /自己適合宣言/);
  assert.match(outcome.comment, /審査・判定・保証していません/);
  assert.ok(outcome.comment.includes(bannerHtml(entry)));
  const svg = fs.readFileSync(path.join(dir, 'badges', 'www.example.co.jp.svg'), 'utf8');
  assert.match(svg, /自己適合宣言/);
  assert.match(svg, /第三者審査ではありません/);
  assert.match(svg, /有効期限 2027-03-27/);
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  assert.equal(index.declarations.length, 1);
  assert.equal(index.declarations[0].host, 'www.example.co.jp');
});

test('通らなければ登録簿を書かず、直す点を返す', async () => {
  const before = fs.readFileSync(path.join(dir, 'declarations', 'www.example.co.jp.json'), 'utf8');
  const hostile = '<form action="http://x.example/`@everyone` [link](https://evil.example)">';
  const outcome = await run({ body: issue(), now: NOW, transport: site({ [FORM]: hostile }) });
  assert.equal(outcome.ok, false);
  assert.match(outcome.comment, /登録できませんでした/);
  assert.match(outcome.comment, /\/recheck/);
  // 相手のページの文字列はコードブロックの中だけに出る
  const outside = outcome.comment.replace(/```text\n[\s\S]*?\n```/g, '');
  assert.equal(outside.includes('@everyone'), false);
  assert.equal(outside.includes('evil.example'), false);
  assert.equal(outcome.comment.includes('`@everyone`'), false);
  assert.equal(fs.readFileSync(path.join(dir, 'declarations', 'www.example.co.jp.json'), 'utf8'), before);
});

test('バナーには番号・日付・状態だけが入る', () => {
  const entry = readEntry('www.example.co.jp');
  assert.throws(() => badge({ ...entry, id: 'SD-AQSC-I-20261228-<script>' }));
  assert.throws(() => badge({ ...entry, valid_until: '</text><script>' }));
  assert.equal(badge({ ...entry, declarant: { legal_name: 'XSS&<>' } }).includes('XSS'), false);
  for (const status of ['expired', 'suspended', 'withdrawn', 'revoked']) {
    const svg = badge({ ...entry, status });
    assert.match(svg, /（無効）/);
    assert.equal(svg.includes('有効期限 2027'), false);
  }
});

test('毎日の確認：変わらなければ有効のまま', async () => {
  assert.deepEqual(await maintain({ now: NOW + DAY, transport: site() }), []);
  assert.equal(readEntry('www.example.co.jp').status, 'active');
});

test('毎日の確認：3日続けて取得できなければ停止、戻れば有効', async () => {
  const down = fake({});
  await maintain({ now: NOW + 2 * DAY, transport: down });
  assert.equal(readEntry('www.example.co.jp').status, 'active');
  await maintain({ now: NOW + 3 * DAY, transport: down });
  assert.equal(readEntry('www.example.co.jp').status, 'active');
  await maintain({ now: NOW + 4 * DAY, transport: down });
  const stopped = readEntry('www.example.co.jp');
  assert.equal(stopped.status, 'suspended');
  assert.equal(stopped.status_reason, 'declaration_unreachable');
  assert.match(fs.readFileSync(path.join(dir, 'badges', 'www.example.co.jp.svg'), 'utf8'), /停止中/);
  await maintain({ now: NOW + 5 * DAY, transport: site() });
  const back = readEntry('www.example.co.jp');
  assert.equal(back.status, 'active');
  assert.equal(back.unreachable_since, undefined);
});

test('毎日の確認：宣言が書き換えられたら停止', async () => {
  await maintain({ now: NOW + 6 * DAY, transport: site({ [WELL_KNOWN]: declarationText.replace('情報管理責任者', '代表取締役') }) });
  const entry = readEntry('www.example.co.jp');
  assert.equal(entry.status, 'suspended');
  assert.equal(entry.status_reason, 'declaration_changed');
  await maintain({ now: NOW + 7 * DAY, transport: site() });
  assert.equal(readEntry('www.example.co.jp').status, 'active');
});

test('毎日の確認：人が止めた登録は自動で戻さない', async () => {
  writeEntry({ ...readEntry('www.example.co.jp'), status: 'suspended', status_reason: 'manual' });
  await maintain({ now: NOW + 8 * DAY, transport: site() });
  assert.equal(readEntry('www.example.co.jp').status, 'suspended');
  writeEntry({ ...readEntry('www.example.co.jp'), status: 'active', status_reason: undefined });
});

test('毎日の確認：宣言が消えたら取り下げ、以後は戻さない', async () => {
  await maintain({ now: NOW + 9 * DAY, transport: site({ [WELL_KNOWN]: { status: 404 } }) });
  assert.equal(readEntry('www.example.co.jp').status, 'withdrawn');
  await maintain({ now: NOW + 10 * DAY, transport: site() });
  assert.equal(readEntry('www.example.co.jp').status, 'withdrawn');
});

test('毎日の確認：期限の翌日に期限切れ', async () => {
  await run({ body: issue(), now: NOW, transport: site() }); // 登録し直す
  assert.equal(readEntry('www.example.co.jp').previous_id, 'SD-AQSC-I-20261228-' + readEntry('www.example.co.jp').id.slice(-8));
  await maintain({ now: Date.parse('2027-03-27T20:00:00Z'), transport: site() });
  assert.equal(readEntry('www.example.co.jp').status, 'active');
  await maintain({ now: Date.parse('2027-03-28T00:30:00Z'), transport: site() });
  assert.equal(readEntry('www.example.co.jp').status, 'expired');
  assert.match(fs.readFileSync(path.join(dir, 'badges', 'www.example.co.jp.svg'), 'utf8'), /期限切れ/);
});

test('基準の文書とスキルが、基準のJSONと食い違っていない', () => {
  for (const { file, text } of outputs()) assert.equal(fs.readFileSync(file, 'utf8'), text, `${file} を npm run docs で作り直してください`);
  const criteria = JSON.parse(fs.readFileSync(new URL('../../criteria/aqsc-1.0.json', import.meta.url), 'utf8'));
  assert.equal(criteria.categories['AQSC-I'].items.length, 8);
  assert.equal(criteria.categories['AQSC-II'].items.length, 7);
  assert.match(render(criteria, 'AQSC-II'), /II-07/);
  const skill = fs.readFileSync(new URL('../../skills/aqsc-self-declaration/SKILL.md', import.meta.url), 'utf8');
  for (const item of criteria.categories['AQSC-I'].items) {
    assert.ok(skill.includes(`#### ${item.id} ${item.title}`), `${item.id} の見出し`);
    assert.ok(skill.includes(`基準：${item.requirement}`), `${item.id} の基準の文言`);
    assert.ok(skill.includes(`不適合の例：${item.nonconforming_example}`), `${item.id} の不適合の例`);
  }
});
