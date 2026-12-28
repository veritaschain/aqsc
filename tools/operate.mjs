#!/usr/bin/env node
// 運営による停止・停止の解除・抹消・再申請の許可。
// .github/workflows/operate.yml から呼ばれる。手で登録簿を書き換えず、必ずここを通す。
// 誰が、いつ、どの区分の理由で行ったかが出来事の記録に残り、公開の透明性ログに固定される。
import { pathToFileURL } from 'node:url';
import { appendEvent, writeRunFiles } from './lib/events.mjs';
import { readEntry, writeEntry, writeIndex } from './lib/registry.mjs';

export const REASONS = ['false_declaration', 'display_violation', 'not_own_site', 'incident', 'declarant_request', 'other'];

export function operate({ host, action, reason, actor, now = Date.now() }) {
  const entry = readEntry(host);
  if (!entry) throw new Error(`登録がありません: ${host}`);
  if (!REASONS.includes(reason)) throw new Error(`理由の区分は ${REASONS.join(' / ')} のいずれかです`);
  if (!/^[A-Za-z0-9-]{1,39}(\[bot\])?$/.test(actor || '')) throw new Error('操作した人（GitHubのユーザー名）が必要です');
  const record = event => {
    const made = appendEvent({ id: entry.id, host, event, reason: `manual:${reason}`, actor, at: now });
    entry.log = { ...entry.log, head: { seq: made.seq, event: made.event, sha256: made.sha256 }, attested: false };
  };
  if (action === 'suspend') {
    if (!['active', 'suspended'].includes(entry.status) || entry.status_reason === 'manual') throw new Error(`「${entry.status}」の登録は停止できません`);
    entry.status = 'suspended';
    entry.status_reason = 'manual';
    entry.manual_reason = reason;
    record('suspended');
  } else if (action === 'lift') {
    if (entry.status !== 'suspended' || entry.status_reason !== 'manual') throw new Error('運営が停止した登録ではありません');
    entry.status = 'active';
    delete entry.status_reason;
    delete entry.manual_reason;
    record('reactivated');
  } else if (action === 'revoke') {
    if (entry.status === 'revoked') throw new Error('すでに抹消されています');
    entry.status = 'revoked';
    entry.status_reason = 'manual';
    entry.manual_reason = reason;
    delete entry.reapply_allowed;
    record('revoked');
  } else if (action === 'allow-reapply') {
    if (entry.status !== 'revoked') throw new Error('抹消された登録ではありません');
    entry.reapply_allowed = true;
    record('reapply_allowed');
  } else {
    throw new Error('操作は suspend / lift / revoke / allow-reapply のいずれかです');
  }
  writeEntry(entry);
  writeIndex({ now });
  return entry;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const entry = operate({ host: process.env.HOST, action: process.env.ACTION, reason: process.env.REASON, actor: process.env.GITHUB_ACTOR });
    writeRunFiles();
    console.log(`${entry.host}: ${entry.status}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
