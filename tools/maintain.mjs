#!/usr/bin/env node
// 登録簿の毎日の確認。期限切れ、宣言ファイルの撤去・変更を登録状態とバナーに反映する。
// .github/workflows/maintain.yml から呼ばれる。
import { pathToFileURL } from 'node:url';
import { addDays, formatDate, parseDate, sha256 } from './lib/checks.mjs';
import { appendEvent, writeRunFiles } from './lib/events.mjs';
import { transport as liveTransport } from './lib/net.mjs';
import { readEntries, writeEntry, writeIndex } from './lib/registry.mjs';

export const UNREACHABLE_DAYS = 3; // 取得できない日がこれだけ続いたら停止にする

export async function maintain({ now = Date.now(), transport = liveTransport } = {}) {
  const today = parseDate(formatDate(new Date(now)));
  const changes = [];
  for (const entry of readEntries()) {
    const before = `${entry.status}/${entry.status_reason || ''}`;
    // 人が停止・抹消したもの、取り下げ・期限切れになったものは、自動では戻さない。
    const settled = ['withdrawn', 'expired', 'revoked'].includes(entry.status) || entry.status_reason === 'manual';
    if (!settled) {
      if (today > parseDate(entry.valid_until)) {
        entry.status = 'expired';
        delete entry.status_reason;
      } else {
        await refresh(entry, { today, transport });
      }
      entry.last_checked_at = new Date(now).toISOString();
    }
    const after = `${entry.status}/${entry.status_reason || ''}`;
    if (before !== after) {
      // 状態が変わったら、出来事として追記する。
      const event = { expired: 'expired', withdrawn: 'withdrawn', suspended: 'suspended', active: 'reactivated' }[entry.status];
      const made = appendEvent({ id: entry.id, host: entry.host, event, reason: entry.status_reason, at: now });
      entry.log = { ...entry.log, head: { seq: made.seq, event: made.event, sha256: made.sha256 }, attested: false };
      changes.push(`${entry.host}: ${before} → ${after}`);
    }
    writeEntry(entry); // バナーも作り直す
  }
  writeIndex({ now }); // 一覧の checked_at が、最後に確認した時刻になる
  return changes;
}

async function refresh(entry, { today, transport }) {
  let response;
  try {
    response = await transport.get(entry.declaration.url, { maxBytes: 65_536 });
  } catch {
    return unreachable(entry, today);
  }
  if (response.status === 404 || response.status === 410) {
    entry.status = 'withdrawn';
    entry.status_reason = 'declaration_removed';
    delete entry.unreachable_since;
    return;
  }
  if (response.status !== 200) return unreachable(entry, today);
  delete entry.unreachable_since;
  if (sha256(response.body) === entry.declaration.sha256) {
    entry.status = 'active';
    delete entry.status_reason;
  } else {
    // 中身が変わったら、登録時に確かめた宣言ではない。登録し直してもらう。
    entry.status = 'suspended';
    entry.status_reason = 'declaration_changed';
  }
}

function unreachable(entry, today) {
  entry.unreachable_since ||= formatDate(today);
  if (today >= addDays(parseDate(entry.unreachable_since), UNREACHABLE_DAYS - 1)) {
    entry.status = 'suspended';
    entry.status_reason = 'declaration_unreachable';
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const changes = await maintain();
  writeRunFiles();
  console.log(changes.length ? changes.join('\n') : '変更なし');
}
