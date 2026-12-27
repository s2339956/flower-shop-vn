import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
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
const social = JSON.parse(await readFile('content/work-social-images.json', 'utf8'));
for (const [source, info] of Object.entries(manifest)) {
  assert.equal(createHash('sha256').update(await readFile(source.slice(1))).digest('hex'), info.sourceSha256, `${source} 衍生圖來源版本不一致`);
  for (const image of info.variants) {
    assert.ok(image.width <= info.width && image.height <= info.height, `${source} 不得放大假冒高清`);
    const bytes = await readFile(image.src.slice(1));
    assert.equal(bytes.length, image.bytes, `${image.src} 容量與清單不符`);
  }
}
function cardsById(html) {
  const matches = html.matchAll(/<article\b[^>]* id="work-([A-Z]\d{3})">([\s\S]*?)<\/article>/g);
  return new Map([...matches].map(([, id, card]) => [id, card]));
}
const gallery = await readFile('gallery/index.html', 'utf8');
const cards = cardsById(gallery);
assert.equal(cards.size, workCodes.length, '列表作品卡片數不符');
assert.equal((gallery.match(/data-image-source="/g) || []).length, photoCount, '列表不可多出卡片以外的照片');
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
  const card = cards.get(work.id);
  const preview = manifest[photo.src.split('?')[0]].pickPreview;
  assert.ok(preview && card?.includes(`srcset="data:image/webp;base64,${preview}"`), `${work.id} 缺少同款花架小圖`);
  const img = card.match(/<img [^>]*>/)?.[0];
  assert.ok(img?.includes(`data-image-source="${photo.src}"`), `${work.id} 花架原圖錯誤`);
  if (index === 0) {
    const set = img.match(/ srcset="([^"]+)"/)[1];
    const sizes = img.match(/ sizes="([^"]+)"/)[1];
    assert.ok(preload[0][0].includes(`data-stand-srcset="${set}"`) && preload[0][0].includes(`imagesizes="${sizes}"`), '花架預載候選須符合實際首圖');
  }
}
// 總覽與獨立頁要逐卡比對，整頁計數無法分辨兩張作品卡互換的照片與影片。
function checkPhotos(card, work, overview) {
  assert.ok(card, `${work.id} 缺少作品卡片`);
  const originals = [...card.matchAll(/<a href="([^"]+)" target="_blank"/g)].map(m => m[1]);
  assert.deepEqual(originals, work.photos.map(photo => photo.full), `${work.id} 放大原圖錯置`);
  const images = card.match(/<img\b[^>]*>/g) || [];
  assert.equal(images.length, work.photos.length, `${work.id} 照片張數不符`);
  for (const [index, photo] of work.photos.entries()) {
    const tag = images[index];
    assert.ok(tag.includes(`data-image-source="${photo.src}"`), `${work.id} 照片來源錯置`);
    const variants = manifest[photo.src.split('?')[0]].variants;
    const src = tag.match(/ src="([^"]+)"/)?.[1];
    const srcset = tag.match(/ srcset="([^"]+)"/)?.[1].split(', ');
    // 總覽只需指定寬度和最大圖，詳情須保留所有尺寸，避免僅剩模糊縮圖仍通過。
    const expected = variants.filter(v => !overview || [360, 640, 960, 1280].includes(v.width) || v === variants.at(-1));
    assert.ok(variants.some(v => v.src === src), `${work.id} 照片備援錯置`);
    assert.deepEqual(srcset, expected.map(v => `${v.src} ${v.width}w`), `${work.id} 衍生圖不完整或錯置`);
  }
}
let videoCount = 0;
for (const work of catalog.flatMap(group => group.works)) {
  assert.equal(social[work.id]?.source, work.photos[0].src, `${work.id} 分享圖來源不是本款主圖`);
  const detail = await readFile(`gallery/${work.id}/index.html`, 'utf8');
  const overviewCard = cards.get(work.id);
  const detailCard = cardsById(detail).get(work.id);
  checkPhotos(overviewCard, work, true);
  checkPhotos(detailCard, work, false);
  assert.equal((detail.match(/<video\b/g) || []).length, work.videos?.length || 0, `${work.id} 獨立頁影片數不符`);
  for (const video of work.videos || []) {
    const posterInfo = manifest[video.poster.split('?')[0]];
    videoCount++;
    assert.match(video.src, /^\/videos\/gallery\/2026\/[a-z]\d{3}-reference\.mp4$/, '影片須使用本機作品媒體路徑');
    assert.equal(video.type, 'video/mp4');
    assert.ok(video.width > 0 && video.height > 0 && video.label, '影片須有尺寸與可讀標籤');
    assert.ok(work.photos.some(photo => photo.src === video.poster), '影片封面必須屬於同件作品');
    assert.ok((await readFile(video.src.slice(1))).length > 0, '影片檔案不得為空');
    for (const [overview, card] of [[true, overviewCard], [false, detailCard]]) {
      const tags = [...card.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/g)].filter(match => match[2].includes(`<source src="${video.src}"`));
      assert.equal(tags.length, 1, `${work.id} 的影片必須恰好渲染一次`);
      const attrs = tags[0][1];
      assert.match(attrs, /\bcontrols(?:\s|$)/);
      assert.match(attrs, /\bplaysinline(?:\s|$)/);
      assert.match(attrs, /\bpreload="none"/);
      // 總覽不可搶先下載影片封面，獨立作品頁保留原生 poster。
      const poster = overview
        ? attrs.match(/\sdata-poster="([^"]+)"/)?.[1]
        : attrs.match(/\sposter="([^"]+)"/)?.[1];
      if (overview) {
        assert.match(attrs, /\sposter="data:image\/svg\+xml,/);
        // 即使捲動快過下載速度，也不能誤用另一款的照片墊底。
        const preview = posterInfo.posterPreview;
        assert.ok(preview && attrs.includes(`url(data:image/webp;base64,${preview})`), `${work.id} 缺少同款預覽`);
      }
      const allowedPosters = posterInfo.variants.map(image => image.src);
      assert.ok(allowedPosters.includes(poster) && attrs.includes(`aria-label="${video.label}"`), '影片封面與標籤須對應資料');
      assert.doesNotMatch(attrs, /\bautoplay\b/);
      assert.doesNotMatch(tags[0][0], /<img\b/);
    }
  }
}
assert.equal((gallery.match(/<video\b/g) || []).length, videoCount, '列表影片數必須與作品資料一致');
// 大小相同仍可能損毀；本機驗收才用 Pillow 完整解碼，不讓雲端建置依賴 Python。
execFileSync(process.env.PYTHON || 'python3', ['scripts/optimize-images.py', '--check'], { stdio: 'inherit' });
assert.ok(!/河內頁負責|城市頁負責|交易請回服務頁/.test((await Promise.all(['cities/hanoi/index.html', 'cities/da-nang/index.html', 'cities/ho-chi-minh/index.html'].map(p => readFile(p, 'utf8')))).join('')), '不得保留內部規劃文案');
console.log(`內容與圖片驗證通過：${workCodes.length} 款作品、${photoCount} 張作品圖、${videoCount} 部影片、所有原始圖片 SHA 未變，衍生圖未放大。`);
