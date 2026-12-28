// 自己適合宣言の検証。
// 合否は、ここに書いた決まった手順だけで決まる。AIの判断は入らない。
// 同じ入力には同じ結果を返すので、あとから誰でも再実行して確かめられる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import { assertSupported, validate } from './schema.mjs';
import { parsePublicUrl, transport as liveTransport } from './net.mjs';

export const RULES_VERSION = '0.2';
// 中身のないファイルのSHA-256。証跡のハッシュ値としては受け付けない。
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export const WELL_KNOWN_PATH = '/.well-known/aqsc-declaration.json';
export const VALID_DAYS = 90; // 宣言日を含む
export const FRESH_DAYS = 7; // 宣言日から登録までの日数
export const EVIDENCE_DAYS = 30; // 各項目の確認日から宣言日までの日数
export const ITEM_IDS = ['I-01', 'I-02', 'I-03', 'I-04', 'I-05', 'I-06', 'I-07', 'I-08'];
// 登録簿が外から観測できるのは I-01 と I-02 の一部だけ。残りは運営者の宣言による。
export const DECLARED_ONLY = ['I-03', 'I-04', 'I-05', 'I-06', 'I-07', 'I-08'];

const schemaUrl = new URL('../../self-declaration/declaration.schema.json', import.meta.url);
export const schema = JSON.parse(fs.readFileSync(schemaUrl, 'utf8'));
assertSupported(schema);

export const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const DAY = 86_400_000;

export function parseDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text))) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? null : date;
}
export const formatDate = date => date.toISOString().slice(0, 10);
export const addDays = (date, days) => new Date(date.getTime() + days * DAY);
const dayOf = now => parseDate(formatDate(new Date(now)));

export const sameUrl = (a, b) => {
  const left = new URL(a);
  const right = new URL(b);
  return left.origin === right.origin && left.pathname === right.pathname && left.search === right.search;
};

export function declarationId(host, issuedOn) {
  return `SD-AQSC-I-${issuedOn.replaceAll('-', '')}-${sha256(host).slice(0, 8)}`;
}

// ---- 宣言ファイルの中身だけで決まる検査（通信なし） ----
export function checkDeclaration(declaration, { now = Date.now(), formUrl } = {}) {
  const errors = validate(schema, declaration);
  if (errors.length) return errors;

  const today = dayOf(now);
  const issued = parseDate(declaration.issued_on);
  const until = parseDate(declaration.valid_until);
  if (!issued) errors.push('issued_on: 実在する日付ではありません');
  if (!until) errors.push('valid_until: 実在する日付ではありません');
  if (issued && until) {
    // 日付は協定世界時で比べる。日本時間との差を見込んで、宣言日は翌日付まで受け付ける。
    if (issued > addDays(today, 1)) errors.push('issued_on: 未来の日付です');
    if (issued < addDays(today, -FRESH_DAYS)) errors.push(`issued_on: 宣言日から${FRESH_DAYS}日を過ぎています。点検し直して、宣言日を更新してください`);
    if (until < issued) errors.push('valid_until: 宣言日より前になっています');
    if (until > addDays(issued, VALID_DAYS - 1)) errors.push(`valid_until: 宣言日を含めて${VALID_DAYS}日以内（${formatDate(addDays(issued, VALID_DAYS - 1))}まで）にしてください`);
    if (until < today) errors.push('valid_until: すでに期限が切れています');
  }

  const ids = declaration.items.map(item => item.id);
  for (const id of ITEM_IDS) {
    const count = ids.filter(value => value === id).length;
    if (count !== 1) errors.push(`items: ${id} がちょうど1件必要です（${count}件）`);
  }
  for (const item of declaration.items) {
    if (item.evidence.some(evidence => evidence.sha256 === EMPTY_SHA256)) errors.push(`items ${item.id}: 中身のないファイルのハッシュ値が入っています。証跡のファイルから計算し直してください`);
    const checked = parseDate(item.checked_on);
    if (!checked) errors.push(`items ${item.id}: checked_on が実在する日付ではありません`);
    else if (issued) {
      if (checked > issued) errors.push(`items ${item.id}: 確認日が宣言日より後です`);
      if (checked < addDays(issued, -EVIDENCE_DAYS)) errors.push(`items ${item.id}: 確認日が宣言日の${EVIDENCE_DAYS}日より前です。確認し直してください`);
    }
  }

  for (const key of ['form_url', 'purpose_notice_url']) {
    try {
      parsePublicUrl(declaration.object[key]);
    } catch (error) {
      errors.push(`object.${key}: ${error.message}`);
    }
  }
  if (formUrl && !errors.length && !sameUrl(declaration.object.form_url, formUrl)) {
    errors.push(`object.form_url: 申請されたURL（${formUrl}）と一致しません`);
  }
  return errors;
}

// ---- HTMLの読み取り ----
const decodeEntities = text =>
  text
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16) || 0xfffd))
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Number(dec) || 0xfffd))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');

function attribute(tag, name) {
  const match = tag.match(new RegExp(`(?:^|[\\s"'/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  if (!match) return null;
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
}

// 表示されない部分（コメント、スクリプト、スタイル）を除く。
export const visibleMarkup = html =>
  html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');

export function readForms(html, pageUrl) {
  const markup = visibleMarkup(html);
  const baseTag = markup.match(/<base\b[^>]*>/i);
  let base = pageUrl;
  if (baseTag) {
    const href = attribute(baseTag[0], 'href');
    if (href) {
      try {
        base = new URL(href, pageUrl).href;
      } catch {
        /* 読めない base は無視する */
      }
    }
  }
  const targets = [];
  const add = (kind, raw) => {
    const value = raw ?? '';
    if (/^\s*javascript:/i.test(value)) {
      targets.push({ kind, raw: value, scripted: true });
      return;
    }
    try {
      const resolved = new URL(value === '' ? pageUrl : value, value === '' ? undefined : base);
      targets.push({ kind, raw: value, url: resolved.href, protocol: resolved.protocol, host: resolved.host });
    } catch {
      targets.push({ kind, raw: value, unreadable: true });
    }
  };
  const forms = markup.match(/<form\b[^>]*>/gi) || [];
  for (const tag of forms) add('action', attribute(tag, 'action'));
  // ボタンの formaction は form の action を上書きする。
  for (const tag of markup.match(/<(?:button|input)\b[^>]*>/gi) || []) {
    const value = attribute(tag, 'formaction');
    if (value !== null) add('formaction', value);
  }
  return { count: forms.length, targets };
}

export function linksTo(html, pageUrl, targetUrl) {
  const wanted = new URL(targetUrl);
  const key = url => url.origin + url.pathname.replace(/\/+$/, '') + url.search;
  for (const tag of visibleMarkup(html).match(/<a\b[^>]*>/gi) || []) {
    const href = attribute(tag, 'href');
    if (!href) continue;
    try {
      if (key(new URL(href, pageUrl)) === key(wanted)) return true;
    } catch {
      /* 読めないリンクは飛ばす */
    }
  }
  return false;
}

// 転送を1回ずつ確かめながら追う。https 以外、別のホストへの転送はそこで止める。
async function follow(transport, startUrl, { maxHops = 5, maxBytes } = {}) {
  const chain = [];
  let current = startUrl;
  for (let hop = 0; hop <= maxHops; hop += 1) {
    const response = await transport.get(current, { maxBytes });
    chain.push({ url: current, status: response.status });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { chain, response, url: current };
    const location = response.headers.location;
    if (!location) return { chain, problem: '転送先が示されていません' };
    let next;
    try {
      next = new URL(location, current);
    } catch {
      return { chain, problem: '転送先のURLを読めません' };
    }
    if (next.protocol !== 'https:') return { chain, problem: `HTTPSではないURL（${next.origin}）へ転送されます` };
    if (next.host !== new URL(startUrl).host) return { chain, problem: `別のホスト（${next.host}）へ転送されます。宣言には転送後のURLを書いてください` };
    next.hash = '';
    current = next.href;
  }
  return { chain, problem: '転送が多すぎます' };
}

// 相手のページから読んだ文字列が混ざるので、制御文字を除き、長さを切って記録する。
export const clean = (text, max = 300) => {
  const flat = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return [...flat].length > max ? [...flat].slice(0, max).join('') + '…' : flat;
};
const gate = (id, item, label, result, detail) => ({ id, item, label, result, detail: clean(detail) });

// ---- 登録の可否を決める検証 ----
// 戻り値の ok が true のときだけ登録する。checks は登録簿にそのまま載る。
export async function verify(formUrlInput, { transport = liveTransport, now = Date.now() } = {}) {
  const checks = [];
  const notes = [];
  const fail = (errors, extra = {}) => ({ ok: false, errors, checks, notes, ...extra });

  let formUrl;
  try {
    formUrl = parsePublicUrl(formUrlInput);
  } catch (error) {
    return fail([`フォームのURL: ${error.message}`]);
  }
  const host = formUrl.host;
  const declarationUrl = `https://${host}${WELL_KNOWN_PATH}`;

  // M-01 対象ホストに宣言ファイルがある（ホストを管理している人が宣言している）
  let raw;
  try {
    const response = await transport.get(declarationUrl, { maxBytes: 65_536 });
    if (response.status !== 200) {
      checks.push(gate('M-01', null, '宣言ファイルの設置', 'fail', `${declarationUrl} の応答が ${response.status} でした`));
      return fail([`宣言ファイルを取得できません（${declarationUrl} の応答 ${response.status}）。転送をはさまず、この場所に直接置いてください`], { host, declarationUrl });
    }
    raw = response.body;
  } catch (error) {
    checks.push(gate('M-01', null, '宣言ファイルの設置', 'fail', error.message));
    return fail([`宣言ファイルを取得できません（${declarationUrl}）: ${error.message}`], { host, declarationUrl });
  }
  let declaration;
  try {
    declaration = JSON.parse(raw.toString('utf8'));
  } catch {
    checks.push(gate('M-01', null, '宣言ファイルの設置', 'fail', 'JSONとして読めません'));
    return fail(['宣言ファイルをJSONとして読めません'], { host, declarationUrl });
  }
  checks.push(gate('M-01', null, '宣言ファイルの設置', 'pass', `${declarationUrl} を取得しました`));

  // M-02 宣言の書式・日付・全項目
  const problems = checkDeclaration(declaration, { now, formUrl: formUrl.href });
  if (problems.length) {
    checks.push(gate('M-02', null, '宣言の書式と日付', 'fail', `${problems.length}件の不備`));
    return fail(problems, { host, declarationUrl });
  }
  checks.push(gate('M-02', null, '宣言の書式と日付', 'pass', '書式どおりで、8項目すべてが適合として宣言されています'));

  const errors = [];

  // M-03 I-01 の一部：フォームのページがHTTPSで開く
  let page = null;
  try {
    const result = await follow(transport, formUrl.href, { maxBytes: 5_000_000 });
    if (result.problem) {
      checks.push(gate('M-03', 'I-01', 'フォームのページがHTTPSで開く', 'fail', result.problem));
      errors.push(`I-01: ${result.problem}`);
    } else if (result.response.status !== 200) {
      checks.push(gate('M-03', 'I-01', 'フォームのページがHTTPSで開く', 'fail', `応答が ${result.response.status} でした`));
      errors.push(`I-01: フォームのページの応答が ${result.response.status} でした`);
    } else {
      page = { url: result.url, html: result.response.body.toString('utf8') };
      const moved = result.chain.length > 1 ? `（${result.chain.length - 1}回の転送後）` : '';
      checks.push(gate('M-03', 'I-01', 'フォームのページがHTTPSで開く', 'pass', `${page.url} がHTTPSで開きました${moved}`));
    }
  } catch (error) {
    checks.push(gate('M-03', 'I-01', 'フォームのページがHTTPSで開く', 'fail', error.message));
    errors.push(`I-01: フォームのページを取得できません: ${error.message}`);
  }

  // M-04 I-01 の一部：ページ内のフォームの送信先がHTTPS
  if (page) {
    const forms = readForms(page.html, page.url);
    const insecure = forms.targets.filter(target => target.unreadable || (target.protocol && target.protocol !== 'https:'));
    if (forms.count === 0) {
      checks.push(gate('M-04', 'I-01', 'フォームの送信先がHTTPS', 'fail', 'ページのHTMLにフォームが見つかりません'));
      errors.push('I-01: ページのHTMLにフォームが見つかりません。外部サービスの埋め込みや、表示後にスクリプトで組み立てるフォームは、規程0.2の機械検証では扱えません');
    } else if (insecure.length) {
      const list = insecure.map(target => target.url || target.raw).join(' , ');
      checks.push(gate('M-04', 'I-01', 'フォームの送信先がHTTPS', 'fail', `HTTPSではない送信先: ${list}`));
      errors.push(`I-01: HTTPSではない送信先があります（${list}）`);
    } else {
      const hosts = [...new Set(forms.targets.filter(target => target.host).map(target => target.host))];
      checks.push(gate('M-04', 'I-01', 'フォームの送信先がHTTPS', 'pass', `フォーム${forms.count}件。HTMLに書かれた送信先はすべてHTTPS（${hosts.join(' , ') || 'ページ自身'}）`));
      if (forms.targets.some(target => target.scripted)) notes.push('スクリプトで送信するフォームがあります。実際の送信先は外から観測できないため、I-01 のその部分は運営者の宣言によります。');
      else notes.push('スクリプトが送信先を差し替えている場合は外から観測できません。その部分は運営者の宣言によります。');
    }
  }

  // M-05 I-02 の一部：利用目的の案内がHTTPSで開く
  const noticeUrl = parsePublicUrl(declaration.object.purpose_notice_url).href;
  if (page && sameUrl(noticeUrl, formUrl.href)) {
    checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'pass', 'フォームのページ自体を案内として宣言しています'));
  } else {
    try {
      // 案内のページは、フォームと別のホスト（グループ共通の方針ページなど）にあってもよい。
      const result = await follow(transport, noticeUrl, { maxBytes: 5_000_000 });
      if (result.problem) {
        checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'fail', result.problem));
        errors.push(`I-02: 利用目的の案内: ${result.problem}`);
      } else if (result.response.status !== 200) {
        checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'fail', `応答が ${result.response.status} でした`));
        errors.push(`I-02: 利用目的の案内の応答が ${result.response.status} でした`);
      } else {
        checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'pass', `${result.url} がHTTPSで開きました`));
        if (page && !linksTo(page.html, page.url, noticeUrl)) notes.push('フォームのページから利用目的の案内へのリンクが見つかりませんでした。利用者が送信前に読めるかを確かめてください。');
      }
    } catch (error) {
      checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'fail', error.message));
      errors.push(`I-02: 利用目的の案内を取得できません: ${error.message}`);
    }
  }
  notes.push('必須項目と利用目的が対応しているか（I-02 の残り）と、I-03〜I-08 は外から観測できません。運営者の宣言によります。');

  // 参考：http:// で開いたときの動き（合否には使わない）
  try {
    const plain = new URL(formUrl.href);
    plain.protocol = 'http:';
    const response = await transport.get(plain.href, { maxBytes: 1_000_000, allowHttp: true, timeoutMs: 8_000 });
    let target = '';
    try {
      target = response.headers.location ? new URL(response.headers.location, plain.href).protocol : '';
    } catch {
      target = '';
    }
    if ([301, 302, 303, 307, 308].includes(response.status) && target === 'https:') notes.push('参考：http:// で開くと https:// へ転送されます。');
    else notes.push(`参考：http:// で開いたときの応答は ${response.status} で、https:// への転送ではありませんでした。`);
  } catch {
    notes.push('参考：http:// では接続できませんでした。');
  }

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
