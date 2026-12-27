import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { observePerformance, summarizePerformance } from './performance-metrics.mjs';

// 使用本機既有 Playwright；不自動下載瀏覽器或套件。可用環境變數指定其他安裝位置。
const modulePath = process.env.PLAYWRIGHT_MODULE || '/opt/homebrew/lib/node_modules/@playwright/cli/node_modules/playwright-core/index.js';
const playwright = await import(pathToFileURL(modulePath));
const { chromium } = playwright.default || playwright;
const [base = 'http://127.0.0.1:4317', destination = 'dev-notes/performance/before'] = process.argv.slice(2);
const out = path.resolve(destination);
await mkdir(out, { recursive: true });
const settings = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, cpuRate: 4, windowMs: 10000, runs: 3 };
const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
const results = [];
try {
  for (const route of ['/', '/gallery/', '/contact/', '/cities/hanoi/', '/gallery/R049/']) {
    const samples = [];
    for (let run = 0; run < settings.runs; run++) {
      // 每次使用新 context、關閉快取；資料只保留本機，不允許分析請求。
      const context = await browser.newContext({ viewport: settings.viewport, deviceScaleFactor: settings.deviceScaleFactor });
      await context.addInitScript(observePerformance, settings.windowMs);
      await context.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: settings.latency, downloadThroughput: settings.downloadThroughput, uploadThroughput: settings.uploadThroughput, connectionType: 'cellular4g' });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: settings.cpuRate });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      const response = await page.goto(new URL(route, base).href, { waitUntil: 'commit' });
      if (!response.ok()) throw new Error(`${route} HTTP ${response.status()}`);
      // commit 時已經過一段網路等待，不能從此刻再多量完整的觀測時間。
      await page.waitForFunction(ms => performance.now() >= ms, settings.windowMs);
      samples.push(await page.evaluate(() => {
        const { lcp, cls, resources } = window.__readPerformance();
        const nav = performance.getEntriesByType('navigation')[0];
        // 瀏覽器將影片封面歸在 video；依實際圖片網址統計，避免少算首屏流量。
        const images = resources.filter(r => new URL(r.name).pathname.startsWith('/images/') && r.initiatorType !== 'other');
        const first = document.querySelector('main img[fetchpriority="high"]');
        const firstImageMs = images.find(r => r.name === first?.currentSrc)?.responseEnd ?? null;
        return { lcp, cls, ttfb: nav.responseStart, firstImageMs, bytes: resources.reduce((n, r) => n + r.transferSize, nav.transferSize), imageBytes: images.reduce((n, r) => n + r.transferSize, 0), requests: resources.length + 1, overflow: document.documentElement.scrollWidth > innerWidth, resources: resources.map(r => ({ url: new URL(r.name).pathname, type: r.initiatorType, endMs: r.responseEnd, bytes: r.transferSize })), images: [...document.images].filter(i => i.getBoundingClientRect().width).map(i => ({ src: i.currentSrc, natural: [i.naturalWidth, i.naturalHeight], display: [i.clientWidth, i.clientHeight], y: Math.round(i.getBoundingClientRect().y) })) };
      }));
      samples.at(-1).errors = errors;
      if (run === 0) await page.screenshot({ path: path.join(out, `${route.replaceAll('/', '_')}.png`) });
      await context.close();
    }
    const item = { route, ...summarizePerformance(samples), samples };
    results.push(item);
    console.log(JSON.stringify({ route, ...item.median, missingSamples: item.missingSamples }));
  }
  await writeFile(path.join(out, 'report.json'), JSON.stringify({ browser: browser.version(), base, settings, note: '本機固定條件實驗室比較；未包含正式站 CDN 壓縮或真實使用者 INP。', results }, null, 2) + '\n');
} finally { await browser.close(); }
