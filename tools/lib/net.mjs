// 外部のサイトを読むための最小限の取得処理。
// 登録の申請は誰でも出せるので、取得先は申請者が決める。そのため次を守る。
//  - 公開のDNS名だけ。IPアドレスの直書き、既定以外のポート、認証情報つきURLは拒否
//  - 名前解決の結果がすべて公開アドレスのときだけ接続し、確認したアドレスにそのまま接続する
//  - 転送は自動で追わない（呼び出し側が1回ずつ検査する）
//  - 応答の大きさと時間に上限を置く
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

export const USER_AGENT = 'aqsc-registry/0.1 (+https://github.com/veritaschain/aqsc)';

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.invalid', '.test', '.onion', '.arpa'];

export function checkHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host.length > 253) return 'ホスト名が空か、長すぎます';
  if (net.isIP(host) || host.startsWith('[')) return 'IPアドレスは指定できません';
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

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 169 && b === 254) return false; // リンクローカル（クラウドのメタデータを含む）
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (lower === '::' || lower === '::1') return false;
    const first = parseInt(lower.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10
    if ((first & 0xff00) === 0xff00) return false; // マルチキャスト
    if (lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8:')) return false;
    return (first & 0xe000) === 0x2000; // グローバルユニキャスト 2000::/3 のみ
  }
  return false;
}

// 名前解決をここで行い、公開アドレスだけを接続先として返す。
export function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || !addresses.every(entry => isPublicAddress(entry.address))) {
      return callback(new Error('公開されていないアドレスに解決されました'));
    }
    if (options && options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function decode(buffer, encoding, maxBytes) {
  const limit = { maxOutputLength: maxBytes };
  switch ((encoding || '').toLowerCase().trim()) {
    case '':
    case 'identity':
      return buffer;
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(buffer, limit);
    case 'deflate':
      return zlib.inflateSync(buffer, limit);
    case 'br':
      return zlib.brotliDecompressSync(buffer, limit);
    default:
      throw new Error('対応していない圧縮形式です');
  }
}

// 通信の失敗を、申請者が読める言葉にする。
function explain(error) {
  const code = error.code || '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'ホスト名を解決できません';
  if (code === 'ECONNREFUSED') return '接続を拒否されました';
  if (code === 'ECONNRESET' || code === 'EPIPE') return '接続が途中で切れました';
  if (code === 'ETIMEDOUT' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH') return '接続できません';
  if (/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO_VERIFY/.test(code)) return `サーバー証明書を確認できません（${code}）`;
  return error.message;
}

// 1回だけ取得する。転送は追わない。
export function get(input, { maxBytes = 3_000_000, timeoutMs = 15_000, allowHttp = false } = {}) {
  return request(parsePublicUrl(input, { allowHttp }), { maxBytes, timeoutMs, lookup: guardedLookup });
}

// 通信そのもの。URLの検査と接続先の制限は get が行う。ここを直接呼ぶのはテストだけ。
export function request(url, { maxBytes, timeoutMs, lookup }) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const outgoing = client.request(
      url,
      {
        method: 'GET',
        lookup,
        agent: false,
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, br' }
      },
      response => {
        const chunks = [];
        let size = 0;
        response.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) {
            outgoing.destroy(new Error('応答が大きすぎます'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => {
          try {
            const body = decode(Buffer.concat(chunks), response.headers['content-encoding'], maxBytes);
            resolve({ url: url.href, status: response.statusCode, headers: response.headers, body });
          } catch (error) {
            reject(new Error(error.code === 'ERR_BUFFER_TOO_LARGE' ? '応答が大きすぎます' : error.message));
          }
        });
      }
    );
    outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error('時間内に応答がありません')));
    outgoing.on('error', error => reject(new Error(explain(error))));
    outgoing.end();
  });
}

export const transport = { get };
