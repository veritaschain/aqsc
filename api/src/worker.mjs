// AQSC API and MCP server for Cloudflare Workers.
//   /mcp            MCP (Streamable HTTP, stateless, no sign-in)
//   /api/v1/...     REST (JSON)
//   /openapi.json   description of the REST API
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from './mcp.mjs';
import { openapi } from './openapi.mjs';
import { ApiError, VERSION, REPOSITORY, DISCLAIMER, getCriteria, runPrecheck, validateDeclaration, declarationKit, lookupRegistrations } from './service.mjs';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version', 'access-control-max-age': '86400' };
const SECURE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000' };

const send = (data, status = 200, cache = 'no-store') => new Response(JSON.stringify(data, null, 2) + '\n', {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, 'x-robots-tag': 'noindex', ...CORS, ...SECURE }
});
const fail = (code, message, status = 400, extra = {}) => {
  const response = send({ error: { code, message } }, status);
  for (const [name, value] of Object.entries(extra)) response.headers.set(name, value);
  return response;
};

async function body(request) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new ApiError('unsupported_media_type', 'Content-Type: application/json で送ってください', 415);
  if (Number(request.headers.get('content-length')) > 131_072) throw new ApiError('body_too_large', '本文が大きすぎます', 413);
  const text = await request.text();
  if (text.length > 131_072) throw new ApiError('body_too_large', '本文が大きすぎます', 413);
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // reported below
  }
  throw new ApiError('invalid_json', '本文をJSONのオブジェクトとして読めません');
}

const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const home = origin => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AQSC API・MCP｜AIMQL Security Check</title><meta name="description" content="AQSCの基準の参照、問い合わせフォームの登録前チェック、自己適合宣言ファイルの確認、登録簿の照会を、APIとMCPで提供します。">
<style>body{font:16px/1.8 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:2rem 1.25rem;color:#1b2430}h1{font-size:1.6rem;line-height:1.4}h2{font-size:1.1rem;margin-top:2rem}code{background:#f1f4f8;padding:.1em .35em;border-radius:4px;word-break:break-all}li{margin:.3rem 0}.note{background:#f6f8fa;border-left:4px solid #8a97a8;padding:.75rem 1rem}a{color:#0b5cad}</style></head><body>
<h1>AQSC API・MCP</h1>
<p>AQSC（AIMQL Security Check）の基準の参照、問い合わせフォームの登録前チェック、自己適合宣言ファイルの確認、登録簿の照会を行えます。すべて読み取りで、登録や変更は行いません。利用は無料、登録不要です。</p>
<p class="note">${escape(DISCLAIMER)}</p>
<h2>MCP（Claude などのAIから使う）</h2>
<p>接続先 <code>${escape(origin)}/mcp</code>（Streamable HTTP、サインイン不要）</p>
<p>Claude では、コネクタの設定で「カスタムコネクタを追加」を選び、上のURLを入力します。</p>
<ul><li><code>aqsc_get_criteria</code>　基準を読む</li><li><code>aqsc_precheck_form</code>　問い合わせフォームの登録前チェック</li><li><code>aqsc_validate_declaration</code>　宣言ファイルの確認</li><li><code>aqsc_get_declaration_kit</code>　自己適合宣言の手順と見本</li><li><code>aqsc_lookup_registrations</code>　登録簿の照会</li></ul>
<h2>API（プログラムから使う）</h2>
<ul><li><code>GET /api/v1/criteria?category=AQSC-I</code></li><li><code>GET /api/v1/precheck?form_url=https://example.co.jp/contact</code>（<code>POST</code> も可）</li><li><code>POST /api/v1/declarations/validate</code></li><li><code>GET /api/v1/declaration-kit</code></li><li><code>GET /api/v1/registrations?host=example.co.jp</code></li></ul>
<p>仕様は <a href="/openapi.json">/openapi.json</a>（OpenAPI 3.1）にあります。登録前チェックは、呼び出し元ごとに毎分30回、対象ホストごとに毎分12回までです。公開ページを数回読むだけで、フォームの送信、ログイン、ポートスキャンはしません。</p>
<h2>関連</h2>
<ul><li><a href="${REPOSITORY}">基準、規程、検証コード（GitHub）</a></li><li><a href="https://ai-mql.com/aqsc/self-declaration">AQSC-I 自己適合宣言</a></li><li><a href="https://ai-mql.com/aqsc">AQSCとは（AI MQL合同会社）</a></li></ul>
<p><small>版 ${VERSION}　AI MQL合同会社</small></p></body></html>`;

/** `net` lets tests replace the network, the cache and the clock. */
export function createApp(net = {}) {
  const context = request => ({
    cache: net.cache ?? globalThis.caches?.default,
    ip: request?.headers.get('cf-connecting-ip') || undefined,
    fetch: net.fetch ?? ((...args) => fetch(...args)),
    now: net.now ?? (() => Date.now())
  });
  const mcp = createMcpHandler(ctx => createServer(context(ctx.requestInfo)));

  async function api(request, url) {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method;
    const q = name => url.searchParams.get(name) ?? undefined;
    const only = (...allowed) => {
      if (!allowed.includes(method)) throw new ApiError('method_not_allowed', `${allowed.join(' か ')} で呼び出してください`, 405);
    };
    const ctx = context(request);
    if (path === '/api/v1') {
      only('GET');
      return send({ name: 'AQSC API', version: VERSION, mcp: `${url.origin}/mcp`, openapi: `${url.origin}/openapi.json`, endpoints: ['/api/v1/criteria', '/api/v1/precheck', '/api/v1/declarations/validate', '/api/v1/declaration-kit', '/api/v1/registrations'], repository: REPOSITORY, disclaimer: DISCLAIMER }, 200, 'public, max-age=300');
    }
    if (path === '/api/v1/criteria') {
      only('GET');
      return send(getCriteria({ category: q('category') }), 200, 'public, max-age=300');
    }
    if (path === '/api/v1/precheck') {
      only('GET', 'POST');
      const args = method === 'POST' ? await body(request) : { form_url: q('form_url'), notice_url: q('notice_url') };
      return send(await runPrecheck({ form_url: args.form_url, notice_url: args.notice_url }, { ...ctx, now: ctx.now() }));
    }
    if (path === '/api/v1/declarations/validate') {
      only('POST');
      const args = await body(request);
      return send(validateDeclaration({ declaration: args.declaration, form_url: args.form_url }, { now: ctx.now() }));
    }
    if (path === '/api/v1/declaration-kit') {
      only('GET');
      return send(declarationKit({ include_schema: q('include_schema') === 'true' }), 200, 'public, max-age=300');
    }
    if (path === '/api/v1/registrations') {
      only('GET');
      return send(await lookupRegistrations({ id: q('id'), host: q('host'), limit: q('limit'), offset: q('offset') }, ctx), 200, 'public, max-age=60');
    }
    const one = path.match(/^\/api\/v1\/registrations\/([^/]+)$/);
    if (one) {
      only('GET');
      const found = await lookupRegistrations({ id: decodeURIComponent(one[1]) }, ctx);
      if (!found.registrations.length) throw new ApiError('not_found', 'この登録番号の登録はありません', 404);
      return send({ notice: found.notice, checked_at: found.checked_at, registration: found.registrations[0] }, 200, 'public, max-age=60');
    }
    throw new ApiError('not_found', `${path} はありません。${url.origin}/api/v1 に一覧があります`, 404);
  }

  return {
    async fetch(request) {
      const url = new URL(request.url);
      try {
        if (url.pathname === '/mcp') {
          if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
          const response = await mcp.fetch(request);
          const out = new Response(response.body, response);
          for (const [name, value] of Object.entries({ ...CORS, ...SECURE, 'x-robots-tag': 'noindex' })) out.headers.set(name, value);
          return out;
        }
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
        if (url.pathname.startsWith('/api/')) return await api(request, url);
        if (request.method !== 'GET' && request.method !== 'HEAD') return fail('method_not_allowed', 'GET で呼び出してください', 405);
        if (url.pathname === '/openapi.json') return send(openapi(url.origin), 200, 'public, max-age=300');
        if (url.pathname === '/health') return send({ ok: true, version: VERSION });
        if (url.pathname === '/') {
          return new Response(home(url.origin), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", ...SECURE } });
        }
        return fail('not_found', `${url.pathname} はありません。${url.origin}/ に案内があります`, 404);
      } catch (error) {
        if (error instanceof ApiError) return fail(error.code, error.message, error.status, error.status === 429 ? { 'retry-after': '60' } : {});
        console.error(error);
        return fail('internal_error', '処理中に問題が起きました。少し待ってから、もう一度試してください。', 500);
      }
    }
  };
}

export default createApp();
