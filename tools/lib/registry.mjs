// 登録簿（registry/）の読み書きと、バナーの生成。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHostname } from './net.mjs';

export const REPOSITORY = process.env.GITHUB_REPOSITORY || 'veritaschain/aqsc';
const root = process.env.AQSC_REGISTRY_DIR || fileURLToPath(new URL('../../registry/', import.meta.url));
export const registryRoot = root;
const declarationsDir = path.join(root, 'declarations');
const badgesDir = path.join(root, 'badges');

export const STATUS_LABEL = { active: '有効', expired: '期限切れ', suspended: '停止中', withdrawn: '取り下げ', revoked: '抹消' };

function safeHost(host) {
  if (checkHostname(host)) throw new Error(`登録簿のキーにできないホスト名です: ${host}`);
  return host;
}

export const entryFile = host => path.join(declarationsDir, `${safeHost(host)}.json`);
export const badgeFile = host => path.join(badgesDir, `${safeHost(host)}.svg`);
export const entryUrl = host => `https://github.com/${REPOSITORY}/blob/main/registry/declarations/${safeHost(host)}.json`;
export const badgeUrl = host => `https://raw.githubusercontent.com/${REPOSITORY}/main/registry/badges/${safeHost(host)}.svg`;

export function readEntry(host) {
  try {
    return JSON.parse(fs.readFileSync(entryFile(host), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function readEntries() {
  if (!fs.existsSync(declarationsDir)) return [];
  return fs
    .readdirSync(declarationsDir)
    .filter(name => name.endsWith('.json'))
    .sort()
    .map(name => JSON.parse(fs.readFileSync(path.join(declarationsDir, name), 'utf8')));
}

export function writeEntry(entry) {
  fs.mkdirSync(declarationsDir, { recursive: true });
  fs.mkdirSync(badgesDir, { recursive: true });
  fs.writeFileSync(entryFile(entry.host), JSON.stringify(entry, null, 2) + '\n');
  fs.writeFileSync(badgeFile(entry.host), badge(entry));
}

export function writeIndex({ entries = readEntries(), now = Date.now() } = {}) {
  const index = {
    notice: '運営者による自己適合宣言の一覧です。AI MQL合同会社による審査・判定・保証ではありません。',
    rules: `https://github.com/${REPOSITORY}/blob/main/self-declaration/RULES.md`,
    checked_at: new Date(now).toISOString(),
    declarations: entries.map(entry => ({
      id: entry.id,
      host: entry.host,
      form_url: entry.form_url,
      category: entry.category,
      status: entry.status,
      issued_on: entry.issued_on,
      valid_until: entry.valid_until
    }))
  };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  return index;
}

// バナーに入る可変の文字は、番号と日付と状態だけ。運営者が書いた文字列は入れない。
export function badge(entry) {
  if (!/^SD-AQSC-I-\d{8}-[0-9a-f]{8}$/.test(entry.id) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.valid_until)) throw new Error('バナーにできない登録です');
  const active = entry.status === 'active';
  const ink = active ? '#111827' : '#6b7280';
  const state = active ? `有効期限 ${entry.valid_until}` : `${STATUS_LABEL[entry.status] || '状態不明'}（無効）`;
  const label = `AQSC-I 自己適合宣言（第三者審査ではありません） ${state}`;
  const font = "font-family=\"'Hiragino Sans','Yu Gothic','Noto Sans JP',Meiryo,sans-serif\"";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="88" viewBox="0 0 300 88" role="img" aria-label="${label}">
<title>${label}</title>
<rect x="1" y="1" width="298" height="86" rx="6" fill="#ffffff" stroke="${active ? '#4b5563' : '#9ca3af'}" stroke-width="1.5" stroke-dasharray="5 3"/>
<text x="16" y="28" ${font} font-size="16" font-weight="700" fill="${ink}">AQSC-I 自己適合宣言</text>
<text x="16" y="46" ${font} font-size="11" fill="${active ? '#374151' : '#6b7280'}">運営者による宣言です。第三者審査ではありません。</text>
<text x="16" y="60" font-family="Helvetica,Arial,sans-serif" font-size="9" letter-spacing=".4" fill="#6b7280">SELF-DECLARED · NOT A THIRD-PARTY REVIEW</text>
<text x="16" y="77" ${font} font-size="10.5" font-weight="${active ? 400 : 700}" fill="${active ? '#111827' : '#b91c1c'}">${state}</text>
<text x="284" y="77" text-anchor="end" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="8.5" fill="#6b7280">${entry.id}</text>
</svg>
`;
}

export function bannerHtml(entry) {
  return `<a href="${entryUrl(entry.host)}" target="_blank" rel="noopener noreferrer"><img src="${badgeUrl(entry.host)}" width="300" height="88" style="max-width:100%;height:auto" alt="AQSC-I 自己適合宣言（運営者による宣言。第三者審査ではありません）" referrerpolicy="no-referrer"></a>`;
}
