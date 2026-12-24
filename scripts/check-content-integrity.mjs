import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { catalog, workCodes } from './site-components.mjs';

const baseline = JSON.parse(await readFile('content/optimization-baseline.json', 'utf8'));
const oldCodes = baseline.workCodes;
// 保留已發布的所有編號，同時允許正常新增作品；唯一性與圖片逐項對照由下方檢查把關。
assert.ok(oldCodes.every(code => workCodes.includes(code)), '既有作品編號必須完整保留');
const photoCount = catalog.flatMap(g => g.works.flatMap(w => w.photos)).length;
assert.ok(photoCount >= baseline.photoCount, '作品照片數量不得低於保留基準');
assert.equal(new Set(workCodes).size, workCodes.length, '作品編號不得重複');
for (const [name, info] of Object.entries(baseline.originalImages)) {
  if (!name.startsWith('images/')) continue;
  const bytes = await readFile(name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), info, `原始圖片不得被覆蓋：${name}`);
}
const manifest = JSON.parse(await readFile('content/image-manifest.json', 'utf8'));
for (const [source, info] of Object.entries(manifest)) {
  assert.equal(createHash('sha256').update(await readFile(source.slice(1))).digest('hex'), info.sourceSha256, `${source} 衍生圖來源版本不一致`);
  for (const image of info.variants) {
    assert.ok(image.width <= info.width && image.height <= info.height, `${source} 不得放大假冒高清`);
    const bytes = await readFile(image.src.slice(1));
    assert.equal(bytes.length, image.bytes, `${image.src} 容量與清單不符`);
  }
}
const gallery = await readFile('gallery/index.html', 'utf8');
// 預載與實際選圖須一致，避免在手機上額外下載另一個尺寸。
const firstPhoto = gallery.match(/<img [^>]*fetchpriority="high"[^>]*>/)?.[0];
const preload = [...gallery.matchAll(/<link rel="preload" as="image"[^>]*>/g)];
assert.ok(firstPhoto && preload.length === 1, '作品總覽只預載一張首圖');
for (const attr of ['srcset', 'sizes']) {
  const value = firstPhoto.match(new RegExp(` ${attr}="([^"]+)"`))?.[1];
  assert.ok(value && preload[0][0].includes(`image${attr}="${value}"`), `預載的 ${attr} 必須與首圖相同`);
}
// 分類入口只能啟用同一個預載，且花架首圖、縮圖和每張內嵌預覽都需對應自己的原作。
const stands = catalog.find(group => group.id === 'opening-stands').works;
assert.match(preload[0][0], /media="not all"/, '初始化前不能無條件預載玫瑰');
assert.match(firstPhoto, /loading="lazy"/, '隱藏時不可提前要求玫瑰首圖');
for (const [index, work] of stands.entries()) {
  const photo = work.photos[0];
  const card = gallery.split(`id="work-${work.id}"`)[1]?.split('</article>')[0];
  const preview = manifest[photo.src].pickPreview;
  assert.ok(preview && card?.includes(`srcset="data:image/webp;base64,${preview}"`), `${work.id} 缺少同款花架小圖`);
  const img = card.match(/<img [^>]*>/)?.[0];
  assert.ok(img?.includes(`data-image-source="${photo.src}"`), `${work.id} 花架原圖錯誤`);
  if (index === 0) {
    const set = img.match(/ srcset="([^"]+)"/)[1];
    const sizes = img.match(/ sizes="([^"]+)"/)[1];
    assert.ok(preload[0][0].includes(`data-stand-srcset="${set}"`) && preload[0][0].includes(`imagesizes="${sizes}"`), '花架預載候選須符合實際首圖');
  }
}
const rendered = [...gallery.matchAll(/data-image-source="([^"]+)"/g)].map(m => m[1]);
assert.deepEqual(rendered.sort(), catalog.flatMap(g => g.works.flatMap(w => w.photos.map(p => p.src))).sort(), '列表圖片必須與單一資料來源一致');
// 列表與獨立頁都要保留原生影片控制，且影片不得增加圖片燈箱的圖片數。
let videoCount = 0;
for (const work of catalog.flatMap(group => group.works)) {
  for (const video of work.videos || []) {
    videoCount++;
    assert.match(video.src, /^\/videos\/gallery\/2026\/[a-z]\d{3}-reference\.mp4$/, '影片須使用本機作品媒體路徑');
    assert.equal(video.type, 'video/mp4');
    assert.ok(video.width > 0 && video.height > 0 && video.label, '影片須有尺寸與可讀標籤');
    assert.ok(work.photos.some(photo => photo.src === video.poster), '影片封面必須屬於同件作品');
    assert.ok((await readFile(video.src.slice(1))).length > 0, '影片檔案不得為空');
    for (const html of [gallery, await readFile(`gallery/${work.id}/index.html`, 'utf8')]) {
      const tags = [...html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/g)].filter(match => match[2].includes(`src="${video.src}"`));
      assert.equal(tags.length, 1, `${work.id} 的影片必須恰好渲染一次`);
      const attrs = tags[0][1];
      assert.match(attrs, /\bcontrols(?:\s|$)/);
      assert.match(attrs, /\bplaysinline(?:\s|$)/);
      assert.match(attrs, /\bpreload="none"/);
      // 總覽不可搶先下載影片封面，獨立作品頁保留原生 poster。
      const poster = html === gallery
        ? attrs.match(/\sdata-poster="([^"]+)"/)?.[1]
        : attrs.match(/\sposter="([^"]+)"/)?.[1];
      if (html === gallery) {
        assert.match(attrs, /\sposter="data:image\/svg\+xml,/);
        // 即使捲動快過下載速度，也不能誤用另一款的照片墊底。
        const preview = manifest[video.poster].posterPreview;
        assert.ok(preview && attrs.includes(`url(data:image/webp;base64,${preview})`), `${work.id} 缺少同款預覽`);
      }
      // 有衍生圖的影片使用同一作品的候選封面，無衍生圖時回退至原封面。
      const allowedPosters = manifest[video.poster]
        ? manifest[video.poster].variants.map(image => image.src) : [video.poster];
      assert.ok(allowedPosters.includes(poster) && attrs.includes(`aria-label="${video.label}"`), '影片封面與標籤須對應資料');
      assert.doesNotMatch(attrs, /\bautoplay\b/);
      assert.doesNotMatch(tags[0][0], /<img\b/);
    }
  }
}
assert.equal((gallery.match(/<video\b/g) || []).length, videoCount, '列表影片數必須與作品資料一致');
assert.ok(!/河內頁負責|城市頁負責|交易請回服務頁/.test((await Promise.all(['cities/hanoi/index.html', 'cities/da-nang/index.html', 'cities/ho-chi-minh/index.html'].map(p => readFile(p, 'utf8')))).join('')), '不得保留內部規劃文案');
console.log(`內容與圖片驗證通過：${workCodes.length} 款作品、${photoCount} 張作品圖、${videoCount} 部影片、所有原始圖片 SHA 未變，衍生圖未放大。`);
