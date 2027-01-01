import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../src/worker.mjs';
import { privateAddress, allow } from '../src/net.mjs';
import { REGISTRATION_OPEN } from '../src/service.mjs';

const example = JSON.parse(readFileSync(new URL('../../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-29T03:00:00Z');
const ORIGIN = 'https://aqsc.test';
const form = new URL(example.object.form_url);
const notice = new URL(example.object.purpose_notice_url);

// A stand-in for the internet: DNS over HTTPS, the checked site, and the registry on GitHub.
function internet({ pages = {}, dns = {}, index, log = [] } = {}) {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
    log.push(url.href);
    if (url.hostname === 'cloudflare-dns.com') {
      const address = dns[url.searchParams.get('name')];
      return Response.json({ Answer: address && url.searchParams.get('type') === 'A' ? [{ type: 1, data: address }] : [] });
    }
    if (url.hostname === 'raw.githubusercontent.com') {
      return index === undefined ? new Response('no', { status: 500 }) : Response.json(index);
    }
    assert.equal(init?.redirect, 'manual', 'the checked site is read without following redirects');
    const page = pages[url.href];
    if (!page) return new Response('not found', { status: 404 });
    return new Response(page.body ?? '', { status: page.status ?? 200, headers: page.headers ?? { 'content-type': 'text/html; charset=utf-8' } });
  };
}
const formPage = `<html><body><form method="post" action="https://${form.host}/send"><input name="name" required><input type="email" name="email" required><textarea name="message"></textarea></form><a href="${notice.href}">個人情報の取扱い</a></body></html>`;
const conformingSite = (declaration = example) => ({
  dns: { [form.hostname]: '203.0.114.10', [notice.hostname]: '203.0.114.10' },
  pages: {
    [`https://${form.host}/.well-known/aqsc-declaration.json`]: { body: JSON.stringify(declaration), headers: { 'content-type': 'application/json' } },
    [form.href]: { body: formPage },
    [notice.href]: { body: '<html><body><h1>個人情報の取扱い</h1><p>お問い合わせへの回答のために利用します。</p></body></html>' }
  }
});
const app = net => createApp({ now: () => NOW, ...net });
const call = (a, path, init) => a.fetch(new Request(ORIGIN + path, init));
const post = (a, path, data) => call(a, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

test('基準: 区分を選べ、知らない区分は400', async () => {
  const a = app({ fetch: internet() });
  let r = await call(a, '/api/v1/criteria');
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).categories.map(c => [c.id, c.items.length]), [['AQSC-I', 8], ['AQSC-II', 7]]);
  r = await call(a, '/api/v1/criteria?category=AQSC-I');
  assert.equal((await r.json()).categories[0].items[0].id, 'I-01');
  r = await call(a, '/api/v1/criteria?category=III');
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, 'unknown_category');
});

test('登録前チェック: 宣言ファイルがあり5件とも通れば registrable', async () => {
  const log = [];
  const a = app({ fetch: internet({ ...conformingSite(), log }) });
  const r = await call(a, '/api/v1/precheck?form_url=' + encodeURIComponent(form.href));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const result = await r.json();
  assert.deepEqual(result.checks.map(c => [c.id, c.result]), [['M-01', 'pass'], ['M-02', 'pass'], ['M-03', 'pass'], ['M-04', 'pass'], ['M-05', 'pass']], JSON.stringify(result.errors));
  assert.equal(result.registrable, true);
  assert.match(result.summary, /登録できる状態/);
  assert.equal(result.registration_open, REGISTRATION_OPEN);
  assert.ok(result.disclaimer.includes('審査・認証・保証ではありません'));
  assert.ok(log.every(u => !u.includes('/send')), 'the form is never submitted');
});

test('登録前チェック: 宣言ファイルがなければ M-01 で止まり、POST でも同じ', async () => {
  const site = conformingSite();
  delete site.pages[`https://${form.host}/.well-known/aqsc-declaration.json`];
  const a = app({ fetch: internet(site) });
  const r = await post(a, '/api/v1/precheck', { form_url: form.href, notice_url: notice.href });
  const result = await r.json();
  assert.equal(result.registrable, false);
  assert.equal(result.checks[0].id, 'M-01');
  assert.equal(result.checks[0].result, 'fail');
  assert.match(result.summary, /^M-01/);
  assert.equal(result.checks.find(c => c.id === 'M-04').result, 'pass');
});

test('登録前チェック: 入力の不備、公開されていないアドレス、http は確認しない', async () => {
  const log = [];
  const a = app({ fetch: internet({ dns: { 'intranet.example.co.jp': '10.0.0.5' }, log }) });
  let r = await call(a, '/api/v1/precheck');
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, 'missing_form_url');
  r = await call(a, '/api/v1/precheck?form_url=' + encodeURIComponent('http://example.co.jp/contact'));
  let result = await r.json();
  assert.equal(result.registrable, false);
  assert.match(result.errors[0], /https:\/\//);
  r = await call(a, '/api/v1/precheck?form_url=' + encodeURIComponent('https://intranet.example.co.jp/contact'));
  result = await r.json();
  assert.equal(result.registrable, false);
  assert.ok(JSON.stringify(result).includes('公開されていないアドレス'));
  assert.ok(log.every(u => !u.startsWith('https://intranet.example.co.jp')), 'nothing is requested from a private address');
  r = await call(a, '/api/v1/precheck?form_url=' + encodeURIComponent('https://127.0.0.1/contact'));
  assert.equal((await r.json()).registrable, false);
});

test('登録前チェック: 回数の上限で429', async () => {
  const store = new Map();
  const cache = { match: async request => (store.has(request.url) ? new Response(store.get(request.url)) : undefined), put: async (request, response) => void store.set(request.url, await response.text()) };
  const a = app({ fetch: internet(conformingSite()), cache });
  const go = () => call(a, '/api/v1/precheck?form_url=' + encodeURIComponent(form.href));
  for (let i = 0; i < 12; i++) assert.equal((await go()).status, 200);
  const r = await go();
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '60');
  assert.equal((await r.json()).error.code, 'rate_limited');
  assert.equal(await allow(undefined, 'x', 1), true);
});

test('宣言ファイルの確認: 見本は通り、日付の不備は problems に出る', async () => {
  const a = app({ fetch: internet() });
  let r = await post(a, '/api/v1/declarations/validate', { declaration: example, form_url: example.object.form_url });
  assert.deepEqual([(await r.clone().json()).valid, (await r.json()).problems], [true, []]);
  r = await post(a, '/api/v1/declarations/validate', { declaration: JSON.stringify({ ...example, valid_until: '2028-01-01' }) });
  let result = await r.json();
  assert.equal(result.valid, false);
  assert.ok(result.problems.length >= 1);
  r = await post(a, '/api/v1/declarations/validate', { declaration: '{' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, 'invalid_json');
  r = await call(a, '/api/v1/declarations/validate');
  assert.equal(r.status, 405);
  r = await call(a, '/api/v1/declarations/validate', { method: 'POST', body: 'x' });
  assert.equal(r.status, 415);
});

test('宣言の一式: 規程の数値と見本。Schema は求めたときだけ', async () => {
  const a = app({ fetch: internet() });
  let kit = await (await call(a, '/api/v1/declaration-kit')).json();
  assert.deepEqual([kit.valid_days, kit.register_within_days, kit.evidence_within_days, kit.well_known_path], [90, 7, 30, '/.well-known/aqsc-declaration.json']);
  assert.equal(kit.schema, undefined);
  assert.equal(kit.example.category, 'AQSC-I');
  assert.equal(kit.registration.open, REGISTRATION_OPEN);
  kit = await (await call(a, '/api/v1/declaration-kit?include_schema=true')).json();
  assert.equal(typeof kit.schema, 'object');
});

test('登録簿: 番号とホスト名で照会、該当なしは404、読めなければ503', async () => {
  const entry = { id: 'SD-AQSC-I-20270105-1a2b3c4d', host: 'example.co.jp', status: 'active', valid_until: '2027-04-04' };
  const index = { notice: 'n', checked_at: '2027-01-05T00:00:00.000Z', declarations: [entry, { ...entry, id: 'SD-AQSC-I-20270106-00000000', host: 'other.example.jp' }] };
  const a = app({ fetch: internet({ index }) });
  let r = await (await call(a, '/api/v1/registrations')).json();
  assert.deepEqual([r.total, r.count, r.has_more], [2, 2, false]);
  r = await (await call(a, '/api/v1/registrations?host=https://Example.co.jp/contact')).json();
  assert.equal(r.registrations[0].id, entry.id);
  assert.ok(r.registrations[0].record_url.endsWith('/registry/declarations/example.co.jp.json'));
  r = await (await call(a, '/api/v1/registrations?limit=1')).json();
  assert.deepEqual([r.count, r.has_more, r.next_offset], [1, true, 1]);
  r = await call(a, '/api/v1/registrations/' + entry.id);
  assert.equal((await r.json()).registration.status, 'active');
  assert.equal((await call(a, '/api/v1/registrations/SD-AQSC-I-20270101-ffffffff')).status, 404);
  assert.equal((await call(a, '/api/v1/registrations/abc')).status, 400);
  assert.equal((await call(app({ fetch: internet() }), '/api/v1/registrations')).status, 503);
});

test('案内、仕様、CORS、知らないパス', async () => {
  const a = app({ fetch: internet() });
  let r = await call(a, '/');
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.ok((await r.text()).includes(ORIGIN + '/mcp'));
  const spec = await (await call(a, '/openapi.json')).json();
  assert.equal(spec.openapi, '3.1.0');
  assert.equal(spec.servers[0].url, ORIGIN);
  r = await call(a, '/api/v1/precheck', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.equal((await call(a, '/nothing')).status, 404);
  assert.equal((await call(a, '/api/v1/nothing')).status, 404);
  assert.equal((await (await call(a, '/health')).json()).ok, true);
});

test('公開されていないアドレスの判定', () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '192.0.2.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2001:db8::1', 'not-an-ip']) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.0.78.9', '100.128.0.1', '198.20.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(privateAddress(ip), false, ip);
});

test('MCP: 公式クライアントから5つの道具を呼べる', async () => {
  const a = app({ fetch: internet({ ...conformingSite(), index: { notice: 'n', checked_at: 'c', declarations: [] } }) });
  const client = new Client({ name: 'aqsc-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(ORIGIN + '/mcp'), { fetch: (input, init) => a.fetch(new Request(input, init)) }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['aqsc_get_criteria', 'aqsc_get_declaration_kit', 'aqsc_lookup_registrations', 'aqsc_precheck_form', 'aqsc_validate_declaration']);
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.ok(t.description.length > 40 && t.inputSchema.type === 'object', t.name);
  }
  let r = await client.callTool({ name: 'aqsc_get_criteria', arguments: { category: 'AQSC-I' } });
  assert.ok(!r.isError);
  assert.equal(r.structuredContent.categories[0].items.length, 8);
  assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  r = await client.callTool({ name: 'aqsc_precheck_form', arguments: { form_url: form.href } });
  assert.equal(r.structuredContent.registrable, true, r.content[0].text.slice(0, 400));
  r = await client.callTool({ name: 'aqsc_validate_declaration', arguments: { declaration: example } });
  assert.equal(r.structuredContent.valid, true);
  r = await client.callTool({ name: 'aqsc_get_declaration_kit', arguments: {} });
  assert.equal(r.structuredContent.schema, undefined);
  r = await client.callTool({ name: 'aqsc_lookup_registrations', arguments: { host: 'example.co.jp' } });
  assert.equal(r.structuredContent.total, 0);
  r = await client.callTool({ name: 'aqsc_lookup_registrations', arguments: { id: 'abc' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /登録番号/);
  r = await client.callTool({ name: 'aqsc_precheck_form', arguments: { form_url: 'x' } });
  assert.equal(r.isError, true, 'arguments that fail the schema come back as a tool error');
  await client.close();
});

test('MCP: GET は405、CORS の事前確認に答える', async () => {
  const a = app({ fetch: internet() });
  assert.equal((await call(a, '/mcp', { headers: { accept: 'text/event-stream' } })).status, 405);
  const r = await call(a, '/mcp', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-headers'), '*');
});

test('Workers 向けにまとめられ、Node 専用の部品を含まない', async () => {
  const out = await build({ entryPoints: [new URL('../src/worker.mjs', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], target: 'es2022', write: false, logLevel: 'silent' });
  const code = out.outputFiles[0].text;
  assert.ok(!/from\s*["']node:|require\(["']node:/.test(code), 'no node: imports');
  assert.ok(!/new Function\(|\beval\(/.test(code), 'no code generation at run time (not allowed on Workers)');
  assert.ok(code.length < 1_500_000);
});
