// 自己適合宣言の検証の中心部分。
// 合否は、ここに書いた決まった手順だけで決まる。AIの判断は入らない。
// 同じ入力には同じ結果を返すので、あとから誰でも再実行して確かめられる。
//
// このファイルは通信もファイルの読み書きもしない。通信は呼び出し側が transport として渡す。
// そのため Node.js（登録簿）でも、Cloudflare Workers やブラウザ（登録前チェック）でも、同じ手順で同じ結果になる。
// transport.get(url, { maxBytes, timeoutMs, allowHttp }) は { status, headers, body } を返す。
// headers はキーが小文字の普通のオブジェクト、body は toString('utf8') で文字列になるもの。転送は自動で追わない。
import { validate } from './schema.mjs';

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
export const DECLARED_NOTE = '必須項目と利用目的が対応しているか（I-02 の残り）と、I-03〜I-08 は外から観測できません。運営者の宣言によります。';

// ---- 取得先として受け付けるURL ----
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.invalid', '.test', '.onion', '.arpa'];
const looksLikeIp = host => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');

export function checkHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host.length > 253) return 'ホスト名が空か、長すぎます';
  if (looksLikeIp(host)) return 'IPアドレスは指定できません';
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return 'ホスト名の書式が正しくありません';
  if (BLOCKED_SUFFIXES.some(suffix => host.endsWith(suffix))) return '公開されていない名前は指定できません';
  return null;
}

export function parsePublicUrl(input, { allowHttp = false } = {}) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new Error('URLとして読めません');
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new Error('https:// で始まるURLを指定してください');
  if (url.username || url.password) throw new Error('ユーザー名やパスワードを含むURLは指定できません');
  if (url.port) throw new Error('ポート番号つきのURLは指定できません');
  const problem = checkHostname(url.hostname);
  if (problem) throw new Error(problem);
  url.hash = '';
  return url;
}

// ---- 日付 ----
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

// ---- 宣言ファイルの中身だけで決まる検査（通信なし） ----
export function checkDeclaration(schema, declaration, { now = Date.now(), formUrl } = {}) {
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
export const gate = (id, item, label, result, detail) => ({ id, item, label, result, detail: clean(detail) });

// ---- 検証の各段階 ----
// 登録簿の verify と、登録前チェックの precheck は、同じ段階を同じ順に使う。

// M-01 対象ホストに宣言ファイルがある（ホストを管理している人が宣言している）
export async function readDeclaration(transport, host) {
  const declarationUrl = `https://${host}${WELL_KNOWN_PATH}`;
  const label = '宣言ファイルの設置';
  let raw;
  try {
    const response = await transport.get(declarationUrl, { maxBytes: 65_536 });
    if (response.status !== 200) {
      return {
        declarationUrl,
        check: gate('M-01', null, label, 'fail', `${declarationUrl} の応答が ${response.status} でした`),
        errors: [`宣言ファイルを取得できません（${declarationUrl} の応答 ${response.status}）。転送をはさまず、この場所に直接置いてください`]
      };
    }
    raw = response.body;
  } catch (error) {
    return { declarationUrl, check: gate('M-01', null, label, 'fail', error.message), errors: [`宣言ファイルを取得できません（${declarationUrl}）: ${error.message}`] };
  }
  let declaration;
  try {
    declaration = JSON.parse(raw.toString('utf8'));
  } catch {
    return { declarationUrl, check: gate('M-01', null, label, 'fail', 'JSONとして読めません'), errors: ['宣言ファイルをJSONとして読めません'] };
  }
  return { declarationUrl, raw, declaration, check: gate('M-01', null, label, 'pass', `${declarationUrl} を取得しました`), errors: [] };
}

// M-02 宣言の書式・日付・全項目
export function checkFormat(schema, declaration, { now, formUrl }) {
  const problems = checkDeclaration(schema, declaration, { now, formUrl });
  if (problems.length) return { check: gate('M-02', null, '宣言の書式と日付', 'fail', `${problems.length}件の不備`), errors: problems };
  return { check: gate('M-02', null, '宣言の書式と日付', 'pass', '書式どおりで、8項目すべてが適合として宣言されています'), errors: [] };
}

// M-03 I-01 の一部：フォームのページがHTTPSで開く
// M-04 I-01 の一部：ページ内のフォームの送信先がHTTPS
export async function checkPage(transport, formUrl) {
  const checks = [];
  const errors = [];
  const notes = [];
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
  return { checks, errors, notes, page };
}

// M-05 I-02 の一部：利用目的の案内がHTTPSで開く
export async function checkNotice(transport, page, noticeUrl, formUrl) {
  const label = '利用目的の案内が開く';
  const notes = [];
  if (page && sameUrl(noticeUrl, formUrl.href)) {
    return { check: gate('M-05', 'I-02', label, 'pass', 'フォームのページ自体を案内として宣言しています'), errors: [], notes };
  }
  try {
    // 案内のページは、フォームと別のホスト（グループ共通の方針ページなど）にあってもよい。
    const result = await follow(transport, noticeUrl, { maxBytes: 5_000_000 });
    if (result.problem) return { check: gate('M-05', 'I-02', label, 'fail', result.problem), errors: [`I-02: 利用目的の案内: ${result.problem}`], notes };
    if (result.response.status !== 200) {
      return { check: gate('M-05', 'I-02', label, 'fail', `応答が ${result.response.status} でした`), errors: [`I-02: 利用目的の案内の応答が ${result.response.status} でした`], notes };
    }
    if (page && !linksTo(page.html, page.url, noticeUrl)) notes.push('フォームのページから利用目的の案内へのリンクが見つかりませんでした。利用者が送信前に読めるかを確かめてください。');
    return { check: gate('M-05', 'I-02', label, 'pass', `${result.url} がHTTPSで開きました`), errors: [], notes };
  } catch (error) {
    return { check: gate('M-05', 'I-02', label, 'fail', error.message), errors: [`I-02: 利用目的の案内を取得できません: ${error.message}`], notes };
  }
}

// 参考：http:// で開いたときの動き（合否には使わない）
export async function httpNote(transport, formUrl) {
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
    if ([301, 302, 303, 307, 308].includes(response.status) && target === 'https:') return '参考：http:// で開くと https:// へ転送されます。';
    return `参考：http:// で開いたときの応答は ${response.status} で、https:// への転送ではありませんでした。`;
  } catch {
    return '参考：http:// では接続できませんでした。';
  }
}

// ---- ページの観測（参考。合否には使わない） ----
// 規程2の「対象外」に当たりそうな作りと、必須の入力欄を、HTMLから読み取る。
// 見落としも誤検出もありうるので、結果は「おそれ」として示し、運営者が確かめる。
const FORM_SERVICES = [
  'docs.google.com', 'forms.gle', 'forms.office.com', 'forms.cloud.microsoft', 'form.run', 'tayori.com', 'formzu.net', 'form-mailer.jp',
  'hsforms.com', 'hsforms.net', 'typeform.com', 'jotform.com', 'tally.so', 'wufoo.com', 'formstack.com', 'cognitoforms.com',
  'zohopublic.com', 'kintoneapp.com', 'formbridge.jp', 'airtable.com'
];
const SKIPPED_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
const SEARCH_NAMES = /^(s|q|query|keyword|keywords|search|search_query)$/i;
const NOTICE_WORDS = /privacy|個人情報|プライバシー|利用目的/i;
const hasFlag = (tag, name) => new RegExp(`[\\s"']${name}(?=[\\s=>/]|$)`, 'i').test(tag);

export function observe(html, pageUrl) {
  const markup = visibleMarkup(html);
  const lower = markup.toLowerCase();
  const pageHost = new URL(pageUrl).host;
  const forms = [];
  let fileInputs = 0;
  let passwordInputs = 0;
  let cardInputs = 0;
  const opener = /<form\b[^>]*>/gi;
  let match;
  let count = 0;
  while ((match = opener.exec(markup))) {
    count += 1;
    if (forms.length >= 8) continue;
    const start = match.index + match[0].length;
    const close = lower.indexOf('</form', start);
    const block = markup.slice(start, close === -1 ? markup.length : close);
    const fields = [];
    for (const tag of block.match(/<(?:input|select|textarea)\b[^>]*>/gi) || []) {
      const element = tag.slice(1, tag.search(/[\s>/]/)).toLowerCase();
      const type = element === 'input' ? (attribute(tag, 'type') || 'text').toLowerCase() : element;
      if (SKIPPED_TYPES.has(type)) continue;
      const name = attribute(tag, 'name') || attribute(tag, 'id') || '';
      if (type === 'file') fileInputs += 1;
      if (type === 'password') passwordInputs += 1;
      if (/^cc-/i.test(attribute(tag, 'autocomplete') || '') || /card.?(?:number|no|num)|cc.?num|cvc|cvv/i.test(name)) cardInputs += 1;
      if (fields.length < 60) fields.push({ name: clean(name, 40), type: clean(type, 20), required: hasFlag(tag, 'required') || attribute(tag, 'aria-required') === 'true' });
    }
    const search = attribute(match[0], 'role') === 'search' || (fields.length <= 1 && fields.every(field => field.type === 'search' || SEARCH_NAMES.test(field.name)));
    forms.push({ kind: search ? 'search' : 'form', action: clean(attribute(match[0], 'action') ?? '', 200), fields });
  }

  const embeds = [];
  for (const tag of markup.match(/<iframe\b[^>]*>/gi) || []) {
    const src = attribute(tag, 'src');
    if (!src) continue;
    try {
      const host = new URL(src, pageUrl).host.toLowerCase();
      if (host !== pageHost && FORM_SERVICES.some(service => host === service || host.endsWith(`.${service}`)) && !embeds.includes(host)) embeds.push(host);
    } catch {
      /* 読めない src は飛ばす */
    }
  }

  const noticeLinks = [];
  const anchor = /<a\b[^>]*>([\s\S]{0,300}?)<\/a\s*>/gi;
  let scanned = 0;
  while ((match = anchor.exec(markup)) && scanned < 3000 && noticeLinks.length < 5) {
    scanned += 1;
    const href = attribute(match[0].slice(0, match[0].indexOf('>') + 1), 'href');
    if (!href) continue;
    const text = match[1].replace(/<[^>]*>/g, ' ');
    if (!NOTICE_WORDS.test(href) && !NOTICE_WORDS.test(text)) continue;
    try {
      const url = new URL(href, pageUrl);
      url.hash = '';
      if (url.protocol === 'https:' && !noticeLinks.includes(url.href)) noticeLinks.push(url.href);
    } catch {
      /* 読めないリンクは飛ばす */
    }
  }

  return { forms, formCount: count, fileInputs, passwordInputs, cardInputs, embeds, noticeLinks: noticeLinks.map(url => clean(url, 300)) };
}

// 規程2で対象外としている作りに当たりそうな点。
export function scopeFindings(observed) {
  const out = [];
  const add = (id, label, detail) => out.push({ id, label, detail: clean(detail) });
  if (observed.formCount === 0) {
    add('S-01', 'フォームがHTMLに書かれていない', observed.embeds.length ? `外部フォームサービスの埋め込みがあります（${observed.embeds.join(' , ')}）` : '外部サービスの埋め込みか、表示後にスクリプトで組み立てるフォームの可能性があります');
  } else if (observed.embeds.length) {
    add('S-05', '外部フォームサービスの埋め込みがある', observed.embeds.join(' , '));
  }
  if (observed.fileInputs) add('S-02', 'ファイル添付の欄がある', `${observed.fileInputs}件`);
  if (observed.passwordInputs) add('S-03', 'パスワードの欄がある（会員機能のおそれ）', `${observed.passwordInputs}件`);
  if (observed.cardInputs) add('S-04', 'カード番号らしい欄がある（決済のおそれ）', `${observed.cardInputs}件`);
  return out;
}

// ---- 登録前チェック ----
// verify と同じ段階を、途中で止めずに最後まで進める。登録できる状態か、どこで止まるかを先に知るためのもの。
// registrable が true になる条件は、verify の ok が true になる条件と同じ。
export async function precheck(formUrlInput, { transport, now = Date.now(), schema, noticeUrl: noticeInput } = {}) {
  const checks = [];
  const errors = [];
  const notes = [];
  const base = { rules_version: RULES_VERSION, checked_at: new Date(now).toISOString(), declared_only: DECLARED_ONLY };
  let formUrl;
  try {
    formUrl = parsePublicUrl(formUrlInput);
  } catch (error) {
    return { ...base, registrable: false, errors: [`フォームのURL: ${error.message}`], checks, notes, notice: null, observed: null, scope: [], declaration: null };
  }
  const host = formUrl.host;

  const first = await readDeclaration(transport, host);
  checks.push(first.check);
  errors.push(...first.errors);
  const declaration = first.declaration;
  let summary = null;
  if (declaration !== undefined) {
    const second = checkFormat(schema, declaration, { now, formUrl: formUrl.href });
    checks.push(second.check);
    errors.push(...second.errors);
    if (!second.errors.length) summary = { legal_name: declaration.declarant.legal_name, issued_on: declaration.issued_on, valid_until: declaration.valid_until };
  } else {
    checks.push(gate('M-02', null, '宣言の書式と日付', 'skip', '宣言ファイルを読めないため、確かめていません'));
  }

  const pageStep = await checkPage(transport, formUrl);
  checks.push(...pageStep.checks);
  if (pageStep.checks.length === 1) checks.push(gate('M-04', 'I-01', 'フォームの送信先がHTTPS', 'skip', 'フォームのページを取得できないため、確かめていません'));
  errors.push(...pageStep.errors);
  notes.push(...pageStep.notes);

  // 案内のURLは、宣言ファイルに書かれたものを使う。宣言ファイルがまだないときだけ、入力されたURLを参考として確かめる。
  let notice = null;
  const declared = declaration && typeof declaration === 'object' && declaration.object && typeof declaration.object === 'object' ? declaration.object.purpose_notice_url : undefined;
  if (typeof declared === 'string') {
    try {
      notice = { url: parsePublicUrl(declared).href, from: 'declaration' };
    } catch {
      /* 書式の不備は M-02 で示している */
    }
  }
  if (!notice && declaration === undefined && noticeInput) {
    try {
      notice = { url: parsePublicUrl(noticeInput).href, from: 'input' };
    } catch (error) {
      notes.push(`入力された案内のURLは使えません（${error.message}）。`);
    }
  }
  if (notice) {
    const step = await checkNotice(transport, pageStep.page, notice.url, formUrl);
    checks.push(notice.from === 'input' ? { ...step.check, detail: clean(`入力されたURLで確かめました。${step.check.detail}`) } : step.check);
    errors.push(...step.errors);
    notes.push(...step.notes);
  } else {
    checks.push(gate('M-05', 'I-02', '利用目的の案内が開く', 'skip', declaration === undefined ? '宣言ファイルがないため、案内のURLがわかりません' : '宣言ファイルの案内のURLを読めないため、確かめていません'));
  }
  notes.push(DECLARED_NOTE);
  notes.push(await httpNote(transport, formUrl));

  const observed = pageStep.page ? observe(pageStep.page.html, pageStep.page.url) : null;
  return {
    ...base,
    form_url: formUrl.href,
    host,
    declaration_url: first.declarationUrl,
    registrable: checks.every(check => check.result === 'pass') && notice?.from === 'declaration',
    checks,
    errors,
    notes,
    notice,
    declaration: summary,
    observed,
    scope: observed ? scopeFindings(observed) : []
  };
}
