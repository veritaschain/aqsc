import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ITEM_IDS, checkDeclaration, declarationId, linksTo, readForms, schema, sha256, verify } from '../lib/checks.mjs';
import { checkHostname, isPublicAddress, parsePublicUrl } from '../lib/net.mjs';
import { assertSupported, validate } from '../lib/schema.mjs';

const NOW = Date.parse('2026-12-28T03:00:00Z');
const FORM = 'https://www.example.co.jp/contact/';
const WELL_KNOWN = 'https://www.example.co.jp/.well-known/aqsc-declaration.json';
const example = () => JSON.parse(fs.readFileSync(new URL('../../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8'));

const page = (forms = '<form action="/contact/#sent" method="post"><input name="email" required><button>送信</button></form>') =>
  `<!doctype html><html><body><p><a href="/privacy/">個人情報の取り扱い</a></p>${forms}</body></html>`;

// 通信のかわりに、決めた応答を返す。
function fake(routes) {
  const calls = [];
  return {
    calls,
    async get(url) {
      calls.push(url);
      const route = routes[url];
      if (route === undefined) throw new Error('接続できません');
      if (route instanceof Error) throw route;
      const { status = 200, headers = {}, body = '' } = typeof route === 'string' ? { body: route } : route;
      return { url, status, headers, body: Buffer.from(body) };
    }
  };
}
const site = (overrides = {}, declaration = example()) =>
  fake({
    [WELL_KNOWN]: JSON.stringify(declaration),
    [FORM]: page(),
    'https://www.example.co.jp/privacy/': '<html>利用目的</html>',
    'http://www.example.co.jp/contact/': { status: 301, headers: { location: FORM } },
    ...overrides
  });

test('schema は検証器が扱える語だけで書かれている', () => {
  assert.doesNotThrow(() => assertSupported(schema));
  assert.throws(() => assertSupported({ type: 'string', format: 'uri' }), /未対応/);
});

test('見本の宣言は書式・日付とも通る', () => {
  assert.deepEqual(checkDeclaration(example(), { now: NOW, formUrl: FORM }), []);
});

test('宣言の不備を拾う', async t => {
  const cases = {
    '項目が欠けている': d => d.items.pop(),
    '同じ項目が2件ある': d => (d.items[7].id = 'I-01'),
    '不適合の項目がある': d => (d.items[2].status = 'nonconforming'),
    '未確認の項目がある': d => (d.items[2].status = 'unconfirmed'),
    '証跡がない': d => (d.items[4].evidence = []),
    '証跡の説明が短い': d => (d.items[4].evidence[0].summary = 'OK'),
    '有効期限が90日を超える': d => (d.valid_until = '2027-03-28'),
    '有効期限が切れている': d => ((d.issued_on = '2026-12-22'), (d.valid_until = '2026-12-27')),
    '宣言日が古い': d => ((d.issued_on = '2026-12-20'), (d.valid_until = '2027-03-19')),
    '宣言日が未来': d => (d.issued_on = '2026-12-30'),
    '確認日が宣言日より後': d => (d.items[0].checked_on = '2026-12-29'),
    '確認日が30日より前': d => (d.items[0].checked_on = '2026-11-27'),
    '実在しない日付': d => (d.items[0].checked_on = '2026-02-30'),
    '宣言の了承がない': d => (d.statement.first_party = false),
    '第三者審査と名乗る': d => (d.type = 'third-party-review'),
    'AQSC-II は扱わない': d => (d.category = 'AQSC-II'),
    '定義にない項目': d => (d.certified = true),
    'フォームがhttp': d => (d.object.form_url = 'http://www.example.co.jp/contact/'),
    '申請と違うURL': d => (d.object.form_url = 'https://www.example.co.jp/inquiry/'),
    '法人名にタグ': d => (d.declarant.legal_name = '<b>株式会社</b>'),
    '責任者がいない': d => delete d.signatory
  };
  for (const [name, mutate] of Object.entries(cases)) {
    await t.test(name, () => {
      const declaration = example();
      mutate(declaration);
      assert.notEqual(checkDeclaration(declaration, { now: NOW, formUrl: FORM }).length, 0);
    });
  }
});

test('有効期限は宣言日を含めて90日目まで', () => {
  const declaration = example();
  declaration.valid_until = '2027-03-27';
  assert.deepEqual(checkDeclaration(declaration, { now: NOW }), []);
});

test('フォームの送信先を読む', () => {
  const read = html => readForms(html, FORM).targets.map(target => target.url || (target.scripted ? 'script' : 'unreadable'));
  assert.deepEqual(read('<form>'), [FORM]);
  assert.deepEqual(read('<form action="">'), [FORM]);
  assert.deepEqual(read('<form action="/send">'), ['https://www.example.co.jp/send']);
  assert.deepEqual(read("<form class='a' action='http://old.example.co.jp/cgi'>"), ['http://old.example.co.jp/cgi']);
  assert.deepEqual(read('<form action=//forms.example.net/x>'), ['https://forms.example.net/x']);
  assert.deepEqual(read('<FORM ACTION="/a?x=1&amp;y=2">'), ['https://www.example.co.jp/a?x=1&y=2']);
  assert.deepEqual(read('<form data-action="http://ignored.example/" action="/ok">'), ['https://www.example.co.jp/ok']);
  assert.deepEqual(read('<form action="javascript:void(0)">'), ['script']);
  assert.deepEqual(read('<form action="/a"><button formaction="http://x.example/b">'), ['https://www.example.co.jp/a', 'http://x.example/b']);
  assert.deepEqual(read('<base href="https://cdn.example.net/dir/"><form action="post">'), ['https://cdn.example.net/dir/post']);
  // コメントやスクリプトの中は、表示されるフォームではない
  assert.equal(readForms('<!-- <form action="http://a.example/"> --><script>var s="<form action=http://b.example/>"</script>', FORM).count, 0);
});

test('案内へのリンクを探す', () => {
  assert.equal(linksTo(page(), FORM, 'https://www.example.co.jp/privacy/'), true);
  assert.equal(linksTo(page(), FORM, 'https://www.example.co.jp/privacy'), true);
  assert.equal(linksTo(page(), FORM, 'https://www.example.co.jp/terms/'), false);
});

test('公開のURLだけを受け付ける', () => {
  for (const bad of ['http://www.example.co.jp/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://intra.local/', 'https://www.example.co.jp:8443/', 'https://user:pass@www.example.co.jp/', 'https://169.254.169.254/latest/meta-data', 'ftp://www.example.co.jp/', 'javascript:alert(1)', 'https://example/']) {
    assert.throws(() => parsePublicUrl(bad), undefined, bad);
  }
  assert.equal(parsePublicUrl('https://WWW.Example.co.jp/contact/?a=1#top').href, 'https://www.example.co.jp/contact/?a=1');
  assert.equal(parsePublicUrl('https://日本語.jp/').hostname, 'xn--wgv71a119e.jp');
  assert.equal(checkHostname('a..b.jp') !== null, true);
});

test('公開アドレスの判定', () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:10.0.0.1', '2001:db8::1', 'ff02::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '203.0.114.1', '2606:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test('すべて通れば登録できる', async () => {
  const transport = site();
  const result = await verify(FORM, { transport, now: NOW });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.deepEqual(result.checks.map(check => `${check.id}:${check.result}`), ['M-01:pass', 'M-02:pass', 'M-03:pass', 'M-04:pass', 'M-05:pass']);
  assert.equal(result.entry.id, declarationId('www.example.co.jp', '2026-12-28'));
  assert.match(result.entry.id, /^SD-AQSC-I-20261228-[0-9a-f]{8}$/);
  assert.equal(result.entry.status, 'active');
  assert.equal(result.entry.tier, 'self-declaration');
  assert.equal(result.entry.declarant.verified, false);
  assert.equal(result.entry.declaration.sha256, sha256(JSON.stringify(example())));
  assert.deepEqual(result.entry.declared_only, ITEM_IDS.slice(2));
  // 責任者の氏名と証跡の要約は、登録簿には写さない
  assert.equal(JSON.stringify(result.entry).includes('見本 太郎'), false);
  assert.equal(JSON.stringify(result.entry).includes('承認済みの宛先一覧'), false);
  assert.ok(result.notes.some(note => note.includes('https:// へ転送')));
});

test('同じ入力には同じ結果を返す', async () => {
  const first = await verify(FORM, { transport: site(), now: NOW });
  const second = await verify(FORM, { transport: site(), now: NOW });
  assert.deepEqual(first.entry, second.entry);
});

test('登録できない場合', async t => {
  const cases = {
    '宣言ファイルがない': [{ [WELL_KNOWN]: { status: 404 } }, /宣言ファイルを取得できません/],
    '宣言ファイルが転送される': [{ [WELL_KNOWN]: { status: 302, headers: { location: 'https://evil.example/x.json' } } }, /宣言ファイルを取得できません/],
    '宣言ファイルがJSONでない': [{ [WELL_KNOWN]: '<html>404</html>' }, /JSONとして読めません/],
    '宣言ファイルに接続できない': [{ [WELL_KNOWN]: new Error('時間内に応答がありません') }, /時間内に応答がありません/],
    'フォームのページが404': [{ [FORM]: { status: 404 } }, /I-01.*404/],
    'フォームのページが別ホストへ転送': [{ [FORM]: { status: 301, headers: { location: 'https://other.example.com/contact/' } } }, /別のホスト/],
    'フォームのページがhttpへ転送': [{ [FORM]: { status: 302, headers: { location: 'http://www.example.co.jp/contact/' } } }, /HTTPSではない/],
    'フォームがない': [{ [FORM]: '<html><body>準備中</body></html>' }, /フォームが見つかりません/],
    '送信先がhttp': [{ [FORM]: page('<form action="http://www.example.co.jp/send.cgi">') }, /HTTPSではない送信先/],
    'ボタンの送信先がhttp': [{ [FORM]: page('<form action="/ok"><button formaction="http://www.example.co.jp/send.cgi">') }, /HTTPSではない送信先/],
    '送信先がmailto': [{ [FORM]: page('<form action="mailto:info@example.co.jp">') }, /HTTPSではない送信先/],
    '案内のページが404': [{ 'https://www.example.co.jp/privacy/': { status: 404 } }, /I-02.*404/]
  };
  for (const [name, [overrides, pattern]] of Object.entries(cases)) {
    await t.test(name, async () => {
      const result = await verify(FORM, { transport: site(overrides), now: NOW });
      assert.equal(result.ok, false);
      assert.equal(result.entry, undefined);
      assert.match(result.errors.join('\n'), pattern);
    });
  }
});

test('他人のホストの宣言では登録できない', async () => {
  // 申請したフォームのホストに宣言がなければ、別のホストに置いた宣言は使われない
  const transport = fake({ 'https://attacker.example.com/.well-known/aqsc-declaration.json': JSON.stringify(example()), [FORM]: page() });
  const result = await verify(FORM, { transport, now: NOW });
  assert.equal(result.ok, false);
  assert.deepEqual(transport.calls, [WELL_KNOWN]);
  // 自分のホストに置いた宣言で、他人のフォームを名乗ることもできない
  const other = await verify('https://attacker.example.com/form/', { transport, now: NOW });
  assert.equal(other.ok, false);
  assert.match(other.errors.join('\n'), /申請されたURL.*と一致しません/);
});

test('内部のアドレスは取得しに行かない', async () => {
  const transport = site();
  for (const url of ['https://169.254.169.254/', 'https://localhost/contact/', 'http://www.example.co.jp/contact/']) {
    const result = await verify(url, { transport, now: NOW });
    assert.equal(result.ok, false);
  }
  assert.deepEqual(transport.calls, []);
});

test('転送が同じホストのHTTPS内なら追う', async () => {
  const start = 'https://www.example.co.jp/contact';
  const declaration = example();
  declaration.object.form_url = start;
  const transport = site({ [start]: { status: 301, headers: { location: '/contact/' } } }, declaration);
  const result = await verify(start, { transport, now: NOW });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.match(result.checks[2].detail, /1回の転送後/);
});

test('スクリプトで送るフォームは、宣言によることを記録する', async () => {
  const result = await verify(FORM, { transport: site({ [FORM]: page('<form action="javascript:void(0)">') }), now: NOW });
  assert.equal(result.ok, true);
  assert.ok(result.notes.some(note => note.includes('スクリプトで送信するフォーム')));
});

test('相手のページの文字列は、切り詰めて記録する', async () => {
  const long = 'http://www.example.co.jp/' + 'a'.repeat(2000) + '\u0007\n@someone';
  const result = await verify(FORM, { transport: site({ [FORM]: page(`<form action="${long}">`) }), now: NOW });
  const detail = result.checks.at(-1).detail;
  assert.ok([...detail].length <= 301);
  assert.equal(/[\u0000-\u001f]/.test(detail), false);
});

test('検証器の基本', () => {
  assert.deepEqual(validate({ type: 'object', required: ['a'], additionalProperties: false, properties: { a: { type: 'string', minLength: 2 } } }, { a: 'xy' }), []);
  assert.equal(validate({ type: 'object', required: ['a'] }, {}).length, 1);
  assert.equal(validate({ type: 'array', maxItems: 1, items: { const: true } }, [true, true]).length, 1);
  assert.equal(validate({ enum: ['x'] }, 'y').length, 1);
  assert.equal(validate({ type: 'string', pattern: '^[0-9]+$' }, '12a').length, 1);
});
