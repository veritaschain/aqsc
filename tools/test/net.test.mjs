import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import zlib from 'node:zlib';
import { get, guardedLookup, request } from '../lib/net.mjs';

// 手元のサーバーで、通信の上限と読み取りを確かめる。
const server = http.createServer((req, res) => {
  if (req.url === '/ok') return res.end('hello');
  if (req.url === '/gzip') {
    res.setHeader('content-encoding', 'gzip');
    return res.end(zlib.gzipSync('圧縮された本文'));
  }
  if (req.url === '/bomb') {
    res.setHeader('content-encoding', 'gzip');
    return res.end(zlib.gzipSync(Buffer.alloc(5_000_000)));
  }
  if (req.url === '/big') return res.end(Buffer.alloc(200_000));
  if (req.url === '/moved') {
    res.writeHead(302, { location: 'http://127.0.0.1:1/secret' });
    return res.end();
  }
  if (req.url === '/slow') return undefined; // 応答しない
  res.writeHead(404);
  res.end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const at = path => new URL(`http://127.0.0.1:${server.address().port}${path}`);
const options = { maxBytes: 100_000, timeoutMs: 400 };
test.after(() => server.close());

test('本文と状態を返す', async () => {
  const response = await request(at('/ok'), options);
  assert.equal(response.status, 200);
  assert.equal(response.body.toString(), 'hello');
  assert.equal((await request(at('/none'), options)).status, 404);
});

test('圧縮された応答を読む', async () => {
  assert.equal((await request(at('/gzip'), options)).body.toString(), '圧縮された本文');
});

test('大きすぎる応答は、展開後の大きさでも止める', async () => {
  await assert.rejects(request(at('/big'), options), /大きすぎます/);
  await assert.rejects(request(at('/bomb'), options), /大きすぎます/);
});

test('応答がなければ時間で止める', async () => {
  await assert.rejects(request(at('/slow'), options), /時間内に応答がありません/);
});

test('転送は自動では追わない', async () => {
  const response = await request(at('/moved'), options);
  assert.equal(response.status, 302);
  assert.equal(response.headers.location, 'http://127.0.0.1:1/secret');
});

test('内部のアドレスに解決される名前には接続しない', async () => {
  const error = await new Promise(resolve => guardedLookup('localhost', { all: true }, resolve));
  assert.match(error.message, /公開されていないアドレス/);
});

test('get はURLの検査を通ったものだけを取得する', async () => {
  await assert.rejects(async () => get(`http://127.0.0.1:${server.address().port}/ok`, { allowHttp: true }), /IPアドレス|ポート/);
  await assert.rejects(async () => get('https://localhost/'), /ホスト名|公開されていない/);
});
