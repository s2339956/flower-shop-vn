import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import worker, { videoLengths } from '../worker.mjs';

// 防止部署路由漏接影片，即使直接呼叫 Worker 的單元測試仍會通過。
const config = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const { assets } = JSON.parse(config.replace(/^\s*\/\/.*$/gm, ''));
assert.deepEqual([...assets.run_worker_first].sort(), [...videoLengths.keys()].sort());
for (const [path, length] of videoLengths) {
  assert.equal((await stat(new URL('..' + path, import.meta.url))).size, length, '正式影片大小改變時必須同步 fallback');
}

// Node 沒有 Workers 專用 FixedLengthStream；以嚴格計數橋接保留相同長度契約。
globalThis.FixedLengthStream ??= class {
  constructor(length) {
    let written = 0;
    const stream = new TransformStream({
      transform(chunk, controller) {
        written += chunk.byteLength;
        if (written > length) throw new Error('串流超出固定長度');
        controller.enqueue(chunk);
      },
      flush() { assert.equal(written, length, '串流須等於固定長度'); },
    });
    this.readable = stream.readable;
    this.writable = stream.writable;
  }
};

const bytes = new TextEncoder().encode('0123456789abcdefghij');
const pathname = '/videos/gallery/2026/r049-reference.mp4';
const assetHeaders = {
  'content-length': String(bytes.length), 'content-type': 'video/mp4',
  etag: '"video-v1"', 'last-modified': 'Sun, 29 Nov 2026 00:00:00 GMT',
  'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff',
};
let cancelled;
let received;
const env = { ASSETS: { async fetch(request) {
  received = request;
  if (new URL(request.url).pathname === '/missing') return new Response('missing', { status: 404 });
  // 小塊來源刻意讓請求範圍跨越 chunk 邊界。
  let position = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (position === bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(position, position + 3));
      position = Math.min(position + 3, bytes.length);
    },
    cancel() { cancelled = true; },
  }), { headers: assetHeaders });
} } };
async function fetchVideo(headers = {}, method = 'GET', path = pathname) {
  cancelled = false;
  return worker.fetch(new Request(`https://example.test${path}`, { headers, method }), env);
}
function preserved(response) {
  for (const name of ['content-type', 'etag', 'last-modified', 'cache-control', 'x-content-type-options']) {
    assert.equal(response.headers.get(name), assetHeaders[name]);
  }
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
}
for (const path of [pathname, '/videos/gallery/2026/r050-reference.mp4']) {
  const response = await fetchVideo({}, 'GET', path);
  assert.equal(response.status, 200); preserved(response);
  assert.equal(response.headers.get('content-length'), '20');
  assert.equal(await response.text(), '0123456789abcdefghij');
}
for (const [range, start, end] of [
  ['Bytes=0-1', 0, 1], ['BYTES=2-', 2, 19], ['bytes=2-8', 2, 8], ['bytes=12-', 12, 19], ['bytes=-5', 15, 19],
  ['bytes=0-0', 0, 0], ['bytes=0-99', 0, 19], ['bytes=-99', 0, 19],
]) {
  const response = await fetchVideo({ Range: range });
  assert.equal(response.status, 206, range); preserved(response);
  assert.equal(received.headers.get('range'), null);
  assert.equal(received.headers.get('if-range'), null);
  assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/20`);
  assert.equal(response.headers.get('content-length'), String(end - start + 1));
  assert.equal(await response.text(), new TextDecoder().decode(bytes.subarray(start, end + 1)));
  if (end < 17) assert.ok(cancelled, '範圍讀取完成須取消剩餘來源');
}
// 未知單位必須忽略。只支援單段時，對多段請求也回傳整份影片。
for (const range of ['items=0-1', 'bytes=0-1,4-5', 'Bytes=0-1, 4-5']) {
  const response = await fetchVideo({ Range: range });
  assert.equal(response.status, 200, range); preserved(response);
  assert.equal(response.headers.get('content-range'), null);
  assert.equal(response.headers.get('content-length'), '20');
  assert.equal(await response.text(), '0123456789abcdefghij');
}
for (const range of ['bytes=', 'bytes=-', 'bytes=-0', 'bytes=20-', 'bytes=9-2', 'bytes=abc-4', 'bytes=9007199254740992-', 'bytes=0-9007199254740992', 'bytes=-9007199254740992']) {
  const response = await fetchVideo({ Range: range });
  assert.equal(response.status, 416, range); preserved(response);
  assert.equal(response.headers.get('content-range'), 'bytes */20');
  assert.equal(response.headers.get('content-length'), '0');
  assert.equal(await response.text(), ''); assert.ok(cancelled);
}
for (const value of ['"other"', 'W/"video-v1"', 'Sat, 28 Nov 2026 00:00:00 GMT', 'invalid']) {
  const response = await fetchVideo({ Range: 'bytes=1-2', 'If-Range': value });
  assert.equal(response.status, 200); preserved(response);
  assert.equal(response.headers.get('content-range'), null);
  assert.equal(received.headers.get('if-range'), null);
  assert.equal(await response.text(), '0123456789abcdefghij');
}
for (const value of ['"video-v1"', assetHeaders['last-modified']]) {
  const response = await fetchVideo({ Range: 'bytes=1-2', 'If-Range': value });
  assert.equal(response.status, 206); assert.equal(await response.text(), '12');
  assert.equal(received.headers.get('if-range'), null);
}
const head = await fetchVideo({ Range: 'bytes=1-2' }, 'HEAD');
assert.equal(head.status, 200); preserved(head);
assert.equal(head.headers.get('content-length'), '20');
assert.equal(head.body, null); assert.ok(cancelled);
const missing = await fetchVideo({ Range: 'bytes=1-2' }, 'GET', '/missing');
assert.equal(missing.status, 404); assert.equal(await missing.text(), 'missing');
assert.equal(received.headers.get('range'), 'bytes=1-2');
const html = await fetchVideo({ Range: 'bytes=1-2' }, 'GET', '/gallery/');
assert.equal(html.status, 200); assert.equal(html.headers.get('accept-ranges'), null);
assert.equal(received.headers.get('range'), 'bytes=1-2'); await html.body.cancel();
const video404 = await worker.fetch(new Request(`https://example.test${pathname}`), {
  ASSETS: { fetch: async () => new Response('missing video', { status: 404 }) },
});
assert.equal(video404.status, 404); assert.equal(await video404.text(), 'missing video');
const noLength = await worker.fetch(new Request(`https://example.test${pathname}`, { headers: { Range: 'bytes=0-3' } }), {
  ASSETS: { fetch: async () => new Response(bytes, { headers: { 'content-type': 'video/mp4' } }) },
});
assert.equal(noLength.status, 206);
assert.equal(noLength.headers.get('content-range'), `bytes 0-3/${videoLengths.get(pathname)}`);
assert.equal(await noLength.text(), '0123');
const empty = await worker.fetch(new Request(`https://example.test${pathname}`, { headers: { Range: 'bytes=0-' } }), {
  ASSETS: { fetch: async () => new Response(null, { headers: { 'content-length': '0' } }) },
});
assert.equal(empty.status, 416); assert.equal(empty.headers.get('content-range'), 'bytes */0');
console.log('影片 Range 檢查通過：完整/單一範圍/跨chunk/越界416/HEAD/If-Range/非影片與404，保留快取與安全標頭。');
