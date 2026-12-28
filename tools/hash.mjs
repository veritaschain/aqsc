#!/usr/bin/env node
// 証跡ファイルのSHA-256を出す。宣言ファイルの evidence.sha256 に書く値。
//   node tools/hash.mjs 証跡/*
// Node.js がない場合： macOS は shasum -a 256 ファイル ／ Windows は certutil -hashfile ファイル SHA256
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('使い方: node tools/hash.mjs <証跡ファイル>...');
  process.exit(2);
}
let failed = false;
for (const file of files) {
  try {
    const bytes = fs.readFileSync(file);
    if (!bytes.length) throw new Error('中身がありません');
    console.log(`${crypto.createHash('sha256').update(bytes).digest('hex')}  ${path.basename(file)}`);
  } catch (error) {
    failed = true;
    console.error(`${file}: ${error.code === 'EISDIR' ? 'フォルダです。ファイルを指定してください' : error.message}`);
  }
}
process.exit(failed ? 1 : 0);
