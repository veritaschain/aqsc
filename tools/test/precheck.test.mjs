import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { observe, precheck, scopeFindings, verify } from '../lib/checks.mjs';

const NOW = Date.parse('2026-12-28T03:00:00Z');
const FORM = 'https://www.example.co.jp/contact/';
const WELL_KNOWN = 'https://www.example.co.jp/.well-known/aqsc-declaration.json';
const PRIVACY = 'https://www.example.co.jp/privacy/';
const example = () => JSON.parse(fs.readFileSync(new URL('../../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8'));
const page = (forms = '<form action="/contact/#sent" method="post"><input name="email" required><button>送信</button></form>') =>
  `<!doctype html><html><body><p><a href="/privacy/">個人情報の取り扱い</a></p>${forms}</body></html>`;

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
    [PRIVACY]: '<html>利用目的</html>',
    'http://www.example.co.jp/contact/': { status: 301, headers: { location: FORM } },
    ...overrides
  });
const marks = result => result.checks.map(check => `${check.id}:${check.result}`);

test('すべて通るときは、登録簿の検証と同じ結果になる', async () => {
  const pre = await precheck(FORM, { transport: site(), now: NOW });
  const reg = await verify(FORM, { transport: site(), now: NOW });
  assert.equal(pre.registrable, true, pre.errors.join('\n'));
  assert.deepEqual(pre.checks, reg.checks);
  assert.deepEqual(pre.notes, reg.notes);
  assert.deepEqual(pre.errors, []);
  assert.deepEqual(pre.notice, { url: PRIVACY, from: 'declaration' });
  assert.equal(pre.declaration.legal_name, example().declarant.legal_name);
  assert.equal(pre.rules_version, '0.2');
});

test('登録できるかどうかの結論は、登録簿の検証と必ず一致する', async t => {
  const missing = example();
  missing.items.pop();
  const own = example();
  own.object.purpose_notice_url = FORM;
  const cases = {
    'そのまま': [{}],
    '宣言ファイルがない': [{ [WELL_KNOWN]: { status: 404 } }],
    '宣言ファイルがJSONでない': [{ [WELL_KNOWN]: '<html>404</html>' }],
    '宣言ファイルがJSONだが中身が違う': [{ [WELL_KNOWN]: '"hello"' }],
    '宣言ファイルに接続できない': [{ [WELL_KNOWN]: new Error('時間内に応答がありません') }],
    '宣言の項目が足りない': [{}, missing],
    'フォームのページが404': [{ [FORM]: { status: 404 } }],
    'フォームのページに接続できない': [{ [FORM]: new Error('接続が途中で切れました') }],
    'フォームのページが別ホストへ転送': [{ [FORM]: { status: 301, headers: { location: 'https://other.example.com/contact/' } } }],
    'フォームがない': [{ [FORM]: '<html><body>準備中</body></html>' }],
    '送信先がhttp': [{ [FORM]: page('<form action="http://www.example.co.jp/send.cgi">') }],
    'スクリプトで送信': [{ [FORM]: page('<form action="javascript:void(0)">') }],
    '案内のページが404': [{ [PRIVACY]: { status: 404 } }],
    '案内に接続できない': [{ [PRIVACY]: new Error('時間内に応答がありません') }],
    'フォームのページ自体が案内': [{}, own],
    'httpで接続できない': [{ 'http://www.example.co.jp/contact/': new Error('接続できません') }]
  };
  for (const [name, [overrides, declaration]] of Object.entries(cases)) {
    await t.test(name, async () => {
      const pre = await precheck(FORM, { transport: site(overrides, declaration), now: NOW, noticeUrl: PRIVACY });
      const reg = await verify(FORM, { transport: site(overrides, declaration), now: NOW });
      assert.equal(pre.registrable, reg.ok);
      assert.equal(pre.checks.length, 5);
      assert.deepEqual(pre.checks.map(check => check.id), ['M-01', 'M-02', 'M-03', 'M-04', 'M-05']);
      // 登録簿が止まった理由は、登録前チェックの結果にも必ず入っている
      for (const error of reg.errors) assert.ok(pre.errors.includes(error), error);
      // 登録簿が記録した検査は、同じ内容で入っている
      for (const check of reg.checks) assert.deepEqual(pre.checks.find(item => item.id === check.id), check);
    });
  }
});

test('宣言ファイルがなくても、残りの検査を最後まで進める', async () => {
  const transport = site({ [WELL_KNOWN]: { status: 404 } });
  const result = await precheck(FORM, { transport, now: NOW });
  assert.equal(result.registrable, false);
  assert.deepEqual(marks(result), ['M-01:fail', 'M-02:skip', 'M-03:pass', 'M-04:pass', 'M-05:skip']);
  assert.match(result.errors.join('\n'), /宣言ファイルを取得できません/);
  assert.equal(result.errors.length, 1);
  assert.equal(result.notice, null);
  assert.equal(result.declaration, null);
  assert.deepEqual(result.observed.noticeLinks, [PRIVACY]);
  assert.ok(!transport.calls.includes(PRIVACY));
});

test('宣言ファイルがないときは、入力された案内のURLを参考として確かめる', async () => {
  const result = await precheck(FORM, { transport: site({ [WELL_KNOWN]: { status: 404 } }), now: NOW, noticeUrl: PRIVACY });
  assert.deepEqual(marks(result), ['M-01:fail', 'M-02:skip', 'M-03:pass', 'M-04:pass', 'M-05:pass']);
  assert.match(result.checks[4].detail, /^入力されたURLで確かめました。/);
  assert.deepEqual(result.notice, { url: PRIVACY, from: 'input' });
  assert.equal(result.registrable, false);
  const broken = await precheck(FORM, { transport: site({ [WELL_KNOWN]: { status: 404 } }), now: NOW, noticeUrl: 'http://192.168.0.1/privacy' });
  assert.equal(broken.checks[4].result, 'skip');
  assert.ok(broken.notes.some(note => note.includes('入力された案内のURLは使えません')));
});

test('宣言ファイルがあるときは、入力された案内のURLを使わない', async () => {
  const transport = site();
  const result = await precheck(FORM, { transport, now: NOW, noticeUrl: 'https://elsewhere.example.com/privacy' });
  assert.equal(result.notice.from, 'declaration');
  assert.ok(!transport.calls.some(url => url.includes('elsewhere.example.com')));
});

test('フォームのページを取得できないときは、送信先を未検査とする', async () => {
  const result = await precheck(FORM, { transport: site({ [FORM]: { status: 503 } }), now: NOW });
  assert.deepEqual(marks(result), ['M-01:pass', 'M-02:pass', 'M-03:fail', 'M-04:skip', 'M-05:pass']);
  assert.equal(result.observed, null);
  assert.deepEqual(result.scope, []);
});

test('受け付けないURLでは、通信しない', async () => {
  const transport = site();
  for (const url of ['https://169.254.169.254/', 'https://localhost/contact/', 'http://www.example.co.jp/contact/', 'https://user:pass@www.example.co.jp/', 'javascript:alert(1)', '']) {
    const result = await precheck(url, { transport, now: NOW });
    assert.equal(result.registrable, false);
    assert.match(result.errors[0], /^フォームのURL: /);
    assert.deepEqual(result.checks, []);
  }
  assert.deepEqual(transport.calls, []);
});

test('入力欄を読み取る', () => {
  const html = `<html><body>
    <form role="search" action="/"><input type="search" name="s" required></form>
    <form action="/send" method="post">
      <input type="hidden" name="token" value="x"><input name="company" required><input type="email" name="email" aria-required="true">
      <input type="tel" name="tel"><select name="kind"><option>a</option></select><textarea name="note"></textarea>
      <input type="checkbox" name="agree" required=""><input type="submit" value="送信">
    </form>
    <!-- <form><input type="file" name="hidden-in-comment"></form> -->
    <a href="/privacy/#top">個人情報保護方針</a><a href="https://group.example.com/policy">利用目的について</a><a href="/about">会社概要</a>
  </body></html>`;
  const seen = observe(html, FORM);
  assert.equal(seen.formCount, 2);
  assert.equal(seen.forms[0].kind, 'search');
  assert.equal(seen.forms[1].kind, 'form');
  assert.deepEqual(seen.forms[1].fields.filter(field => field.required).map(field => field.name), ['company', 'email', 'agree']);
  assert.deepEqual(seen.forms[1].fields.map(field => field.type), ['text', 'email', 'tel', 'select', 'textarea', 'checkbox']);
  assert.deepEqual(seen.noticeLinks, [PRIVACY, 'https://group.example.com/policy']);
  assert.equal(seen.fileInputs + seen.passwordInputs + seen.cardInputs, 0);
  assert.deepEqual(scopeFindings(seen), []);
});

test('対象外に当たりそうな作りを拾う', () => {
  const ids = html => scopeFindings(observe(html, FORM)).map(item => item.id);
  assert.deepEqual(ids('<form action="/x"><input name="a"><input type="file" name="doc"></form>'), ['S-02']);
  assert.deepEqual(ids('<form action="/login"><input name="id"><input type="password" name="pw"></form>'), ['S-03']);
  assert.deepEqual(ids('<form action="/pay"><input name="n" autocomplete="cc-number"><input name="cvc"></form>'), ['S-04']);
  assert.deepEqual(ids('<p>お問い合わせ</p><iframe src="https://docs.google.com/forms/d/e/x/viewform"></iframe>'), ['S-01']);
  assert.deepEqual(ids('<form action="/x"><input name="a"></form><iframe src="https://form.run/@example"></iframe>'), ['S-05']);
  assert.deepEqual(ids('<div id="app"></div>'), ['S-01']);
  // 動画や地図の埋め込みは、フォームの埋め込みとして数えない
  assert.deepEqual(ids('<form action="/x"><input name="a"></form><iframe src="https://www.youtube.com/embed/x"></iframe>'), []);
});

test('ページから読んだ文字列は、切り詰めて返す', () => {
  const seen = observe(`<form action="/${'a'.repeat(900)}"><input name="${'n'.repeat(500)}\u0007x" required></form>`, FORM);
  assert.ok([...seen.forms[0].action].length <= 201);
  assert.ok([...seen.forms[0].fields[0].name].length <= 41);
  assert.equal(/[\u0000-\u001f]/.test(JSON.stringify(seen).replace(/\\u0007/g, '\u0007')), false);
  const many = observe('<form action="/x">' + '<input name="f">'.repeat(500) + '</form>'.repeat(1) + '<form></form>'.repeat(30), FORM);
  assert.equal(many.forms.length, 8);
  assert.equal(many.formCount, 31);
  assert.equal(many.forms[0].fields.length, 60);
});

test('検証の中心部分は、Node.js だけの機能を使わない', () => {
  // core.mjs と schema.mjs は、Workers やブラウザにそのまま持っていく
  for (const file of ['core.mjs', 'schema.mjs']) {
    const source = fs.readFileSync(new URL(`../lib/${file}`, import.meta.url), 'utf8');
    assert.equal(/from\s+['"]node:|require\(|\bprocess\.|\bBuffer\b/.test(source), false, file);
    const imports = [...source.matchAll(/^import .* from '(.+)';$/gm)].map(match => match[1]);
    assert.deepEqual(imports, file === 'core.mjs' ? ['./schema.mjs'] : []);
  }
});
