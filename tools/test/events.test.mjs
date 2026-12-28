import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-events-'));
process.env.AQSC_REGISTRY_DIR = dir;
process.env.GITHUB_REPOSITORY = 'veritaschain/aqsc';
delete process.env.GITHUB_SHA;
delete process.env.GITHUB_OUTPUT;
const { run } = await import('../register.mjs');
const { maintain } = await import('../maintain.mjs');
const { operate } = await import('../operate.mjs');
const { attach } = await import('../attach-bundle.mjs');
const { auditAll, readChain, resetRun, writeRunFiles } = await import('../lib/events.mjs');
const { checkDeclaration, EMPTY_SHA256 } = await import('../lib/checks.mjs');
const { readEntry, writeEntry } = await import('../lib/registry.mjs');

const NOW = Date.parse('2026-12-28T03:00:00Z');
const DAY = 86_400_000;
const HOST = 'www.example.co.jp';
const FORM = `https://${HOST}/contact/`;
const WELL_KNOWN = `https://${HOST}/.well-known/aqsc-declaration.json`;
const tools = fileURLToPath(new URL('..', import.meta.url));
const example = () => JSON.parse(fs.readFileSync(new URL('../../self-declaration/examples/aqsc-declaration.example.json', import.meta.url), 'utf8'));
const html = '<html><body><a href="/privacy/">利用目的</a><form action="/contact/" method="post"></form></body></html>';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function site(declaration = example(), overrides = {}) {
  const routes = { [WELL_KNOWN]: JSON.stringify(declaration), [FORM]: html, [`https://${HOST}/privacy/`]: 'ok', ...overrides };
  return {
    async get(url) {
      const route = routes[url];
      if (route === undefined) throw new Error('接続できません');
      const { status = 200, headers = {}, body = '' } = typeof route === 'string' ? { body: route } : route;
      return { url, status, headers, body: Buffer.from(body) };
    }
  };
}
const issue = `### 問い合わせフォームのURL\n\n${FORM}\n\n### 確認事項\n\n- [X] a\n- [X] b\n- [X] c\n`;
const register = (now = NOW, declaration) => run({ body: issue, now, transport: site(declaration) });
const events = id => readChain(id).map(item => path.basename(item.file));
const clean = () => assert.deepEqual(auditAll().problems, []);

test('証跡のハッシュ値は必須で、中身のないファイルの値は受け付けない', () => {
  const missing = example();
  delete missing.items[3].evidence[0].sha256;
  assert.match(checkDeclaration(missing, { now: NOW }).join('\n'), /sha256: 必須/);
  const empty = example();
  empty.items[3].evidence[0].sha256 = EMPTY_SHA256;
  assert.match(checkDeclaration(empty, { now: NOW }).join('\n'), /I-04: 中身のないファイル/);
  const malformed = example();
  malformed.items[3].evidence[0].sha256 = 'ABC';
  assert.notEqual(checkDeclaration(malformed, { now: NOW }).length, 0);
  const old = example();
  old.aqsc_declaration = '0.1';
  assert.notEqual(checkDeclaration(old, { now: NOW }).length, 0);
});

let id;
test('登録すると、最初の記録ができる', async () => {
  resetRun();
  const outcome = await register();
  assert.equal(outcome.ok, true, outcome.comment);
  id = outcome.entry.id;
  assert.deepEqual(events(id), ['0001-registered.json']);
  const [first] = readChain(id);
  assert.equal(first.record.prev, null);
  assert.equal(first.record.status, 'active');
  assert.equal(first.record.registration.declaration.sha256, readEntry(HOST).declaration.sha256);
  assert.equal(first.record.registration.evidence_files, 13);
  assert.equal(first.record.registration.rules_version, '0.2');
  assert.deepEqual(readEntry(HOST).log.head, { seq: 1, event: 'registered', sha256: first.sha256 });
  assert.equal(readEntry(HOST).log.attested, false);
  assert.match(outcome.comment, new RegExp(first.sha256));
  clean();
});

test('透明性ログに渡す一覧は、記録のハッシュ値と番号だけ（ホスト名を含まない）', () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-run-'));
  assert.equal(writeRunFiles(run), 1);
  const subjects = fs.readFileSync(path.join(run, 'subjects.txt'), 'utf8');
  assert.equal(subjects, `${readChain(id)[0].sha256}  ${id}/0001-registered.json\n`);
  assert.equal(subjects.includes('example'), false);
  // 証明を記録の隣に置くと、登録簿に「証明あり」と出る
  const bundle = path.join(run, 'bundle.json');
  fs.writeFileSync(bundle, '{"mediaType":"application/vnd.dev.sigstore.bundle.v0.3+json"}');
  assert.equal(attach({ bundle, runDir: run }), 1);
  assert.equal(readChain(id)[0].attested, true);
  assert.equal(readEntry(HOST).log.attested, true);
  assert.equal(auditAll().unattested, 0);
  assert.throws(() => attach({ bundle, runDir: run })); // 置いた証明は上書きしない
  clean();
});

test('状態が変わるたびに記録が鎖でつながる', async () => {
  const changed = example();
  changed.signatory.title = '代表取締役';
  await maintain({ now: NOW + DAY, transport: site(changed) });
  await maintain({ now: NOW + 2 * DAY, transport: site() });
  await maintain({ now: NOW + 3 * DAY, transport: site() }); // 変化なし：記録は増えない
  assert.deepEqual(events(id), ['0001-registered.json', '0002-suspended.json', '0003-reactivated.json']);
  const chain = readChain(id);
  assert.equal(chain[1].record.reason, 'declaration_changed');
  assert.equal(chain[1].record.prev, chain[0].sha256);
  assert.equal(chain[2].record.prev, chain[1].sha256);
  assert.equal(readEntry(HOST).log.head.seq, 3);
  assert.equal(readEntry(HOST).log.attested, false);
  clean();
});

test('記録や登録簿を書き換えると、点検で見つかる', () => {
  const chain = readChain(id);
  const keep = file => [file, fs.readFileSync(file)];
  const restore = ([file, bytes]) => fs.writeFileSync(file, bytes);

  // 途中の記録を書き換える（停止の理由を消す）
  let saved = keep(chain[1].file);
  fs.writeFileSync(chain[1].file, fs.readFileSync(chain[1].file, 'utf8').replace('declaration_changed', 'declaration_unreachable'));
  assert.match(auditAll().problems.join('\n'), /0003-reactivated\.json: 直前の記録のハッシュ値と合いません/);
  restore(saved);

  // 途中の記録を消す
  saved = keep(chain[1].file);
  fs.unlinkSync(chain[1].file);
  assert.match(auditAll().problems.join('\n'), /通し番号が連続していません/);
  restore(saved);

  // 最新の記録を消して、なかったことにする
  saved = keep(chain[2].file);
  fs.unlinkSync(chain[2].file);
  assert.match(auditAll().problems.join('\n'), /状態（active）が最後の記録（suspended）と合いません/);
  restore(saved);

  // 登録簿の状態だけを書き換える
  const entry = readEntry(HOST);
  writeEntry({ ...entry, status: 'expired' });
  assert.match(auditAll().problems.join('\n'), /状態（expired）が最後の記録（active）と合いません/);
  // 登録簿の宣言のハッシュ値や期限を書き換える
  writeEntry({ ...entry, valid_until: '2027-12-31', declaration: { ...entry.declaration, sha256: 'f'.repeat(64) } });
  const text = auditAll().problems.join('\n');
  assert.match(text, /宣言ファイルのハッシュ値が、登録時の記録と合いません/);
  assert.match(text, /valid_until が、登録時の記録と合いません/);
  writeEntry(entry);

  // 登録簿から丸ごと消す
  const file = path.join(dir, 'declarations', `${HOST}.json`);
  saved = keep(file);
  fs.unlinkSync(file);
  assert.match(auditAll().problems.join('\n'), /現在の登録簿に載っていません/);
  restore(saved);
  clean();
});

test('運営が停止した登録は、申請し直しても戻らない', async () => {
  operate({ host: HOST, action: 'suspend', reason: 'false_declaration', actor: 'veritaschain', now: NOW + 4 * DAY });
  const stopped = readChain(id).at(-1).record;
  assert.equal(stopped.event, 'suspended');
  assert.equal(stopped.reason, 'manual:false_declaration');
  assert.equal(stopped.actor, 'veritaschain');
  const refused = await register(NOW + 4 * DAY);
  assert.equal(refused.ok, false);
  assert.match(refused.comment, /運営が停止しています/);
  await maintain({ now: NOW + 5 * DAY, transport: site() }); // 毎日の確認でも戻らない
  assert.equal(readEntry(HOST).status, 'suspended');
  operate({ host: HOST, action: 'lift', reason: 'other', actor: 'veritaschain', now: NOW + 5 * DAY });
  assert.equal(readEntry(HOST).status, 'active');
  assert.equal(readChain(id).at(-1).record.event, 'reactivated');
  clean();
});

test('抹消した登録は、再申請を許可するまで登録できない', async () => {
  operate({ host: HOST, action: 'revoke', reason: 'display_violation', actor: 'veritaschain', now: NOW + 5 * DAY });
  assert.equal(readEntry(HOST).status, 'revoked');
  assert.match(fs.readFileSync(path.join(dir, 'badges', `${HOST}.svg`), 'utf8'), /抹消（無効）/);
  assert.match((await register(NOW + 5 * DAY)).comment, /運営が抹消しています/);
  await maintain({ now: NOW + 6 * DAY, transport: site() });
  assert.equal(readEntry(HOST).status, 'revoked');
  clean();
  operate({ host: HOST, action: 'allow-reapply', reason: 'other', actor: 'veritaschain', now: NOW + 6 * DAY });
  assert.equal(readChain(id).at(-1).record.status, 'revoked');
  const again = await register(NOW + 6 * DAY);
  assert.equal(again.ok, true, again.comment);
  assert.equal(readEntry(HOST).reapply_allowed, undefined);
  assert.deepEqual(events(id).slice(-3), ['0006-revoked.json', '0007-reapply_allowed.json', '0008-registered.json']);
  clean();
});

test('運営の操作は、決まった区分と操作者がなければ受け付けない', () => {
  const base = { host: HOST, action: 'suspend', reason: 'other', actor: 'veritaschain', now: NOW + 6 * DAY };
  assert.throws(() => operate({ ...base, reason: 'なんとなく' }), /理由の区分/);
  assert.throws(() => operate({ ...base, actor: '' }), /操作した人/);
  assert.throws(() => operate({ ...base, action: 'delete' }), /操作は/);
  assert.throws(() => operate({ ...base, host: 'unknown.example.com' }), /登録がありません/);
  assert.throws(() => operate({ ...base, action: 'lift' }), /運営が停止した登録ではありません/);
  assert.equal(readChain(id).length, 8);
});

test('更新すると、前の登録番号の鎖は「置き換え」で終わる', async () => {
  const renewed = example();
  renewed.issued_on = '2027-01-05';
  renewed.valid_until = '2027-04-04';
  for (const item of renewed.items) item.checked_on = '2027-01-05';
  const outcome = await register(Date.parse('2027-01-05T03:00:00Z'), renewed);
  assert.equal(outcome.ok, true, outcome.comment);
  assert.notEqual(outcome.entry.id, id);
  assert.equal(outcome.entry.previous_id, id);
  const last = readChain(id).at(-1).record;
  assert.equal(last.event, 'superseded');
  assert.equal(last.superseded_by, outcome.entry.id);
  assert.deepEqual(events(outcome.entry.id), ['0001-registered.json']);
  const report = auditAll();
  assert.deepEqual(report.problems, []);
  assert.equal(report.registrations, 2);
  assert.equal(report.events, 10);
});

test('期限切れのあとに登録し直しても、前の番号の行き先をたどれる', async () => {
  const current = readEntry(HOST);
  await maintain({ now: Date.parse('2027-04-05T01:00:00Z'), transport: site() });
  assert.equal(readEntry(HOST).status, 'expired');
  const next = example();
  next.issued_on = '2027-04-06';
  next.valid_until = '2027-07-04';
  for (const item of next.items) item.checked_on = '2027-04-06';
  const outcome = await register(Date.parse('2027-04-06T03:00:00Z'), next);
  assert.equal(outcome.ok, true, outcome.comment);
  assert.deepEqual(events(current.id), ['0001-registered.json', '0002-expired.json', '0003-superseded.json']);
  assert.equal(readChain(current.id).at(-1).record.superseded_by, outcome.entry.id);
  clean();

  // 抹消した登録を、登録簿から黙って消すと見つかる
  operate({ host: HOST, action: 'revoke', reason: 'false_declaration', actor: 'veritaschain', now: Date.parse('2027-04-07T03:00:00Z') });
  clean();
  const file = path.join(dir, 'declarations', `${HOST}.json`);
  const bytes = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert.match(auditAll().problems.join('\n'), /記録は「revoked」で終わっているのに、現在の登録簿に載っていません/);
  fs.writeFileSync(file, bytes);
  clean();
});

test('点検と証明の検証を、コマンドから実行できる', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-bin-'));
  const log = path.join(bin, 'calls.txt');
  const fakeGh = code => {
    fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${log}"\necho "no attestations found" >&2\nexit ${code}\n`, { mode: 0o755 });
  };
  const audit = (...args) => spawnSync(process.execPath, [path.join(tools, 'audit.mjs'), ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });

  const plain = audit();
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  assert.match(plain.stdout, /登録番号 3件、記録 14件（うち透明性ログの証明がないもの 13件）/);
  assert.match(plain.stdout, /食い違いはありません/);

  fakeGh(0);
  const verified = audit('--verify');
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  assert.match(verified.stdout, new RegExp(`検証できました  ${id}/0001-registered.json`));
  const call = fs.readFileSync(log, 'utf8').trim();
  assert.match(call, /^attestation verify .*0001-registered\.json --repo veritaschain\/aqsc --signer-repo veritaschain\/aqsc --bundle .*0001-registered\.sigstore\.json$/);

  fakeGh(1);
  const failed = audit('--verify');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /証明を検証できません（no attestations found）/);
});

test('自己点検は、本物の登録簿に書かずに登録の記録を作る', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-selftest-'));
  const env = { ...process.env, AQSC_REGISTRY_DIR: path.join(base, 'registry'), AQSC_RUN_DIR: path.join(base, 'run') };
  const done = spawnSync(process.execPath, [path.join(tools, 'selftest.mjs')], { env, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(fs.readFileSync(path.join(base, 'run', 'subjects.txt'), 'utf8'), /^[0-9a-f]{64}  selftest\/SD-AQSC-I-\d{8}-[0-9a-f]{8}\/0001-registered\.json\n$/);
  assert.equal(fs.readdirSync(path.join(base, 'registry', 'events')).length, 1);
  // 置き場所を指定しなければ動かない
  const { AQSC_REGISTRY_DIR, ...bare } = env;
  assert.equal(spawnSync(process.execPath, [path.join(tools, 'selftest.mjs')], { env: bare, encoding: 'utf8' }).status, 2);
});

test('証跡のハッシュ値を出す道具', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aqsc-evidence-'));
  const file = path.join(folder, '宛先一覧の照合.png');
  fs.writeFileSync(file, 'evidence');
  fs.writeFileSync(path.join(folder, 'empty.txt'), '');
  const out = execFileSync(process.execPath, [path.join(tools, 'hash.mjs'), file], { encoding: 'utf8' });
  assert.equal(out, `${sha(file)}  宛先一覧の照合.png\n`);
  const bad = spawnSync(process.execPath, [path.join(tools, 'hash.mjs'), path.join(folder, 'empty.txt'), folder], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /中身がありません/);
  assert.match(bad.stderr, /フォルダです/);
});
