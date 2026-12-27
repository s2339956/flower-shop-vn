// Playwright 將此函式送入頁面執行，所有時間都以該次導覽的起點為準。
export function observePerformance(windowMs) {
  localStorage.setItem('flower-shop-vn.analytics-consent', 'denied');
  let lcp = null, cls = 0, score = 0, firstShift, lastShift;
  function record(entries) {
    for (const entry of entries) {
      const time = entry.startTime;
      if (time > windowMs) continue;
      if (entry.entryType === 'largest-contentful-paint') {
        lcp = time;
      } else if (!entry.hadRecentInput) {
        // CLS 只取最大群組。相隔滿 1 秒或群組滿 5 秒就另起一組。
        if (firstShift === undefined || time - lastShift >= 1000 || time - firstShift >= 5000) {
          firstShift = time;
          score = 0;
        }
        lastShift = time;
        score += entry.value;
        cls = Math.max(cls, score);
      }
    }
  }
  const observer = new PerformanceObserver(list => record(list.getEntries()));
  observer.observe({ type: 'largest-contentful-paint', buffered: true });
  observer.observe({ type: 'layout-shift', buffered: true });
  window.__readPerformance = () => {
    // 截止前已產生、但回呼尚未取走的事件也要納入。
    record(observer.takeRecords());
    const resources = performance.getEntriesByType('resource').filter(r => r.responseEnd <= windowMs);
    return { lcp, cls, resources };
  };
}

export function summarizePerformance(samples) {
  const median = {}, missingSamples = {};
  for (const key of ['lcp', 'cls', 'ttfb', 'firstImageMs', 'bytes', 'imageBytes', 'requests']) {
    const values = samples.map(s => s[key]).filter(Number.isFinite);
    // 固定量三次，缺樣保留原始資料，不把 null 排成零或縮小比較分母。
    if (values.length !== samples.length) {
      missingSamples[key] = samples.length - values.length;
      median[key] = null;
    } else {
      median[key] = values.sort((a, b) => a - b)[1];
    }
  }
  return Object.keys(missingSamples).length ? { median, missingSamples } : { median };
}
