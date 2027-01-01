// What the API and the MCP server answer. Both call these functions, so they can never disagree.
// The verification itself is the registry's own code (tools/lib/core.mjs), bundled from the same commit.
import schema from '../../self-declaration/declaration.schema.json' with { type: 'json' };
import criteria from '../../criteria/aqsc-1.0.json' with { type: 'json' };
import example from '../../self-declaration/examples/aqsc-declaration.example.json' with { type: 'json' };
import {
  precheck, checkDeclaration, parsePublicUrl, RULES_VERSION, WELL_KNOWN_PATH, VALID_DAYS, FRESH_DAYS, EVIDENCE_DAYS, ITEM_IDS, DECLARED_ONLY, DECLARED_NOTE
} from '../../tools/lib/core.mjs';
import { allow, createTransport } from './net.mjs';

export const VERSION = '1.0.0';
export const REPOSITORY = 'https://github.com/veritaschain/aqsc';
const RAW = 'https://raw.githubusercontent.com/veritaschain/aqsc/main';
const BLOB = `${REPOSITORY}/blob/main`;

// Registration opens after the first registration has passed end to end. Flip together with the switch on ai-mql.com.
export const REGISTRATION_OPEN = false;

export const DISCLAIMER = 'この結果は機械で確かめた範囲の報告です。AI MQL合同会社による審査・認証・保証ではありません。';
const CATEGORY_IDS = Object.keys(criteria.categories);

// A problem the caller can fix. `status` is the HTTP status the REST API answers with.
export class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** AQSC criteria 1.0. `category` is "AQSC-I", "AQSC-II", or omitted for both. */
export function getCriteria({ category } = {}) {
  if (category !== undefined && !CATEGORY_IDS.includes(category)) {
    throw new ApiError('unknown_category', `category は ${CATEGORY_IDS.join(' か ')} を指定してください`);
  }
  const { categories, ...head } = criteria;
  return {
    ...head,
    criteria_url: `${BLOB}/criteria/aqsc-1.0.json`,
    categories: (category ? [category] : CATEGORY_IDS).map(id => ({ id, ...categories[id] }))
  };
}

const summarize = result => {
  if (result.registrable) return '機械検証5件はすべて通りました。登録できる状態です。';
  const stopped = (result.checks || []).find(check => check.result === 'fail');
  if (stopped) return `${stopped.id}（${stopped.label}）で止まります: ${stopped.detail}`;
  return result.errors?.[0] || '確認を終えられませんでした。';
};

/**
 * The registry's machine checks M-01…M-05 against one public form page, without registering anything.
 * `transport` comes from net.mjs (or a test double).
 */
export async function precheckForm({ form_url, notice_url } = {}, { transport, now = Date.now() } = {}) {
  if (typeof form_url !== 'string' || !form_url.trim()) throw new ApiError('missing_form_url', 'form_url に問い合わせフォームのページのURL（https://…）を指定してください');
  if (notice_url !== undefined && typeof notice_url !== 'string') throw new ApiError('invalid_notice_url', 'notice_url は文字列で指定してください');
  const result = await precheck(form_url.trim(), { transport, now, schema, noticeUrl: notice_url?.trim() || undefined });
  return {
    summary: summarize(result),
    ...result,
    declared_only_note: DECLARED_NOTE,
    registration_open: REGISTRATION_OPEN,
    disclaimer: DISCLAIMER
  };
}

// Calls per minute: per caller address (MCP clients share addresses, so this is generous) and per checked host.
const PER_CALLER = 30;
const PER_TARGET = 12;

/** precheckForm behind the rate limit, with the real transport. `cache` is the Workers cache, `ip` the caller's address. */
export async function runPrecheck(args, { cache, ip, fetch: fetchImpl = fetch, now = Date.now() } = {}) {
  let host = '';
  try {
    host = parsePublicUrl(String(args?.form_url ?? '').trim()).hostname;
  } catch {
    // precheckForm reports the bad URL.
  }
  const allowed = (await allow(cache, `ip:${ip || 'unknown'}`, PER_CALLER, 60, now)) && (!host || (await allow(cache, `host:${host}`, PER_TARGET, 60, now)));
  if (!allowed) throw new ApiError('rate_limited', '確認の回数が上限に達しました。1分ほど待ってから、もう一度試してください。', 429);
  return precheckForm(args, { transport: createTransport({ fetch: fetchImpl }), now });
}

/** Checks a declaration file (object or JSON text) against the schema and the date rules, before it is put on the site. */
export function validateDeclaration({ declaration, form_url } = {}, { now = Date.now() } = {}) {
  let value = declaration;
  if (typeof value === 'string') {
    if (value.length > 65_536) throw new ApiError('declaration_too_large', '宣言ファイルは 65,536 バイト以内にしてください');
    try {
      value = JSON.parse(value);
    } catch {
      throw new ApiError('invalid_json', 'declaration をJSONとして読めません');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError('missing_declaration', 'declaration に宣言ファイルの内容（JSON）を指定してください');
  if (form_url !== undefined && typeof form_url !== 'string') throw new ApiError('invalid_form_url', 'form_url は文字列で指定してください');
  const problems = checkDeclaration(schema, value, { now, formUrl: form_url?.trim() || undefined });
  return {
    valid: problems.length === 0,
    problems,
    checked_at: new Date(now).toISOString(),
    rules_version: RULES_VERSION,
    next: problems.length
      ? '不備を直して、もう一度確かめてください。'
      : `このファイルを https://<対象ホスト>${WELL_KNOWN_PATH} に置き、aqsc_precheck_form（/api/v1/precheck）で公開後の状態を確かめてください。`,
    disclaimer: '書式と日付の確認です。書かれた内容が事実かどうかは確かめていません。'
  };
}

/** Everything needed to write a declaration file: rules in numbers, schema, example, steps. */
export function declarationKit({ include_schema = false } = {}) {
  return {
    rules_version: RULES_VERSION,
    category: 'AQSC-I',
    criteria_version: criteria.version,
    well_known_path: WELL_KNOWN_PATH,
    valid_days: VALID_DAYS,
    register_within_days: FRESH_DAYS,
    evidence_within_days: EVIDENCE_DAYS,
    item_ids: ITEM_IDS,
    machine_checked: ['M-01 宣言ファイルの設置', 'M-02 宣言の書式と日付', 'M-03 フォームのページがHTTPSで開く', 'M-04 フォームの送信先がHTTPS', 'M-05 利用目的のページがHTTPSで開く'],
    declared_only: DECLARED_ONLY,
    declared_only_note: DECLARED_NOTE,
    steps: [
      '1. aqsc_get_criteria（/api/v1/criteria?category=AQSC-I）で8項目を読み、運営者が項目ごとに確認して証拠（画面の写し、設定の書き出しなど）を残す。',
      '2. 証拠ファイルごとに SHA-256 を計算する。証拠そのものは公開しない。',
      `3. example を手本に宣言ファイルを書く。各項目の確認日は宣言日の前${EVIDENCE_DAYS}日以内、有効期限は宣言日を含めて${VALID_DAYS}日。`,
      '4. aqsc_validate_declaration（/api/v1/declarations/validate）で書式と日付を確かめる。',
      `5. 対象ホストの ${WELL_KNOWN_PATH} に、転送をはさまず置く。`,
      '6. aqsc_precheck_form（/api/v1/precheck）で、登録できる状態かを確かめる。',
      REGISTRATION_OPEN ? `7. 宣言日から${FRESH_DAYS}日以内に、登録簿へ申請する。` : '7. 登録簿への申請の受付は準備中。'
    ],
    wording: '表示は「自己適合宣言」とする。「認証」「審査済み」「取得」のように第三者の確認を受けたと読める表現は使わない。',
    registration: REGISTRATION_OPEN
      ? { open: true, how: `${REPOSITORY}/issues/new/choose` }
      : { open: false, note: '登録と自己適合宣言用バナーの発行は準備中です。宣言ファイルの作成と登録前チェックまでは、いま行えます。' },
    schema_url: `${RAW}/self-declaration/declaration.schema.json`,
    rules_url: `${BLOB}/self-declaration/RULES.md`,
    third_party_review: 'https://ai-mql.com/aqsc',
    ...(include_schema ? { schema } : {}),
    example
  };
}

const ID = /^SD-AQSC-I-\d{8}-[0-9a-f]{8}$/;

/** Looks up self-declarations in the public registry by registration number or host name. */
export async function lookupRegistrations({ id, host, limit = 50, offset = 0 } = {}, { fetch: fetchImpl = fetch } = {}) {
  if (id !== undefined && !ID.test(String(id))) throw new ApiError('invalid_id', '登録番号は SD-AQSC-I-<8桁の日付>-<8桁の英数字> の形です');
  const wantedHost = host === undefined ? undefined : String(host).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (wantedHost !== undefined && !/^[a-z0-9.-]{1,253}$/.test(wantedHost)) throw new ApiError('invalid_host', 'host はホスト名（例: example.co.jp）で指定してください');
  const size = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const skip = Math.max(Number(offset) || 0, 0);
  let index;
  try {
    const response = await fetchImpl(`${RAW}/registry/index.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(String(response.status));
    index = await response.json();
  } catch {
    throw new ApiError('registry_unavailable', '登録簿を読み込めませんでした。少し待ってからもう一度試してください。', 503);
  }
  const all = (index.declarations || []).filter(entry => (!id || entry.id === id) && (!wantedHost || entry.host === wantedHost));
  const page = all.slice(skip, skip + size).map(entry => ({
    ...entry,
    record_url: entry.host ? `${RAW}/registry/declarations/${entry.host}.json` : undefined,
    badge_url: entry.host ? `${RAW}/registry/badges/${entry.host}.svg` : undefined,
    events_url: entry.id ? `${REPOSITORY}/tree/main/registry/events/${entry.id}` : undefined
  }));
  const more = all.length > skip + page.length;
  return {
    notice: index.notice,
    checked_at: index.checked_at,
    total: all.length,
    count: page.length,
    offset: skip,
    has_more: more,
    ...(more ? { next_offset: skip + page.length } : {}),
    registrations: page,
    registry_url: `${REPOSITORY}/tree/main/registry`,
    third_party_lookup: 'AI MQL合同会社による第三者審査の認証番号は、この登録簿には含まれません。照会は https://ai-mql.com/verify で行えます。'
  };
}
