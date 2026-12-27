import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const SITE_URL = "https://flower-shop-vn.com";
const SEO_RELEASE_DATE = "2026-08-04";
const SHOPEE_GUIDE_URL = "https://shopee.tw/product/3151001/29700986020/";

// 只檢查實際部署的 index.html；備份與驗證檔不屬於內容頁。
async function findPages(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const pages = [];

  for (const entry of entries) {
    if ([".git", "backups", "node_modules", "dist", "dev-notes"].includes(entry.name)) continue;
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) pages.push(...await findPages(filePath));
    else if (entry.name === "index.html") pages.push(filePath);
  }

  return pages.sort();
}

function one(html, pattern, label, filePath) {
  const matches = [...html.matchAll(pattern)];
  assert.equal(matches.length, 1, `${filePath} 必須恰好有一個 ${label}`);
  return matches[0][1].trim();
}

function routeFor(filePath) {
  const directory = path.dirname(path.relative(ROOT, filePath));
  return directory === "." ? "/" : `/${directory}/`;
}

const pages = await findPages(ROOT);
const titles = new Set();
const descriptions = new Set();
const canonicals = new Set();
const pageDates = JSON.parse(await readFile('content/page-dates.json', 'utf8'));
const internalLinks = new Set();

// 共用服務導覽與兩個聯絡管道也要涵蓋 404 頁。
function checkFooter(html, file) {
  assert.equal((html.match(/<footer class="site-footer">/g) || []).length, 1, `${file} 必須恰好有一個共用 footer`);
  assert.equal((html.match(/<nav class="floating-contact"/g) || []).length, 1, `${file} 必須恰好有一個快速聯絡導覽`);
  const footer = one(html, /<footer class="site-footer">([\s\S]*?)<\/footer>/g, "頁尾", file);
  assert.equal(footer.split('href="/services/opening-stand-vietnam/"').length - 1, 1, file + " 缺少開幕花架服務");
  for (const [host, label] of [["line.me", "LINE"], ["zalo.me", "Zalo"]]) {
    const links = [...footer.matchAll(/<a class="footer-contact-link" href="([^"]+)"[^>]*>.*?<\/span>([^<]+)<\/a>/g)];
    assert.deepEqual(links.filter(a => new URL(a[1]).hostname === host).map(a => a[2]), ["用 " + label + " 詢價"], file + " 管道標示錯誤");
  }
}

for (const filePath of pages) {
  const html = await readFile(filePath, "utf8");
  const relativePath = path.relative(ROOT, filePath);
  checkFooter(html, relativePath);
  const expectedUrl = `${SITE_URL}${routeFor(filePath)}`;

  assert.doesNotMatch(html, /flower-shop-vn\.pages\.dev/, `${relativePath} 不得殘留舊 pages.dev 網域`);
  assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/, `${relativePath} 不得載入阻塞首屏的 Google Fonts`);
  assert.match(html, /<html lang="zh-Hant">/, `${relativePath} 的語系必須是 zh-Hant`);
  const title = one(html, /<title>([^<]+)<\/title>/g, "title", relativePath);
  const description = one(html, /<meta name="description" content="([^"]+)">/g, "description", relativePath);
  const canonical = one(html, /<link rel="canonical" href="([^"]+)">/g, "canonical", relativePath);
  const ogSiteName = one(html, /<meta property="og:site_name" content="([^"]+)">/g, "og:site_name", relativePath);
  one(html, /<meta property="og:title" content="([^"]+)">/g, "og:title", relativePath);
  one(html, /<meta property="og:description" content="([^"]+)">/g, "og:description", relativePath);
  const ogUrl = one(html, /<meta property="og:url" content="([^"]+)">/g, "og:url", relativePath);
  const ogImage = one(html, /<meta property="og:image" content="([^"]+)">/g, "og:image", relativePath);
  one(html, /<meta property="og:type" content="([^"]+)">/g, "og:type", relativePath);
  one(html, /<meta name="twitter:title" content="([^"]+)">/g, "twitter:title", relativePath);
  one(html, /<meta name="twitter:description" content="([^"]+)">/g, "twitter:description", relativePath);
  const twitterImage = one(html, /<meta name="twitter:image" content="([^"]+)">/g, "twitter:image", relativePath);
  const twitterCard = one(html, /<meta name="twitter:card" content="([^"]+)">/g, "twitter:card", relativePath);

  assert.equal(canonical, expectedUrl, `${relativePath} 的 canonical 路徑不正確`);
  assert.equal(ogSiteName, "越南花禮代訂所", `${relativePath} 的網站名稱不一致`);
  assert.equal(ogUrl, canonical, `${relativePath} 的 og:url 必須等於 canonical`);
  for (const imageUrl of new Set([ogImage, twitterImage])) {
    assert.ok(imageUrl.startsWith(`${SITE_URL}/`), `${relativePath} 的社群圖片必須使用主網域`);
    await access(path.join(ROOT, new URL(imageUrl).pathname.slice(1)));
  }
  assert.equal((html.match(/<h1\b/g) || []).length, 1, `${relativePath} 必須恰好有一個 H1`);
  assert.match(html, /<meta name="robots" content="index,follow,max-image-preview:large">/, `${relativePath} 缺少索引設定`);
  assert.equal(twitterCard, "summary_large_image", `${relativePath} 的 Twitter Card 類型不正確`);
  assert.match(html, new RegExp(`href="${SHOPEE_GUIDE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `${relativePath} 必須保留可見的 Shopee 指引連結`);

  // 每個站內 href 都必須指向實際存在的頁面或檔案，避免共用版面製造全站死鏈。
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const href = match[1];
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    const pathname = new URL(href, SITE_URL).pathname;
    const target = pathname.endsWith("/")
      ? path.join(ROOT, pathname.slice(1), "index.html")
      : path.join(ROOT, pathname.slice(1));
    await access(target);
    internalLinks.add(pathname);
  }

  const schemas = [...html.matchAll(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/g)];
  assert.ok(schemas.length > 0, `${relativePath} 缺少 JSON-LD`);
  for (const schema of schemas) {
    const graph = JSON.parse(schema[1])['@graph'];
    // 未另外覆寫日期的舊文章，應與頁面實際公布的更新日一致。
    const post = graph?.find(node => node['@type'] === 'BlogPosting');
    if (post) pageDates[routeFor(filePath)] ??= post.dateModified;
  }

  assert.ok(!titles.has(title), `${relativePath} 的 title 與其他頁重複`);
  assert.ok(!descriptions.has(description), `${relativePath} 的 description 與其他頁重複`);
  titles.add(title);
  descriptions.add(description);
  canonicals.add(canonical);
}

assert.ok(canonicals.has(`${SITE_URL}/ordering-policy/`), "必須發布訂購、變更與個資說明頁");

// 首屏圖片應優先載入；新素材只保留一份 WebP，避免重複保存同款原圖。
for (const relativePath of [
  "services/birthday-flowers-vietnam/index.html", "services/wedding-flowers-vietnam/index.html",
  "cities/hanoi/index.html", "cities/da-nang/index.html", "cities/ho-chi-minh/index.html",
  "pricing/index.html", "contact/index.html",
]) {
  const html = await readFile(path.join(ROOT, relativePath), "utf8");
  assert.match(html, /<img[^>]+fetchpriority="high"/, `${relativePath} 首屏圖片必須優先載入`);
}

// 檢查完整資產引用與已審閱清單，防止原圖、WebP、分享圖或影片重新混入。
const reviewedPhotos = new Set([
  "/images/gallery/2026/r048.webp",
  "/images/gallery/2026/r049.webp",
  "/images/gallery/2026/r050.webp",
  "/images/gallery/2026/o001.webp",
  "/images/gallery/2026/o002.webp",
  "/images/gallery/2026/o003.webp",
  "/images/gallery/2026/o004.webp",
  "/images/gallery/2026/o005.webp",
  "/images/gallery/2026/o006.webp",
  "/images/gallery/2026/o007.webp",
  "/images/gallery/2026/o008.webp",
  "/images/gallery/2026/o009.webp",
  "/images/gallery/2026/r047.webp",
  "/images/gallery/2026/r047-angle-2.webp",
  "/images/gallery/2026/r046.webp",
  "/images/gallery/2026/r045.webp",
  "/images/IMG_0980.JPG", "/images/IMG_0980.webp",
  "/images/IMG_4860.JPG", "/images/IMG_4860.webp",
  "/images/IMG_4865.JPG", "/images/IMG_4865.webp",
  "/images/gallery/2026/workshop-red-rose-bouquets.jpg",
  "/images/blog/2026/vietnam-flower-delivery-anh-yeu-em/anhWei-yeu-em.jpg",
  "/images/gallery/2026/r002.webp",
  "/images/gallery/2026/b001.webp",
  "/images/gallery/2026/v001.webp",
  "/images/gallery/2026/b006-angle-2.webp",
  "/images/gallery/2026/r040.webp",
  "/images/gallery/2026/r041.webp",
  "/images/gallery/2026/r042.webp",
  "/images/gallery/2026/m011.webp",
  "/images/gallery/2026/m012.webp",
  "/images/gallery/2026/b019.webp",
  "/images/gallery/2026/b020.webp",
  "/images/gallery/2026/b021.webp",
  "/images/gallery/2026/r043.webp",
  "/images/gallery/2026/r044.webp",
  "/images/gallery/2026/b018.webp",
  "/images/gallery/2026/r039.webp",
  "/images/gallery/2026/m010.webp",
  "/images/gallery/2026/r035.webp",
  "/images/gallery/2026/r036.webp",
  "/images/gallery/2026/r037.webp",
  "/images/gallery/2026/r038.webp",
  "/images/gallery/2026/b017.webp",
  "/images/gallery/2026/r022.webp",
  "/images/gallery/2026/r023.webp",
  "/images/gallery/2026/r024.webp",
  "/images/gallery/2026/b009.webp",
  "/images/gallery/2026/r025.webp",
  "/images/gallery/2026/r026.webp",
  "/images/gallery/2026/b010.webp",
  "/images/gallery/2026/b011.webp",
  "/images/gallery/2026/r027.webp",
  "/images/gallery/2026/r028.webp",
  "/images/gallery/2026/r029.webp",
  "/images/gallery/2026/b012.webp",
  "/images/gallery/2026/b013.webp",
  "/images/gallery/2026/b013-angle-2.webp",
  "/images/gallery/2026/b013-angle-2-clean-v1.webp",
  "/images/gallery/2026/b014.webp",
  "/images/gallery/2026/b015.webp",
  "/images/gallery/2026/r030.webp",
  "/images/gallery/2026/r031.webp",
  "/images/gallery/2026/r032.webp",
  "/images/gallery/2026/r032-angle-2.webp",
  "/images/gallery/2026/m007.webp",
  "/images/gallery/2026/r033.webp",
  "/images/gallery/2026/m008.webp",
  "/images/gallery/2026/b016.webp",
  "/images/gallery/2026/f013.webp",
  "/images/gallery/2026/f014.webp",
  "/images/gallery/2026/f015.webp",
  "/images/gallery/2026/f016.webp",
  "/images/gallery/2026/m009.webp",
  "/images/gallery/2026/r034.webp",
  "/images/gallery/2026/r003.webp",
  "/images/gallery/2026/r004.webp",
  "/images/gallery/2026/r005.webp",
  "/images/gallery/2026/r006.webp",
  "/images/gallery/2026/b002.webp",
  "/images/gallery/2026/r007.webp",
  "/images/gallery/2026/b003.webp",
  "/images/gallery/2026/b004.webp",
  "/images/gallery/2026/r008.webp",
  "/images/gallery/2026/r009.webp",
  "/images/gallery/2026/r010.webp",
  "/images/gallery/2026/r011.webp",
  "/images/gallery/2026/b005.webp",
  "/images/gallery/2026/r012.webp",
  "/images/gallery/2026/r013.webp",
  "/images/gallery/2026/r014.webp",
  "/images/gallery/2026/b006.webp",
  "/images/gallery/2026/b007.webp",
  "/images/gallery/2026/r015.webp",
  "/images/gallery/2026/b008.webp",
  "/images/gallery/2026/r016.webp",
  "/images/gallery/2026/r017.webp",
  "/images/gallery/2026/r018.webp",
  "/images/gallery/2026/r019.webp",
  "/images/gallery/2026/r020.webp",
  "/images/gallery/2026/r021.webp",
  "/images/gallery/2026/m005.webp",
  "/images/gallery/2026/m006.webp",
  "/images/gallery/2026/f001.webp",
  "/images/gallery/2026/f002.webp",
  "/images/gallery/2026/f003.webp",
  "/images/gallery/2026/f004.webp",
  "/images/gallery/2026/f005.webp",
  "/images/gallery/2026/f006.webp",
  "/images/gallery/2026/f007.webp",
  "/images/gallery/2026/f008.webp",
  "/images/gallery/2026/f009.webp",
  "/images/gallery/2026/f010.webp",
  "/images/gallery/2026/f011.webp",
  "/images/gallery/2026/f012.webp",
]);
// 衍生圖必須能追溯到已審閱的原始素材；不能以整個目錄放行取代來源驗證。
const imageManifest = JSON.parse(await readFile(path.join(ROOT, 'content/image-manifest.json'), 'utf8'));
for (const [source, info] of Object.entries(imageManifest)) {
  if (!reviewedPhotos.has(source)) continue;
  for (const variant of info.variants) reviewedPhotos.add(variant.src);
}
const socialImage = JSON.parse(await readFile(path.join(ROOT, 'content/social-image.json'), 'utf8'));
assert.ok(socialImage.sources.every(source => reviewedPhotos.has(source)), '分享圖必須源自已審閱照片');
reviewedPhotos.add(socialImage.src);
// 每件作品的分享 JPEG 必須追溯至該作品已審閱的主圖，不能共用無關縮圖。
const workSocial = JSON.parse(await readFile(path.join(ROOT, 'content/work-social-images.json'), 'utf8'));
for (const image of Object.values(workSocial)) {
  assert.ok(reviewedPhotos.has(image.source.split('?')[0]), '作品分享圖必須源自已審閱照片');
  reviewedPhotos.add(image.src);
}
// 影片只放行本次逐幀審閱後的兩個正式產物，不放行原始附件或整個目錄。
const reviewedVideos = new Set(["/videos/gallery/2026/r049-reference.mp4", "/videos/gallery/2026/r050-reference.mp4"]);
for (const filePath of pages) {
  const html = await readFile(filePath, "utf8");
  for (const match of html.matchAll(/(?:https:\/\/flower-shop-vn\.com)?(\/(?:images|videos)\/[^"\s<>]+)/g)) {
    // 圖片可帶內容版本參數；檔案存在與審閱清單仍以 pathname 驗證。
    const asset = new URL(match[1], SITE_URL).pathname;
    await access(path.join(ROOT, asset.slice(1)));
    assert.ok(asset.startsWith("/images/favicon_io/") || reviewedPhotos.has(asset) || reviewedVideos.has(asset), `${filePath} 引用了尚未審閱的素材：${asset}`);
  }
}
const gallery = await readFile(path.join(ROOT, "gallery/index.html"), "utf8");
const workCodes = [...gallery.matchAll(/id="work-([A-Z]\d{3})"/g)].map((match) => match[1]);
assert.equal(new Set(workCodes).size, workCodes.length, "作品編號不得重複");
assert.ok(["R001", "M001", "M002", "M003", "M004"].every((code) => workCodes.includes(code)), "已公開的作品編號必須保留");
const contact = await readFile(path.join(ROOT, 'contact/index.html'), 'utf8');
// body 控制分析、textarea 控制實際預填，兩份清單缺一不可。
for (const tag of ['body', 'textarea']) {
  const codes = one(contact, new RegExp('<' + tag + '\\b[^>]*\\sdata-work-codes="([^"]+)"', 'g'), tag + ' 作品清單', 'contact/index.html');
  assert.deepEqual(codes.split(','), workCodes, tag + ' 作品清單必須與作品集一致');
}
const galleryImages = [...gallery.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(galleryImages).size, galleryImages.length, "作品區相同圖片不得重複保存與展示");
for (const code of workCodes) assert.ok(gallery.includes(`href="/contact/?work=${code}#inquiry"`), `${code} 缺少詢價入口`);
for (const relativePath of ["services/funeral-flowers-vietnam/index.html", "services/opening-stand-vietnam/index.html"]) {
  const html = await readFile(path.join(ROOT, relativePath), "utf8");
  assert.match(html, /class="info-panel"/, `${relativePath} 必須提供訂購資訊`);
  assert.doesNotMatch(html, /<img\b/, `${relativePath} 不得用其他用途的作品照片代替`);
}

// 開幕服務入口須直接連到對應作品分類，避免使用者回到全部作品重新尋找。
assert.match(await readFile(path.join(ROOT, "services/opening-stand-vietnam/index.html"), "utf8"), /href="\/gallery\/#opening-stands"/, "開幕服務頁缺少開幕花架作品連結");

// Cloudflare Pages 會自動使用根目錄 404.html；錯誤頁不得進入搜尋索引。
const notFound = await readFile(path.join(ROOT, "404.html"), "utf8");
checkFooter(notFound, "404.html");
const openingBody = (await readFile("services/opening-stand-vietnam/index.html", "utf8")).split("<main")[1].split("</main>")[0];
for (const promise of ["5 個工作天", "前一天", "不接當日新單", "越南時間", "1,500 元起", "字牌", "轉帳"]) {
  assert.ok(openingBody.includes(promise), "開幕服務主文缺少 " + promise);
}
assert.ok(contact.includes("LINE 與 Zalo 使用不同"), "聯絡頁須說明管道差異");
assert.match(notFound, /<html lang="zh-Hant">/, "404 頁語系必須是 zh-Hant");
assert.match(notFound, /<meta name="robots" content="noindex,follow">/, "404 頁必須設定 noindex,follow");
assert.doesNotMatch(notFound, /<link rel="canonical"/, "404 頁不得宣告 canonical");
assert.equal((notFound.match(/<h1\b/g) || []).length, 1, "404 頁必須恰好有一個 H1");
assert.match(notFound, /href="\/"/, "404 頁必須能回到首頁");
assert.match(notFound, /href="\/contact\/"/, "404 頁必須能前往聯絡頁");

// sitemap 必須完整覆蓋所有可索引頁，不能混入舊網域或不存在的頁面。
const sitemap = await readFile(path.join(ROOT, "sitemap.xml"), "utf8");
const sitemapEntries = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
const sitemapUrls = new Set(sitemapEntries);
assert.equal(sitemapUrls.size, sitemapEntries.length, "sitemap 不得有重複 URL");
assert.deepEqual(sitemapUrls, canonicals, "sitemap URL 必須與所有頁面的 canonical 完全一致");
// 逐筆綁定網址與日期，全站總數相同仍可能有某頁缺少日期。
const entries = [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)];
assert.equal(entries.length, sitemapEntries.length);
for (const [, entry] of entries) {
  const url = one(entry, /<loc>([^<]+)<\/loc>/g, 'loc', 'sitemap.xml');
  const date = one(entry, /<lastmod>([^<]+)<\/lastmod>/g, 'lastmod', url);
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/, url);
  assert.ok(date >= SEO_RELEASE_DATE, url + ' 的 lastmod 早於網域 SEO 發布日');
  const route = new URL(url).pathname;
  const expected = pageDates[route] ?? (route.startsWith('/gallery/') ? pageDates['/gallery/'] : undefined);
  assert.equal(date, expected, url + ' 的 lastmod 與來源日期不同');
}

const robots = await readFile(path.join(ROOT, "robots.txt"), "utf8");
assert.match(robots, new RegExp(`Sitemap: ${SITE_URL.replaceAll(".", "\\.")}\\/sitemap\\.xml`), "robots.txt 必須指向主網域 sitemap");
assert.doesNotMatch(`${[...canonicals].join("\n")}\n${sitemap}\n${robots}`, /flower-shop-vn\.pages\.dev/, "正式 SEO 輸出不得殘留舊 pages.dev 網域");

// Cloudflare Web Analytics 需同時允許載入 beacon 與送出分析請求。
const headers = await readFile(path.join(ROOT, "_headers"), "utf8");
// 比對各指令中的完整來源，不能讓 connect-src 或同前綴主機代替 script-src。
const csp = one(headers, /^\s*Content-Security-Policy:\s*([^\n]+)/gm, 'Content-Security-Policy', '_headers');
const directives = csp.split(';').map(item => item.trim().split(/\s+/));
for (const [name, ...required] of [
  ['script-src', 'https://static.cloudflareinsights.com', 'https://www.googletagmanager.com', "'unsafe-inline'"],
  ['connect-src', 'https://cloudflareinsights.com', 'https://www.google-analytics.com'],
]) {
  const sources = directives.find(tokens => tokens[0] === name);
  for (const host of required) assert.ok(sources?.includes(host), name + ' 缺少 ' + host);
}
const assetsPolicy = headers.match(/\/assets\/\*([\s\S]*?)(?=\n\/|\s*$)/)?.[1] || "";
assert.match(assetsPolicy, /Cache-Control: public, max-age=0, must-revalidate/, "未版本化的 CSS 與 JS 必須每次重新驗證");

// 詢價模板採純前端複製，不收集或傳送顧客資料。
assert.match(contact, /data-copy-inquiry/, "聯絡頁必須提供一鍵複製詢價模板");
assert.match(contact, /data-inquiry-template/, "聯絡頁必須提供可直接編輯的詢價資料欄位");

// GA4 僅能由共用腳本在使用者同意後載入，並須提供隨時修改選擇的入口。
const mainScript = await readFile(path.join(ROOT, "assets", "js", "main.js"), "utf8");
const orderingPolicy = await readFile(path.join(ROOT, "ordering-policy", "index.html"), "utf8");
assert.match(mainScript, /G-W2RMKRVMKJ/, "共用腳本必須使用本站專用的 GA4 評估 ID");
assert.doesNotMatch(mainScript, /G-NFGV86CR3K/, "共用腳本不得再使用歸屬未確認的舊 GA4 評估 ID");
assert.match(mainScript, /if \(consent === "granted"\) loadAnalytics\(\)/, "GA4 必須只在使用者同意後自動載入");
assert.match(mainScript, /ad_personalization: "denied"/, "GA4 必須停用廣告個人化");
assert.match(mainScript, /ga-disable-/, "撤回同意後必須使用 Google 官方停用旗標阻止資料傳送");
assert.match(mainScript, /分析偏好設定/, "頁尾必須提供分析偏好設定入口");
assert.match(orderingPolicy, /只有在你按下「允許分析」後/, "個資說明必須揭露 GA4 的同意後載入方式");

console.log(`SEO 檢查通過：${pages.length} 個頁面、${internalLinks.size} 個站內連結目標，metadata、JSON-LD、robots 與 sitemap 一致。`);
