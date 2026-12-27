// ASSETS 的內部回應可能省略 Content-Length；僅為這兩個固定媒體保留精確大小。
export const videoLengths = new Map([
  ['/videos/gallery/2026/r049-reference.mp4', 3133911],
  ['/videos/gallery/2026/r050-reference.mp4', 1212566],
]);

function byteRange(value, length) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2]) || length === 0) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ([first, last].some(n => n !== null && !Number.isSafeInteger(n))) return null;
  if (first === null) return last > 0 ? [Math.max(0, length - last), length - 1] : null;
  if (first >= length || (last !== null && last < first)) return null;
  return [first, Math.min(last ?? length - 1, length - 1)];
}

function matchesValidator(value, headers) {
  if (value.startsWith('"')) return value === headers.get('etag');
  const date = Date.parse(value);
  return Number.isFinite(date) && date === Date.parse(headers.get('last-modified'));
}

// 逐塊略過及截取，只保留來源的一個 chunk；送完指定範圍立即取消剩餘來源。
function sliceStream(body, start, end) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream({
    async pull(controller) {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) throw new Error('影片來源長度不足');
          const next = offset + value.byteLength;
          const chunk = value.subarray(Math.max(0, start - offset), Math.min(value.byteLength, end + 1 - offset));
          offset = next;
          if (chunk.byteLength) controller.enqueue(chunk);
          if (offset > end) {
            controller.close();
            await reader.cancel();
            return;
          }
          if (chunk.byteLength) return;
        }
      } catch (error) {
        controller.error(error);
        await reader.cancel(error);
      }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

export default {
  async fetch(request, env) {
    if (!videoLengths.has(new URL(request.url).pathname) || !['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    // 靜態資產先取得完整回應，避免來源忽略 Range 或重複切片。
    const sourceRequest = new Request(request);
    sourceRequest.headers.delete('range');
    sourceRequest.headers.delete('if-range');
    const source = await env.ASSETS.fetch(sourceRequest);
    if (source.status !== 200) return source;
    const lengthValue = source.headers.get('content-length');
    const length = lengthValue === null ? videoLengths.get(new URL(request.url).pathname) : Number(lengthValue);
    if ((lengthValue !== null && !/^\d+$/.test(lengthValue)) || !Number.isSafeInteger(length)) return source;
    const headers = new Headers(source.headers);
    headers.set('accept-ranges', 'bytes');
    headers.set('content-length', String(length));
    if (request.method === 'HEAD') {
      await source.body?.cancel();
      return new Response(null, { status: 200, headers });
    }
    const rangeValue = request.headers.get('range');
    const validator = request.headers.get('if-range');
    // RFC 9110 §14：單位不分大小寫。未知單位與未支援的多段範圍沿用完整回應。
    if (!rangeValue || !/^bytes=/i.test(rangeValue) || rangeValue.includes(',')
        || (validator && !matchesValidator(validator, headers))) {
      return new Response(source.body, { status: 200, headers });
    }
    const range = byteRange(rangeValue, length);
    if (!range) {
      await source.body?.cancel();
      headers.set('content-range', `bytes */${length}`);
      headers.set('content-length', '0');
      return new Response(null, { status: 416, headers });
    }
    if (!source.body) return source;
    const [start, end] = range;
    headers.set('content-range', `bytes ${start}-${end}/${length}`);
    headers.set('content-length', String(end - start + 1));
    // Workers 會忽略一般串流的手動 Content-Length；固定長串流才能送出正確長度。
    const { readable, writable } = new FixedLengthStream(end - start + 1);
    // pipeTo 的錯誤會透過 readable 傳給客戶端；另接 catch 避免未處理的 Promise rejection。
    sliceStream(source.body, start, end).pipeTo(writable).catch(() => {});
    return new Response(readable, { status: 206, headers });
  },
};
