import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir, realpath, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

// 第三參數是已建置的基準專案根目錄；未指定時仍使用原 SEO 驗收的快照與固定檔清單。
const [before = 'http://127.0.0.1:4328', after = 'http://127.0.0.1:4329', baselineDir, reportDir] = process.argv.slice(2);
const evidence = baselineDir ? reportDir || 'dev-notes/layout-preservation' : 'dev-notes/seo-original-layout-20261106';
const output = `${evidence}/review`;
const original = baselineDir || `${evidence}/baseline`;
const digest = data => createHash('sha256').update(data).digest('hex');
const sitemap = await readFile('sitemap.xml', 'utf8');
const routes = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname);
let fixed, baselineCommit;
if (baselineDir) {
  assert.notEqual(await realpath(original), await realpath('.'), '請指定獨立的核准基準目錄');
  assert.notEqual(new URL(before).origin, new URL(after).origin, '兩份發布包須使用不同的預覽站');
  assert.equal(sitemap, await readFile(join(original, 'sitemap.xml'), 'utf8'), 'Sitemap 路由及日期不得改動');
  assert.ok(routes.includes('/') && new Set(routes).size === routes.length, 'Sitemap 須含首頁且路由不得重複');
  // 比對兩邊完整清單再核對內容，才能同時抓到誤增、刪除及同名換檔。
  async function mediaFiles(root) {
    const files = [];
    for (const dir of ['images', 'videos']) {
      for (const entry of await readdir(join(root, dir), { recursive: true, withFileTypes: true })) {
        assert.ok(!entry.isSymbolicLink(), `媒體不可使用符號連結：${entry.name}`);
        if (entry.isFile()) files.push(relative(root, join(entry.parentPath, entry.name)));
      }
    }
    return files.sort();
  }
  fixed = await mediaFiles(original);
  assert.deepEqual(await mediaFiles('.'), fixed, '圖片及影片檔案清單不得改動');
  for (const file of fixed) assert.equal(digest(await readFile(file)), digest(await readFile(join(original, file))), `${file} 內容不得改動`);
} else {
  if (!existsSync(`${evidence}/baseline-manifest.json`) || !existsSync(original)) {
    throw new Error(`缺少 ${evidence} 的歷史快照。改用隔離基準：node scripts/check-layout-preservation.mjs ${before} ${after} /核准基準專案目錄 [證據目錄]`);
  }
  const baseline = JSON.parse(await readFile(`${evidence}/baseline-manifest.json`, 'utf8'));
  baselineCommit = baseline.commit;
  fixed = Object.keys(baseline.files).filter(file =>
    /^(?:assets\/css\/|images\/|\.github\/workflows\/)/.test(file) ||
    ['scripts/site-components.mjs', 'wrangler.jsonc', '_headers', 'robots.txt'].includes(file));
  for (const file of fixed) assert.equal(digest(await readFile(file)), baseline.files[file].sha256, `${file} 不得改動`);
  assert.equal(routes.length, 119);
}

// 只允許指紋因內容改變；兩版引用各自核對來源與實體檔，不採信檔名或舊清單。
const verified = new Set();
async function assets(root, html) {
  const sources = [];
  for (const [tag] of html.matchAll(/<link\b(?=[^>]*\srel=["']stylesheet["'])[^>]*>|<script\b(?=[^>]*\ssrc=)[^>]*>/g)) {
    const url = tag.match(/\s(?:href|src)=["']([^"']+)["']/)?.[1];
    assert.ok(url, `缺少資產路徑：${tag}`);
    const match = url.match(/^\/assets\/versioned\/([\w-]+)-([a-f0-9]{12})\.(css|js)$/);
    assert.ok(match, `${url} 缺少有效資產指紋`);
    const [, name, hash, ext] = match;
    const file = join(root, url);
    if (!verified.has(file)) {
      const actual = digest(await readFile(file));
      assert.equal(actual.slice(0, 12), hash, `${file} 指紋不符`);
      assert.equal(actual, digest(await readFile(join(root, 'assets', ext, `${name}.${ext}`))), `${file} 與來源不符`);
      verified.add(file);
    }
    sources.push(tag.replace(`-${hash}.${ext}`, `.${ext}`));
  }
  return sources;
}

const normalize = text => text.replace(/\s+(?:id="site-navigation"|aria-controls="site-navigation")/g, '').replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
const shell = html => [
  html.match(/<header class="site-header">[\s\S]*?<\/header>/)?.[0],
  html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0],
  html.match(/<nav class="floating-contact"[\s\S]*?<\/nav>/)?.[0],
].map(value => { assert.ok(value, '共用版型不可缺少'); return baselineDir ? value : normalize(value); });
const pages = [...routes, '/404.html'];
const pageHashes = new Map();
for (const route of pages) {
  const file = route === '/' ? 'index.html' : route.endsWith('.html') ? route.slice(1) : `${route.slice(1)}index.html`;
  const old = await readFile(join(original, file), 'utf8');
  const current = await readFile(file, 'utf8');
  assert.deepEqual(shell(current), shell(old), `${route} 導覽、頁尾與浮動聯絡結構必須相同`);
  if (baselineDir) {
    assert.deepEqual(await assets('.', current), await assets(original, old), `${route} CSS 與 JS 引用不得改動`);
    pageHashes.set(route, { before: digest(old), after: digest(current) });
  } else assert.deepEqual([...current.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]),
    [...old.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]), `${route} 必須使用原 CSS`);
}

await mkdir(output, { recursive: true });
const runtime = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || '/opt/homebrew/lib/node_modules/@playwright/cli/node_modules/playwright-core/index.js'));
const browser = await (runtime.default || runtime).chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
const report = { baseline_commit: baselineCommit, baseline_dir: baselineDir, fixed_files: fixed.length, shell_pages: pages.length, checks: [], screenshots: [], external_requests_blocked: true };
const sampleRoutes = baselineDir ? pages : ['/', '/gallery/', '/gallery/R045/', '/services/birthday-flowers-vietnam/', '/cities/ho-chi-minh/', '/pricing/', '/ordering-policy/', '/blog/ho-chi-minh-same-day-flower-rules/'];
const screenshots = { '/': 'home', '/gallery/R045/': 'work-r045', '/ordering-policy/': 'policy' };
if (baselineDir) Object.assign(screenshots, { '/gallery/': 'gallery', '/faq/': 'faq', '/contact/': 'contact' });
try {
  for (const width of [375, 390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 1000 : 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    // 比較圖不載入任何外部分析服務，也不把檢查動作當訪客成效。
    await context.addInitScript(() => localStorage.setItem('flower-shop-vn.analytics-consent', 'denied'));
    await context.route('**/*', route => [new URL(before).origin, new URL(after).origin].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const route of sampleRoutes) {
      const readings = [];
      for (const [label, base] of [['before', before], ['after', after]]) {
        const response = await page.goto(new URL(route, base).href, { waitUntil: 'load' });
        if (baselineDir) {
          // 防止兩個預覽站誤指同一份包，讓不同版本的畫面比較失去意義。
          assert.equal(response.status(), 200, `${label} ${route} 預覽頁載入失敗`);
          assert.equal(digest(await response.body()), pageHashes.get(route)[label], `${label} ${route} 預覽內容與本機不符`);
        }
        await page.evaluate(() => document.fonts.ready);
        if (route !== '/gallery/' || baselineDir) {
          // 總覽僅截首屏，避免為截圖一次下載整份作品集。
          await page.locator('main img').evaluateAll((images, firstScreen) => Promise.all(images.map(async image => {
            if (firstScreen && (image.getBoundingClientRect().top >= innerHeight || !image.getClientRects().length)) return;
            image.loading = 'eager';
            await image.decode();
          })), route === '/gallery/');
        }
        readings.push(await page.evaluate(full => {
          const measure = selector => {
            const element = document.querySelector(selector);
            if (!element) return null;
            const bounds = element.getBoundingClientRect(), style = getComputedStyle(element);
            return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, position: style.position, font: style.fontFamily, color: style.color, background: style.backgroundColor };
          };
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            geometry: full && [...document.querySelectorAll('main, main > *, main section, main h1, main img, main video, main a, main button, main summary, main textarea')].map(element => {
              const { x, y, width, height } = element.getBoundingClientRect();
              return [element.tagName, x, y, width, height];
            }),
            videos: full && [...document.querySelectorAll('main video')].map(video => [video.querySelector('source')?.getAttribute('src'), video.dataset.poster || video.getAttribute('poster')]),
            header: measure('.site-header'), floating: measure('.floating-contact'),
            footer: measure('.site-footer'),
            hero: ['.hero-panel', '.hero-grid', '.hero-visual', '.hero-photo-main', '.hero-photo-side', '.hero-photo-small', '.hero-copy h1'].map(measure),
            mainSections: [...document.querySelector('main').children].filter(element => element.tagName === 'SECTION').map(element => element.className),
            images: [...document.querySelectorAll('main img')].map(image => ({ source: image.getAttribute('data-image-source') || image.getAttribute('src'), width: image.getAttribute('width'), height: image.getAttribute('height') })),
          };
        }, Boolean(baselineDir)));
        if (baselineDir || width === 390 || width === 1440) {
          const size = width === 390 ? 'mobile' : width === 1440 ? 'desktop' : `${width}px`;
          const name = screenshots[route];
          if (name) {
            // 首輪可見性回呼可能晚於 load。等瀏覽器完成排版及轉場，避免截到不同影格。
            await page.evaluate(async () => {
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              await Promise.all(document.getAnimations().map(animation => animation.finished));
            });
            const filename = `${label}-${name}-${size}.png`;
            await page.screenshot({ animations: 'disabled', path: `${output}/${filename}`, fullPage: name !== 'home' && name !== 'gallery' });
            report.screenshots.push(filename);
          }
          if (route === '/' && (baselineDir || label === 'after')) {
            const filename = `${label}-home-${size}-full.png`;
            await page.screenshot({ animations: 'disabled', path: `${output}/${filename}`, fullPage: true });
            report.screenshots.push(filename);
          }
        }
      }
      const [old, current] = readings;
      assert.equal(current.overflow, false, `${route} ${width}px 不可橫向溢出`);
      assert.deepEqual(current.header, old.header, `${route} ${width}px 導覽幾何/樣式不得變`);
      assert.deepEqual(current.floating, old.floating, `${route} ${width}px 聯絡按鈕位置/樣式不得變`);
      if (baselineDir) {
        assert.deepEqual(current.geometry, old.geometry, `${route} ${width}px 區塊、媒體與操作元件幾何不得變`);
        assert.deepEqual(current.videos, old.videos, `${route} 影片來源及封面不得變`);
        assert.deepEqual(current.footer, old.footer, `${route} ${width}px 頁尾幾何及樣式不得變`);
      } else {
        // 舊 SEO 驗收允許文案長度改變頁尾的 y。
        assert.deepEqual({ ...current.footer, y: 0 }, { ...old.footer, y: 0 }, `${route} ${width}px 頁尾樣式不得變`);
      }
      assert.deepEqual(current.mainSections, old.mainSections, `${route} 區塊順序與class不得變`);
      assert.deepEqual(current.images, old.images, `${route} 圖片來源與原始尺寸不得變`);
      if (route === '/') assert.deepEqual(current.hero, old.hero, `${width}px 首頁主視覺幾何不得變`);
      report.checks.push({ route, width, preserved: true });
    }
    await context.close();
  }
  report.status = 'PASS';
  await writeFile(`${evidence}/layout-report.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`原版型保留驗收通過：${fixed.length}固定檔案、${routes.length + 1}頁shell、${report.checks.length}組瀏覽器比較。`);
} finally { await browser.close(); }
