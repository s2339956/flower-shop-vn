import assert from 'node:assert/strict';
import vm from 'node:vm';
import { observePerformance, summarizePerformance } from './performance-metrics.mjs';

// 與 Playwright 一樣在獨立頁面執行初始化，分批交付事件，再模擬截止時尚未觸發的回呼。
const window = {};
let deliver;
const shift = (startTime, value, hadRecentInput = false) => ({ entryType: 'layout-shift', startTime, value, hadRecentInput });
const paint = startTime => ({ entryType: 'largest-contentful-paint', startTime });
const pending = [paint(10000), paint(10001), shift(10001, 1)];
vm.runInNewContext(`(${observePerformance})(10000)`, {
  window,
  localStorage: { setItem: (key, value) => assert.deepEqual([key, value], ['flower-shop-vn.analytics-consent', 'denied']) },
  performance: { getEntriesByType: () => [{ responseEnd: 10000 }, { responseEnd: 10001 }] },
  PerformanceObserver: class {
    constructor(callback) { deliver = entries => callback({ getEntries: () => entries }); }
    observe() {}
    takeRecords() { return pending.splice(0); }
  },
});
deliver([shift(0, 0.125), shift(900, 0.125), shift(1500, 1, true)]);
deliver([1900, 2800, 3700, 4600, 5500, 6400].map(time => shift(time, 0.125)));
deliver([shift(6900, 0.5)]);
const { lcp, cls, resources } = window.__readPerformance();
assert.equal(cls, 0.75, '相隔滿 1 秒或跨度滿 5 秒須分群，近期輸入不延長群組');
assert.equal(lcp, 10000);
assert.deepEqual(resources, [{ responseEnd: 10000 }]);

const samples = [600, 400, 500].map(ms => ({ lcp: ms, cls: 0, ttfb: 100, firstImageMs: ms, bytes: 50, imageBytes: 25, requests: 2 }));
const { median, missingSamples } = summarizePerformance(samples);
assert.equal(missingSamples, undefined, '完整樣本沿用原報告格式');
assert.deepEqual([median.firstImageMs, median.lcp, median.cls], [500, 500, 0]);
samples[1].firstImageMs = null;
for (const sample of samples) sample.lcp = null;
const partial = summarizePerformance(samples);
assert.deepEqual(partial.missingSamples, { firstImageMs: 1, lcp: 3 });
assert.deepEqual([partial.median.firstImageMs, partial.median.lcp, partial.median.ttfb], [null, null, 100]);
console.log('效能量測檢查通過，涵蓋 CLS 分群、導覽截止時間與缺樣中位數。');
