// Outbound reads for the pre-check, and a soft rate limit.
// The pre-check only reads public pages over HTTPS: no form submission, no login, no port scan.
import { parsePublicUrl } from '../../tools/lib/core.mjs';

export const USER_AGENT = 'AQSC-Check/1.0 (+https://github.com/veritaschain/aqsc)';
const RESOLVER = 'https://cloudflare-dns.com/dns-query';

// true for addresses that are not on the public internet (RFC 1918, loopback, link-local, documentation ranges…).
export function privateAddress(ip) {
  const text = String(ip).toLowerCase();
  if (text.includes(':')) {
    const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return privateAddress(mapped[1]);
    if (text === '::' || text === '::1' || text.startsWith('::ffff:')) return true;
    const head = parseInt(text.split(':')[0] || '0', 16);
    if (Number.isNaN(head)) return true;
    return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80 || (head & 0xff00) === 0xff00 ||
      text.startsWith('2001:db8:') || text.startsWith('2001:0db8:') || text.startsWith('64:ff9b:');
  }
  const p = text.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}

// DNS over HTTPS. Returns the A and AAAA addresses of a host name.
export async function resolveHost(host, fetchImpl = fetch) {
  const ask = async type => {
    const response = await fetchImpl(`${RESOLVER}?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5_000)
    });
    if (!response.ok) throw new Error('名前解決に失敗しました');
    const want = type === 'A' ? 1 : 28;
    return ((await response.json()).Answer || []).filter(r => r.type === want).map(r => r.data);
  };
  const [v4, v6] = await Promise.all([ask('A'), ask('AAAA').catch(() => [])]);
  return [...v4, ...v6];
}

/**
 * The transport the verification core expects: get(url, {maxBytes, timeoutMs, allowHttp}) → {status, headers, body}.
 * Redirects are not followed (the core follows them itself and re-checks each hop).
 */
export function createTransport({ fetch: fetchImpl = fetch, resolve = resolveHost, maxRequests = 14, budgetMs = 25_000, now = Date.now } = {}) {
  const started = now();
  const checked = new Map();
  let requests = 0;
  return {
    async get(input, { maxBytes = 1_500_000, timeoutMs = 10_000, allowHttp = false } = {}) {
      const url = parsePublicUrl(input, { allowHttp });
      if (++requests > maxRequests) throw new Error('読み込み回数の上限に達しました');
      const left = budgetMs - (now() - started);
      if (left <= 0) throw new Error('時間内に確認を終えられませんでした');
      if (!checked.has(url.hostname)) {
        let addresses;
        try {
          addresses = await resolve(url.hostname, fetchImpl);
        } catch {
          throw new Error('名前解決に失敗しました');
        }
        if (!addresses.length) throw new Error('ホスト名が見つかりません');
        checked.set(url.hostname, !addresses.some(privateAddress));
      }
      if (!checked.get(url.hostname)) throw new Error('公開されていないアドレスのホストは確認できません');
      let response;
      try {
        response = await fetchImpl(url.href, {
          redirect: 'manual',
          headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json;q=0.9,*/*;q=0.5' },
          signal: AbortSignal.timeout(Math.min(timeoutMs, left))
        });
      } catch (error) {
        throw new Error(error?.name === 'TimeoutError' ? '応答が時間内に返りませんでした' : '接続できませんでした');
      }
      const headers = {};
      for (const [name, value] of response.headers) headers[name.toLowerCase()] = value;
      const chunks = [];
      let size = 0;
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error('応答が大きすぎます');
          }
          chunks.push(value);
        }
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { url: url.href, status: response.status, headers, body: new TextDecoder('utf-8').decode(bytes) };
    }
  };
}

/**
 * Soft, per-location rate limit on the Workers Cache API. `cache` may be undefined (tests, local runs): then nothing is limited.
 * Returns true when the call is allowed.
 */
export async function allow(cache, key, limit, windowSeconds = 60, now = Date.now()) {
  if (!cache) return true;
  const slot = Math.floor(now / 1000 / windowSeconds);
  const id = new Request(`https://rate.aqsc.invalid/${encodeURIComponent(key)}/${slot}`);
  try {
    const hit = await cache.match(id);
    const count = hit ? Number(await hit.text()) || 0 : 0;
    if (count >= limit) return false;
    await cache.put(id, new Response(String(count + 1), { headers: { 'cache-control': `max-age=${windowSeconds}` } }));
  } catch {
    // The limit is best effort. A cache failure must not take the API down.
  }
  return true;
}
