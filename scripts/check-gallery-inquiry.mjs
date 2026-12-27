import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { renderWorkPicks, responsiveImages } from "./site-components.mjs";

const source = await readFile(new URL("../assets/js/main.js", import.meta.url), "utf8");
const gallery = await readFile(new URL("../gallery/index.html", import.meta.url), "utf8");
// 逐卡核對，避免兩件作品交換整顆詢價按鈕時仍被整頁搜尋放過。
const codes = [];
for (const [, id, card] of gallery.matchAll(/<article\b[^>]* id="work-([A-Z]\d{3})">([\s\S]*?)<\/article>/g)) {
  codes.push(id);
  const links = [...card.matchAll(/href="(\/contact\/[^"]*)">([^<]*)<\/a>/g)];
  assert.deepEqual(links.map(m => [m[1], m[2]]), [[`/contact/?work=${id}#inquiry`, `用 ${id} 詢價`]], `${id} 詢價按鈕錯置`);
}
const contact = await readFile(new URL("../contact/index.html", import.meta.url), "utf8");
// 實際初始化讀取詢價 textarea，不能誤用 body 上的全站分析白名單。
const inquiryTag = contact.match(/<textarea\b(?=[^>]*\bdata-inquiry-template(?:[\s=>]))[^>]*>/i)?.[0];
assert.ok(inquiryTag, "聯絡頁必須有詢價 textarea");
const workCodes = inquiryTag.match(/\bdata-work-codes="([^"]+)"/)?.[1];
assert.ok(workCodes, "詢價 textarea 必須有作品白名單");
assert.deepEqual(new Set(workCodes.split(",")), new Set(codes), "詢價清單必須涵蓋全部作品");

// 使用聯絡頁實際文字，避免測試樣本與顧客看到的欄位不同。
const full = contact.split(inquiryTag)[1].split("</textarea>")[0];
const [original, delivery] = full.split("\n\n");
assert.match(delivery, /完整地址：[\s\S]*收件人電話：[\s\S]*卡片內容：/);
assert.doesNotMatch(original, /收件人姓名|收件人電話|完整地址/);
// 執行真正的頁面初始化；只略過與作品帶入無關的分析同意介面。
for (const work of [...codes, "", "M999", "<script>alert(1)</script>"]) {
  const template = { dataset: { workCodes }, value: full };
  let initialize;
  const document = {
    addEventListener(_event, callback) { initialize = callback; },
    querySelector(selector) {
      if (selector === "[data-add-delivery]") return { addEventListener() {} };
      return selector === "[data-inquiry-template]" ? template : null;
    },
    querySelectorAll() { return []; },
  };
  vm.runInNewContext(`${source}\ninitAnalyticsConsent = () => {};`, {
    document, URLSearchParams, window: { location: { search: `?work=${encodeURIComponent(work)}` } },
  });
  initialize();
  if (codes.includes(work)) {
    assert.ok(template.value.includes(`${work}（https://flower-shop-vn.com/gallery/${work}/）`), `${work} 未帶入作品連結`);
    assert.ok(template.value.endsWith(original.slice(original.indexOf("\n"))), "帶入作品不得覆寫其他詢價欄位");
  } else {
    assert.equal(template.value, original, "未知或惡意作品參數應忽略");
  }
}
console.log(`作品詢價檢查通過：${codes.length} 款編號與連結正確帶入，空白、未知及惡意參數均忽略。`);

// 精選照片和詢價按鈕必須指向同款，避免調整順序後送出別款編號。
const catalog = JSON.parse(await readFile(new URL("../content/gallery.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(new URL("../content/image-manifest.json", import.meta.url), "utf8"));
const photos = new Map(catalog.flatMap(group => group.works.map(work => [work.id, work.photos[0].src])));
// 即使目前未選入六個入口，帶版本參數的作品也必須能換入並保留原始 URL。
for (const [id, src] of photos) {
  const pick = renderWorkPicks(`<div class="case-gallery-grid" data-work-picks="${id}"></div><!-- end-work-picks -->`);
  assert.ok(responsiveImages(pick, "/cities/").includes(`data-image-source="${src}"`), `${id} 精選主圖錯置`);
}
for (const page of ["services/birthday-flowers-vietnam", "services/wedding-flowers-vietnam", "cities", "cities/ho-chi-minh", "cities/hanoi", "cities/da-nang"]) {
  const html = await readFile(new URL(`../${page}/index.html`, import.meta.url), "utf8");
  assert.match(html, /href="#work-picks"/, page);
  const section = html.match(/id="work-picks"[\s\S]*?<\/section>/)?.[0];
  const picks = section?.match(/data-work-picks="([^"]+)"/)?.[1].split(/\s+/);
  assert.ok(picks?.length && new Set(picks).size === picks.length, page);
  const cards = [...section.matchAll(/<article\b[\s\S]*?<\/article>/g)];
  assert.equal(cards.length, picks.length, page);
  for (const [index, id] of picks.entries()) {
    const card = cards[index][0];
    assert.ok(codes.includes(id) && card.includes(`href="/gallery/${id}/"`), page);
    const { pickPreview, variants } = manifest[photos.get(id).split("?")[0]];
    assert.ok(pickPreview && card.includes(`srcset="data:image/webp;base64,${pickPreview}"`), `${id} 缺少同款預覽，請重新產生圖片清單`);
    // 精選會從內嵌預覽切到 img；只驗來源標記無法發現切換後顯示別款。
    const images = card.match(/<img\b[^>]*>/g) || [];
    assert.equal(images.length, 1, `${page} ${id} 精選照片張數不符`);
    const [img] = images;
    assert.ok(img.includes(`data-image-source="${photos.get(id)}"`), id);
    assert.ok(variants.some(v => img.includes(` src="${v.src}"`)), `${page} ${id} 精選圖片錯置`);
    const srcset = variants.map(v => `${v.src} ${v.width}w`).join(", ");
    assert.ok(img.includes(` srcset="${srcset}"`), `${page} ${id} 精選衍生圖錯置`);
    assert.ok(card.includes(`href="/contact/?work=${id}#inquiry">用 ${id} 詢價</a>`), id);
  }
}
console.log("生日、婚禮與城市頁的精選照片、作品連結及詢價編號一致。");
