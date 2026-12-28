// 登録簿の出来事の記録（registry/events/）。
// 登録・停止・再開・取り下げ・期限切れ・抹消を、登録番号ごとに1件1ファイルで追記する。
// 各記録は直前の記録のSHA-256を持つので、途中の記録を消したり書き換えたりすると鎖が合わなくなる。
// 記録そのものは、ワークフローが公開の透明性ログに固定する（.github/workflows/）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REPOSITORY, readEntries, registryRoot } from './registry.mjs';

export const EVENT_VERSION = '0.2';
// 出来事と、その直後の状態。
export const STATUS_AFTER = {
  registered: 'active',
  suspended: 'suspended',
  reactivated: 'active',
  withdrawn: 'withdrawn',
  expired: 'expired',
  revoked: 'revoked',
  reapply_allowed: 'revoked',
  superseded: 'superseded'
};
const ID = /^SD-AQSC-I-\d{8}-[0-9a-f]{8}$/;
const FILE = /^(\d{4})-([a-z_]+)\.json$/;
const eventsDir = path.join(registryRoot, 'events');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

const chainDir = id => {
  if (!ID.test(id)) throw new Error(`登録番号の書式が正しくありません: ${id}`);
  return path.join(eventsDir, id);
};
export const bundleFile = eventPath => eventPath.replace(/\.json$/, '.sigstore.json');

export function readChain(id) {
  const dir = chainDir(id);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(name => FILE.test(name))
    .sort()
    .map(name => {
      const file = path.join(dir, name);
      const bytes = fs.readFileSync(file);
      let record = null;
      try {
        record = JSON.parse(bytes.toString('utf8'));
      } catch {
        /* 読めない記録は、点検で不整合として報告する */
      }
      return { name: `${id}/${name}`, file, record, sha256: sha256(bytes), attested: fs.existsSync(bundleFile(file)) };
    });
}

export const head = id => {
  const last = readChain(id).at(-1);
  return last ? { seq: last.record.seq, event: last.record.event, sha256: last.sha256 } : null;
};

// この実行で追記した記録。ワークフローが透明性ログに固定する対象になる。
const created = [];
export const resetRun = () => created.splice(0);

export function appendEvent({ id, host, event, reason, at, registration, actor, supersededBy }) {
  if (!Object.hasOwn(STATUS_AFTER, event)) throw new Error(`定義にない出来事です: ${event}`);
  const chain = readChain(id);
  const seq = chain.length + 1;
  const record = {
    aqsc_event: EVENT_VERSION,
    id,
    seq,
    event,
    status: STATUS_AFTER[event],
    ...(reason ? { reason } : {}),
    ...(supersededBy ? { superseded_by: supersededBy } : {}),
    at: new Date(at).toISOString(),
    host,
    prev: chain.length ? chain.at(-1).sha256 : null,
    ...(registration ? { registration } : {}),
    ...(actor ? { actor } : {}),
    ...(process.env.GITHUB_SHA ? { tool: { repository: REPOSITORY, commit: process.env.GITHUB_SHA, run_id: process.env.GITHUB_RUN_ID || null } } : {})
  };
  const name = `${String(seq).padStart(4, '0')}-${event}.json`;
  const file = path.join(chainDir(id), name);
  const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { flag: 'wx' }); // 追記だけ。既にある記録は上書きしない
  const made = { id, host, seq, event, name: `${id}/${name}`, file, sha256: sha256(bytes) };
  created.push(made);
  return made;
}

// ワークフローの次の手順に渡す：固定する対象の一覧（sha256sum の書式）と、記録の場所。
export function writeRunFiles(dir = process.env.AQSC_RUN_DIR) {
  if (!dir) return created.length;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'subjects.txt'), created.map(item => `${item.sha256}  ${item.name}\n`).join(''));
  fs.writeFileSync(path.join(dir, 'new-events.json'), JSON.stringify(created, null, 2) + '\n');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `events=${created.length}\n`);
  return created.length;
}

// ---- 点検：鎖と、現在の登録内容が食い違っていないか ----
export function auditChain(id) {
  const problems = [];
  const chain = readChain(id);
  if (!chain.length) return [`${id}: 記録がありません`];
  let previous = null;
  chain.forEach((item, index) => {
    const at = item.name;
    const record = item.record;
    if (!record) return problems.push(`${at}: JSONとして読めません`);
    const [, number, kind] = path.basename(item.file).match(FILE);
    if (record.seq !== index + 1 || Number(number) !== index + 1) problems.push(`${at}: 通し番号が連続していません`);
    if (record.event !== kind || !Object.hasOwn(STATUS_AFTER, record.event)) problems.push(`${at}: 出来事の種類がファイル名と合いません`);
    if (record.status !== STATUS_AFTER[record.event]) problems.push(`${at}: 状態が出来事と合いません`);
    if (record.id !== id) problems.push(`${at}: 登録番号が合いません`);
    if (record.prev !== (previous ? previous.sha256 : null)) problems.push(`${at}: 直前の記録のハッシュ値と合いません`);
    if (previous && previous.record && (record.host !== previous.record.host || record.at < previous.record.at)) problems.push(`${at}: ホスト名または時刻が直前の記録と矛盾します`);
    if (index === 0 && record.event !== 'registered') problems.push(`${at}: 最初の記録が登録ではありません`);
    if (record.event === 'registered' && !(record.registration && record.registration.declaration && record.registration.declaration.sha256)) problems.push(`${at}: 登録の内容がありません`);
    previous = item;
  });
  return problems;
}

export function auditAll() {
  const problems = [];
  const ids = fs.existsSync(eventsDir) ? fs.readdirSync(eventsDir).filter(name => ID.test(name)).sort() : [];
  const current = new Map(readEntries().map(entry => [entry.id, entry]));
  let events = 0;
  let unattested = 0;
  for (const id of ids) {
    problems.push(...auditChain(id));
    const chain = readChain(id);
    events += chain.length;
    unattested += chain.filter(item => !item.attested).length;
    const last = chain.at(-1);
    if (!last || !last.record) continue;
    const entry = current.get(id);
    if (!entry) {
      // 現在の一覧にない登録番号は、置き換えで終わっているはず。
      if (last.record.status !== 'superseded') problems.push(`${id}: 記録は「${last.record.status}」で終わっているのに、現在の登録簿に載っていません`);
      continue;
    }
    if (entry.status !== last.record.status) problems.push(`${id}: 登録簿の状態（${entry.status}）が最後の記録（${last.record.status}）と合いません`);
    if (entry.host !== last.record.host) problems.push(`${id}: 登録簿のホスト名が記録と合いません`);
    if (!entry.log || !entry.log.head || entry.log.head.sha256 !== last.sha256) problems.push(`${id}: 登録簿が指す最新の記録が、実際の最新の記録と合いません`);
    const registered = chain.filter(item => item.record && item.record.event === 'registered').at(-1);
    if (registered && entry.declaration.sha256 !== registered.record.registration.declaration.sha256) problems.push(`${id}: 登録簿の宣言ファイルのハッシュ値が、登録時の記録と合いません`);
    for (const key of ['form_url', 'issued_on', 'valid_until']) {
      if (registered && entry[key] !== registered.record.registration[key]) problems.push(`${id}: 登録簿の ${key} が、登録時の記録と合いません`);
    }
  }
  for (const entry of current.values()) {
    if (!ids.includes(entry.id)) problems.push(`${entry.id}: 登録簿に載っているのに、記録がありません`);
  }
  return { problems, registrations: ids.length, events, unattested };
}
