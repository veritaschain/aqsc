// 自己適合宣言の検証（登録簿の側）。
// 検証の手順そのものは core.mjs にある。ここは、Node.js でしか使えない部分
// （宣言の書式ファイルの読み込み、SHA-256、実際の通信）をつなぐだけ。
import crypto from 'node:crypto';
import fs from 'node:fs';
import { assertSupported } from './schema.mjs';
import { transport as liveTransport } from './net.mjs';
import * as core from './core.mjs';

export {
  RULES_VERSION,
  EMPTY_SHA256,
  WELL_KNOWN_PATH,
  VALID_DAYS,
  FRESH_DAYS,
  EVIDENCE_DAYS,
  ITEM_IDS,
  DECLARED_ONLY,
  parseDate,
  formatDate,
  addDays,
  sameUrl,
  visibleMarkup,
  readForms,
  linksTo,
  clean,
  observe,
  scopeFindings
} from './core.mjs';
const { RULES_VERSION, DECLARED_ONLY } = core;

const schemaUrl = new URL('../../self-declaration/declaration.schema.json', import.meta.url);
export const schema = JSON.parse(fs.readFileSync(schemaUrl, 'utf8'));
assertSupported(schema);

export const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

export function declarationId(host, issuedOn) {
  return `SD-AQSC-I-${issuedOn.replaceAll('-', '')}-${sha256(host).slice(0, 8)}`;
}

// 宣言ファイルの中身だけで決まる検査（通信なし）
export const checkDeclaration = (declaration, options) => core.checkDeclaration(schema, declaration, options);

// 登録前チェック。verify と同じ段階を、途中で止めずに最後まで進める。
export const precheck = (formUrlInput, { transport = liveTransport, now = Date.now(), noticeUrl } = {}) =>
  core.precheck(formUrlInput, { transport, now, schema, noticeUrl });

// ---- 登録の可否を決める検証 ----
// 戻り値の ok が true のときだけ登録する。checks は登録簿にそのまま載る。
export async function verify(formUrlInput, { transport = liveTransport, now = Date.now() } = {}) {
  const checks = [];
  const notes = [];
  const fail = (errors, extra = {}) => ({ ok: false, errors, checks, notes, ...extra });

  let formUrl;
  try {
    formUrl = core.parsePublicUrl(formUrlInput);
  } catch (error) {
    return fail([`フォームのURL: ${error.message}`]);
  }
  const host = formUrl.host;

  // M-01 対象ホストに宣言ファイルがある
  const first = await core.readDeclaration(transport, host);
  const declarationUrl = first.declarationUrl;
  checks.push(first.check);
  if (first.errors.length) return fail(first.errors, { host, declarationUrl });
  const { raw, declaration } = first;

  // M-02 宣言の書式・日付・全項目
  const second = core.checkFormat(schema, declaration, { now, formUrl: formUrl.href });
  checks.push(second.check);
  if (second.errors.length) return fail(second.errors, { host, declarationUrl });

  const errors = [];

  // M-03・M-04 フォームのページと送信先
  const pageStep = await core.checkPage(transport, formUrl);
  checks.push(...pageStep.checks);
  errors.push(...pageStep.errors);
  notes.push(...pageStep.notes);

  // M-05 利用目的の案内
  const noticeUrl = core.parsePublicUrl(declaration.object.purpose_notice_url).href;
  const noticeStep = await core.checkNotice(transport, pageStep.page, noticeUrl, formUrl);
  checks.push(noticeStep.check);
  errors.push(...noticeStep.errors);
  notes.push(...noticeStep.notes);
  notes.push(core.DECLARED_NOTE);

  // 参考：http:// で開いたときの動き（合否には使わない）
  notes.push(await core.httpNote(transport, formUrl));

  if (errors.length) return fail(errors, { host, declarationUrl });

  // 登録の時点で確定し、あとから変わらない事実。出来事の記録（registered）にそのまま入る。
  const registration = {
    tier: 'self-declaration',
    category: 'AQSC-I',
    criteria_version: declaration.criteria_version,
    rules_version: RULES_VERSION,
    form_url: formUrl.href,
    declarant: {
      legal_name: declaration.declarant.legal_name,
      ...(declaration.declarant.corporate_number ? { corporate_number: declaration.declarant.corporate_number } : {}),
      verified: false
    },
    issued_on: declaration.issued_on,
    valid_until: declaration.valid_until,
    declaration: { url: declarationUrl, sha256: sha256(raw) },
    evidence_files: declaration.items.reduce((count, item) => count + item.evidence.length, 0),
    machine_checks: checks,
    declared_only: DECLARED_ONLY,
    notes
  };
  const { tier, ...facts } = registration;
  return {
    ok: true,
    errors: [],
    checks,
    notes,
    host,
    declarationUrl,
    declaration,
    declarationSha256: sha256(raw),
    registration,
    entry: {
      id: declarationId(host, declaration.issued_on),
      tier,
      notice: '運営者による自己適合宣言です。AI MQL合同会社による審査・判定・保証ではありません。',
      host,
      ...facts,
      status: 'active',
      registered_at: new Date(now).toISOString(),
      last_checked_at: new Date(now).toISOString()
    }
  };
}
