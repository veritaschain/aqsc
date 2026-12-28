#!/usr/bin/env node
// 登録簿を点検する。誰でも手元で実行できる。
//
//   node tools/audit.mjs            出来事の記録の鎖と、現在の登録内容が食い違っていないか
//   node tools/audit.mjs --verify   加えて、各記録の証明を GitHub CLI（gh attestation verify）で検証する
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { auditAll, bundleFile, readChain } from './lib/events.mjs';
import { REPOSITORY, registryRoot } from './lib/registry.mjs';

const { problems, registrations, events, unattested } = auditAll();
console.log(`登録番号 ${registrations}件、記録 ${events}件（うち透明性ログの証明がないもの ${unattested}件）`);

if (process.argv.includes('--verify')) {
  const dir = path.join(registryRoot, 'events');
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    for (const item of readChain(id).filter(entry => entry.attested)) {
      try {
        // 署名したのがこのリポジトリのワークフローであること、記録のハッシュ値が証明の対象と一致することを確かめる。
        execFileSync('gh', ['attestation', 'verify', item.file, '--repo', REPOSITORY, '--signer-repo', REPOSITORY, '--bundle', bundleFile(item.file)], { stdio: 'pipe' });
        console.log(`検証できました  ${item.name}`);
      } catch (error) {
        problems.push(`${item.name}: 証明を検証できません（${String(error.stderr || error.message).trim().split('\n')[0]}）`);
      }
    }
  }
}

if (problems.length) {
  console.log(['食い違いがあります。', ...problems.map(problem => `  - ${problem}`)].join('\n'));
  process.exit(1);
}
console.log('食い違いはありません。');
