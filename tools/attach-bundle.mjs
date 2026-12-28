#!/usr/bin/env node
// 透明性ログへの固定で得た証明（Sigstore bundle）を、対象の記録の隣に置く。
// GitHub側の保管がなくなっても、リポジトリの写しだけで検証できるようにするため。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundleFile } from './lib/events.mjs';
import { readEntry, writeEntry } from './lib/registry.mjs';

export function attach({ bundle, runDir }) {
  const created = JSON.parse(fs.readFileSync(path.join(runDir, 'new-events.json'), 'utf8'));
  const bytes = fs.readFileSync(bundle);
  JSON.parse(bytes.toString('utf8')); // 壊れた証明は置かない
  for (const item of created) {
    fs.writeFileSync(bundleFile(item.file), bytes, { flag: 'wx' });
    const entry = readEntry(item.host);
    if (entry && entry.id === item.id && entry.log && entry.log.head.sha256 === item.sha256) {
      entry.log.attested = true;
      writeEntry(entry);
    }
  }
  return created.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const count = attach({ bundle: process.env.BUNDLE_PATH, runDir: process.env.AQSC_RUN_DIR });
  console.log(`証明を${count}件の記録に添えました`);
}
