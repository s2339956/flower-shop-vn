import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { catalog, workCodes } from './site-components.mjs';
const photoCount = catalog.flatMap(group => group.works.flatMap(work => work.photos)).length;
const runtime = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || '/opt/homebrew/lib/node_modules/@playwright/cli/node_modules/playwright-core/index.js'));
const { chromium } = runtime.default || runtime;
const base = process.argv[2] || 'http://127.0.0.1:4318';
// 每輪驗收可指定獨立目錄，保留先前原版與候選的證據。
const output = process.argv[3] || 'dev-notes/browser';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
const findings = [];
const errors = [];
const requests = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await context.route('**/*', route => {
    requests.push(route.request().url());
    return new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const go = async route => { await page.goto(new URL(route, base).href); await page.waitForTimeout(150); };
  // 首訪提示應在畫面內，兩個選項同等可用，無須先選就能繼續操作。
  const expectConsent = async () => {
    const banner = page.locator('.analytics-consent');
    assert.equal(await banner.count(), 1);
    const bounds = await banner.boundingBox();
    assert.ok(bounds && bounds.y >= 96 && bounds.y + bounds.height <= page.viewportSize().height, '分析提示應在導覽下方的首屏');
    const actions = banner.locator('button');
    assert.equal(await actions.count(), 2);
    assert.equal(await banner.locator('a').getAttribute('href'), '/ordering-policy/');
    const widths = await actions.evaluateAll(buttons => buttons.map(b => b.clientWidth));
    assert.ok(Math.abs(widths[0] - widths[1]) <= 1, '兩項選擇須等寬');
    for (const action of await actions.all()) {
      assert.ok(await action.evaluate(e => {
        const r = e.getBoundingClientRect();
        return r.height >= 44 && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), '同意與拒絕都須可直接操作');
    }
  };
  await go('/');
  await expectConsent();
  assert.equal(await page.locator('h1').innerText(), '越南送花，用中文就能安排。');
  assert.equal(await page.locator('.analytics-consent').evaluate(e => getComputedStyle(e).position), 'relative');
  assert.ok(!requests.some(url => /googletagmanager|google-analytics/.test(url)), '未同意不得發出 GA4 請求');
  await page.locator('[data-nav-toggle] span').first().click();
  assert.equal(await page.locator('[data-nav-toggle]').getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-nav-toggle]').getAttribute('aria-expanded'), 'false');
  await page.screenshot({ path: `${output}/home-mobile.png` });
  findings.push('首頁、同意前零 GA4 請求、漢堡子元素點擊及 Escape 正常');

  await go('/gallery/');
  assert.equal(await page.locator('.portfolio-work').count(), workCodes.length);
  assert.equal(await page.locator('.portfolio-work img').count(), photoCount);
  await page.screenshot({ path: `${output}/gallery-mobile.png` });
  // 分開核對封面與影片本體，避免只檢查 preload 屬性而漏掉首屏實際請求。
  const videos = page.locator('.work-video video');
  assert.equal(await videos.count(), catalog.flatMap(group => group.works.flatMap(work => work.videos || [])).length);
  // 390px 首屏不得因 R049 進入舊的 320px 範圍，就多下載 640w 封面。
  for (const video of await videos.all()) {
    // 作品照可能選到同一網址，依發起者區分原生封面和作品照。
    assert.ok(await video.evaluate(v => !performance.getEntriesByType('resource').some(
      r => r.initiatorType === 'video' && new URL(r.name).pathname === v.dataset.poster
    )), '手機首屏提前要求影片封面');
    assert.ok((await video.getAttribute('poster')).startsWith('data:'), '遠離畫面時不應載入封面');
    await video.evaluate(async v => {
      const preview = new Image();
      const background = getComputedStyle(v).backgroundImage;
      if (!background.startsWith('url("data:image/webp;base64,')) throw Error('缺少同款內嵌預覽');
      preview.src = background.slice(5, -2);
      await preview.decode();
    });
  }
  for (const video of await videos.all()) {
    await video.scrollIntoViewIfNeeded();
    await page.waitForFunction(v => v.getAttribute('poster') === v.dataset.poster, await video.elementHandle(), { timeout: 5000 });
    await video.evaluate(async v => {
      const image = new Image();
      image.src = v.poster;
      await image.decode();
    });
    assert.equal(await video.getAttribute('poster'), await video.getAttribute('data-poster'));
  }
  assert.ok(!requests.some(url => url.endsWith('.mp4')), '未播放前不應下載影片');
  findings.push('手機首屏無額外封面請求，內嵌預覽及捲動後的封面可解碼，未播放前無 MP4 請求');
  await page.locator('[data-gallery-filter="money-bouquets"]').click();
  assert.equal(await page.locator('.portfolio-work:visible').count(), 12);
  await page.locator('[data-gallery-filter="vase-arrangements"]').click();
  assert.equal(await page.locator('.portfolio-work:visible').count(), 1);
  await page.goBack();
  assert.equal(await page.locator('.portfolio-work:visible').count(), 12);
  await page.locator('[data-gallery-filter="all"]').click();
  await page.locator('[data-work-search]').fill('R040');
  assert.equal(await page.locator('.portfolio-work:visible').count(), 1);
  const imageLink = page.locator('#work-R040 > a').first();
  await imageLink.click();
  const dialog = page.locator('dialog');
  assert.equal(await dialog.evaluate(e => e.open), true);
  await page.waitForFunction(() => document.querySelector('dialog img')?.naturalWidth > 0);
  assert.ok((await dialog.locator('figcaption').innerText()).includes('R040'));
  assert.equal(await dialog.locator('a[href*="/contact/"]').getAttribute('href'), '/contact/?work=R040#inquiry');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await dialog.getByRole('button', { name: /複製作品連結/ }).click();
  assert.ok((await dialog.locator('[role="status"]').innerText()).includes('https://flower-shop-vn.com/gallery/R040/'));
  await page.screenshot({ path: `${output}/lightbox-mobile.png` });
  await page.keyboard.press('Escape');
  assert.equal(await dialog.evaluate(e => e.open), false);
  assert.equal(await imageLink.evaluate(e => e === document.activeElement), true);
  await page.locator('[data-work-search]').fill('no-such-work');
  assert.equal(await page.locator('.portfolio-work:visible').count(), 0);
  await page.evaluate(() => { location.hash = 'work-B006'; });
  await page.waitForFunction(() => document.querySelector('[data-work-search]').value === '');
  assert.equal(await page.locator('#work-B006').isVisible(), true);
  await page.locator('#work-B006 > a').click();
  await dialog.getByRole('button', { name: /下一張/ }).click();
  assert.ok((await dialog.locator('img').getAttribute('src')).includes('b006-angle-2'));
  assert.equal(await dialog.locator('a[href*="/contact/"]').innerText(), '用 B006 詢價');
  await page.keyboard.press('Escape');
  findings.push('作品分類、返回、搜尋、空結果、深連結、放大、另一角度、關閉焦點回復正常');

  // 只攔截放大原圖，縮圖照常載入，驗證網路失敗時仍有明確備援。
  await page.route('**/images/gallery/2026/r040.webp', route => route.abort());
  await go('/gallery/');
  await page.locator('#work-R040 > a').click();
  await page.locator('.gallery-lightbox-original').waitFor({ state: 'visible' });
  assert.ok((await page.locator('.gallery-lightbox-status').innerText()).includes('載入失敗'));
  await page.keyboard.press('Escape');
  await page.unroute('**/images/gallery/2026/r040.webp');
  findings.push('放大圖片失敗提供原圖備援，複製拒絕提供正式作品網址');

  // 控制剪貼簿完成時機，讓實際操作先換圖或改稿，避免依賴固定等待時間。
  const startCopy = async (button, expected) => {
    await page.evaluate(() => {
      window.pendingCopy = null;
      navigator.clipboard.writeText = text => new Promise((resolve, reject) => {
        window.pendingCopy = { text, resolve, reject };
      });
    });
    await button.click();
    assert.equal(await page.evaluate(() => window.pendingCopy?.text), expected);
  };
  const finishCopy = result => page.evaluate(key => window.pendingCopy[key](), result);
  await go('/gallery/');
  const copyLink = dialog.getByRole('button', { name: '複製作品連結' });
  const status = dialog.locator('[role="status"]');
  await page.locator('#work-R045 > a').click();
  await startCopy(copyLink, 'https://flower-shop-vn.com/gallery/R045/');
  await dialog.getByRole('button', { name: '下一張' }).click();
  assert.match(await dialog.locator('figcaption').innerText(), /R046/);
  await finishCopy('resolve');
  assert.equal(await status.textContent(), '', '換圖後不可顯示上一款的成功提示');
  await startCopy(copyLink, 'https://flower-shop-vn.com/gallery/R046/');
  await page.keyboard.press('Escape');
  await page.locator('#work-R045 > a').click();
  await finishCopy('reject');
  assert.equal(await status.textContent(), '', '重開燈箱後不可提供上一款的手動複製網址');
  await page.keyboard.press('Escape');

  // 以實際可見範圍驗證手機動線，避免只檢查元素存在卻仍要捲動。
  for (const [width, height] of [[375, 812], [390, 844]]) {
    await page.setViewportSize({ width, height });
    // 一般動畫下，卡片即使有尺寸也可能仍是透明的，需同時驗證首排已淡入。
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await go('/gallery/R048/');
    assert.ok(await page.locator('.work-detail .portfolio-work').evaluate(el =>
      el.getBoundingClientRect().top < innerHeight && getComputedStyle(el).opacity === '1'
    ), '首屏已露出的作品不可被進場動畫藏起來');
    await go('/gallery/');
    await expectConsent();
    await page.waitForFunction(() => [...document.querySelectorAll('.portfolio-work')].slice(0, 2)
      .every(card => getComputedStyle(card).opacity === '1' && card.querySelector('img').naturalWidth > 0),
      null, { timeout: 5000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const first = page.locator('.portfolio-work').first();
    const photo = await first.locator('img').first().boundingBox();
    assert.ok(photo && photo.y + 100 <= height, `${width}px 首屏應露出至少 100px 作品照`);
    const code = workCodes[0];
    const ask = first.locator('a[href^="/contact/"]');
    assert.equal(await ask.innerText(), `用 ${code} 詢價`);
    await ask.click();
    await page.waitForURL('**/contact/**');
    await page.waitForFunction(() => location.hash === '#inquiry' && !location.search);
    await expectConsent();
    const controls = page.locator('[data-selected-work], [data-copy-inquiry], #inquiry a[target="_blank"]');
    assert.equal(await controls.count(), 4);
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      assert.ok(box && box.y >= 96 && box.y + box.height <= height, `${width}px 作品、複製與兩個客服入口應同屏`);
    }
    await page.reload();
    const text = page.locator('[data-inquiry-template]');
    assert.ok((await text.inputValue()).includes(code), '重整後應保留白名單作品碼');
    assert.doesNotMatch(await text.inputValue(), /收件人姓名|收件人電話|完整地址/);
    await page.evaluate(() => { navigator.clipboard.writeText = async value => { window.copied = value; }; });
    await page.locator('[data-copy-inquiry]').click();
    assert.equal(await page.evaluate(() => window.copied), await text.inputValue());
    const edited = (await text.inputValue()).replace('送花用途：', '送花用途：生日');
    await text.fill(edited);
    await page.locator('[data-add-delivery]').click();
    assert.ok((await text.inputValue()).startsWith(edited), '補欄位不得清除初詢內容');
    assert.match(await text.inputValue(), /完整地址：[\s\S]*收件人電話：[\s\S]*卡片內容：/);
    await page.locator('[data-copy-inquiry]').click();
    assert.equal(await page.evaluate(() => window.copied), await text.inputValue());
  }
  findings.push('375、390px 首屏花照、作品碼與雙渠道同屏、重整、短版及補欄位模擬複製正常');

  // 使用一般動畫驗證定位途經頁首時不提前載圖，並核對重整與回捲後的實際請求。
  const hero = page.locator('.image-card img');
  const heroRequests = () => page.evaluate(() => performance.getEntriesByType('resource')
    .filter(entry => entry.name.includes('/images/responsive/f002-')).length);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await go('/contact/?work=R045#inquiry');
  await page.waitForFunction(() => document.querySelector('#inquiry').getBoundingClientRect().top < 150);
  await page.waitForTimeout(350);
  assert.equal(await heroRequests(), 0, '帶碼定位不應下載 F002 清晰圖');
  assert.ok(await hero.evaluate(img => img.currentSrc.startsWith('data:image/webp') && img.naturalWidth > 0));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.waitForTimeout(350);
  assert.equal(await heroRequests(), 0, '重整後保留作品編號時仍應延後載入');
  await hero.evaluate(img => img.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.waitForFunction(() => {
    const img = document.querySelector('.image-card img');
    return img.complete && img.currentSrc.includes('/f002-') && img.naturalWidth > 0;
  });
  assert.equal(await heroRequests(), 1, '回捲應只下載一張匹配尺寸的主圖');
  await go('/contact/');
  assert.equal(await heroRequests(), 1, '直接開啟聯絡頁仍須載入主圖');
  findings.push('F002 直接載入、帶碼定位、重整與回捲時機正確');

  // 同款可能出現在不同頁面。驗證實際點擊、重整和回選時使用頁面來源，不能從作品猜測。
  const sources = [
    ['/services/birthday-flowers-vietnam/', '', '生日'],
    ['/services/wedding-flowers-vietnam/', '', ''],
    ['/cities/', '', ''],
    ['/cities/ho-chi-minh/', '胡志明市', ''],
    ['/cities/hanoi/', '河內', ''],
    ['/cities/da-nang/', '峴港', ''],
  ];
  for (const [route, city, purpose] of sources) {
    await go(route);
    await page.locator('#work-picks article .button').first().click();
    await page.waitForURL('**/contact/#inquiry');
    const value = await page.locator('[data-inquiry-template]').inputValue();
    assert.ok(value.includes(`收件城市或區域：${city}\n希望送達日期與時段（越南時間）：\n送花用途：${purpose}\n`), route);
    await page.reload();
    assert.equal(await page.locator('[data-inquiry-template]').inputValue(), value);
    // 從詢價區重看同款，再次詢價也要保留原本來源。共用作品不能靠編號推斷城市。
    await page.locator('[data-selected-work] a').first().click();
    await page.waitForURL(url => url.pathname.startsWith('/gallery/') && !url.search);
    await page.locator('.work-detail-heading a[href^="/contact/?work="]').click();
    await page.waitForURL('**/contact/#inquiry');
    assert.equal(await page.locator('[data-inquiry-template]').inputValue(), value, route);
    await page.locator('[data-selected-work] a').last().click();
    await page.waitForURL(new URL(route + '#work-picks', base).href);
    await page.locator('#work-picks h2').waitFor({ state: 'visible' });
  }
  // 先進作品詳情再從燈箱詢價，分享及複製的作品連結仍不帶來源。
  await go('/cities/hanoi/');
  await page.locator('#work-picks article > a').first().click();
  // 等目標頁的燈箱初始化後再點，避免切頁時誤開無腳本的原圖入口。
  await page.waitForURL(url => url.pathname.startsWith('/gallery/') && !url.search);
  await page.locator('dialog').waitFor({ state: 'attached' });
  await page.locator('.portfolio-work > a').first().click();
  await page.locator('dialog a[href^="/contact/"]').click();
  await page.waitForURL('**/contact/#inquiry');
  assert.match(await page.locator('[data-inquiry-template]').inputValue(), /收件城市或區域：河內/);
  assert.equal(await page.locator('[data-selected-work] a').last().getAttribute('href'), '/cities/hanoi/#work-picks');
  for (const bad of ['https%3A%2F%2Fevil.example', 'hanoi', 'birthday&via=danang']) {
    await go(`/contact/?work=R045&via=${bad}#inquiry`);
    assert.equal(await page.locator('[data-selected-work] a').last().getAttribute('href'), '/gallery/');
    assert.doesNotMatch(await page.locator('[data-inquiry-template]').inputValue(), /河內|生日|峴港|evil/);
  }
  findings.push('六頁預填、越南時間、重整與回選、詳情頁燈箱及無效來源備援通過');

  // 同一花架從一般分類或開幕服務進入，只有後者可套用用途及回選分類。
  const standRoute = new URL('/gallery/#opening-stands', base).href;
  const stands = page.locator('#opening-stands .case-card-body .button');
  const standCount = catalog.find(group => group.id === 'opening-stands').works.length;
  // 從目標分類直接進站及重整時，玫瑰不可先下載。以實際請求核對，避免只看 DOM。
  const assertStandImages = async () => {
    await page.waitForFunction(() => {
      const photos = [...document.querySelectorAll('#opening-stands .stand-preview img')];
      return photos.length && photos.every(img => img.complete && img.naturalWidth > 0);
    });
    const paths = await page.evaluate(() => performance.getEntriesByType('resource')
      .map(r => new URL(r.name).pathname).filter(path => path.startsWith('/images/responsive/')));
    assert.ok(paths.length > 0 && paths.every(path => /\/o\d{3}-/.test(path)), `花架混入其他圖片：${paths}`);
    assert.equal(new Set(paths).size, paths.length, '不可重複下載花架縮圖');
    const last = page.locator('#opening-stands .stand-preview img').last();
    assert.ok(await last.evaluate(img => img.currentSrc.startsWith('data:image/webp')), '遠端花架只需同款預覽');
  };
  await go('/gallery/#opening-stands');
  await assertStandImages();
  assert.ok(!(await stands.first().getAttribute('href')).includes('via='));
  await go('/services/opening-stand-vietnam/');
  await page.locator('main a[href$="#opening-stands"]').click();
  await page.waitForURL(standRoute);
  await page.reload();
  await assertStandImages();
  // 模擬清晰圖取得失敗，確認最後一款仍可查看同款小圖及原生詢價入口。
  const lastStand = page.locator('#opening-stands .stand-preview img').last();
  const lastUrl = await lastStand.evaluate(img => img.currentSrc);
  const standPattern = '**/images/responsive/' + catalog.find(group => group.id === 'opening-stands').works.at(-1).id.toLowerCase() + '-*.webp';
  await page.route(standPattern, route => route.abort());
  await lastStand.evaluate(img => img.scrollIntoView({block:'center',behavior:'instant'}));
  await page.waitForFunction(([img, src]) => !img.previousElementSibling && img.complete && img.naturalWidth > 0 && img.currentSrc === src, [await lastStand.elementHandle(), lastUrl]);
  await page.unroute(standPattern);
  await page.locator('[data-work-search]').fill('O007');
  assert.equal(await page.locator('.portfolio-work:visible').count(), 1);
  await page.locator('[data-work-search]').fill('');
  findings.push('開幕花架按距離載圖、無多餘玫瑰請求、失敗備援及搜尋正常');
  assert.equal(await stands.count(), standCount);
  for (const link of await stands.all()) assert.match(await link.getAttribute('href'), /&via=opening#inquiry$/);
  await stands.first().click();
  await page.waitForURL('**/contact/#inquiry');
  const standTemplate = page.locator('[data-inquiry-template]');
  assert.match(await standTemplate.inputValue(), /送花用途：開幕祝賀/);
  assert.doesNotMatch(await standTemplate.inputValue(), /via=/);
  await page.locator('[data-selected-work] a').first().click();
  await page.waitForURL(url => url.pathname.startsWith('/gallery/') && !url.search);
  await page.locator('.case-card-body .button').first().click();
  await page.waitForURL('**/contact/#inquiry');
  assert.match(await standTemplate.inputValue(), /送花用途：開幕祝賀/);
  await page.locator('[data-selected-work] a').last().click();
  await page.waitForURL(standRoute);
  assert.equal(await page.locator('.portfolio-work:visible').count(), standCount);
  await page.locator('[data-gallery-filter="all"]').click();
  assert.ok(!(await stands.first().getAttribute('href')).includes('via='));
  await page.goBack();
  await page.waitForURL(standRoute);
  assert.match(await stands.first().getAttribute('href'), /&via=opening#inquiry$/);
  await go('/contact/?work=R045&via=opening#inquiry');
  assert.doesNotMatch(await standTemplate.inputValue(), /開幕祝賀/);
  assert.equal(await page.locator('[data-selected-work] a').last().getAttribute('href'), '/gallery/');
  findings.push('六頁重看保留來源，開幕分類回選、重整、切換、歷史返回及非花架備援正常');

  await go('/contact/?work=R040#inquiry');
  assert.ok((await page.locator('[data-inquiry-template]').inputValue()).includes('R040（https://flower-shop-vn.com/gallery/R040/）'));
  assert.ok((await page.locator('[data-selected-work]').innerText()).includes('R040'));
  const copyButton = page.locator('[data-copy-inquiry]');
  const draft = page.locator('[data-inquiry-template]');
  const copyStatus = page.locator('[data-copy-status]');
  await startCopy(copyButton, await draft.inputValue());
  await draft.fill('更新詢價內容');
  await finishCopy('resolve');
  assert.equal(await copyStatus.textContent(), '', '編輯後不可顯示舊內容複製成功');
  await startCopy(copyButton, '更新詢價內容');
  await page.locator('[data-add-delivery]').click();
  const caret = await draft.evaluate(e => e.selectionStart);
  await finishCopy('reject');
  assert.match(await copyStatus.textContent(), /重新複製/, '補欄後不可被舊失敗提示覆蓋');
  assert.ok(await draft.evaluate((e, caret) => e === document.activeElement
    && e.selectionStart === caret && e.selectionEnd === caret, caret), '補欄後保留地址輸入位置');
  findings.push('延遲複製回覆不干擾換圖、燈箱重開、改稿及補欄');
  // 模擬瀏覽器拒絕剪貼簿，不寫入使用者剪貼簿或傳送詢價。
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await page.locator('[data-copy-inquiry]').click();
  assert.ok((await page.locator('[data-copy-status]').innerText()).includes('手動複製'));
  assert.ok(await page.locator('[data-inquiry-template]').evaluate(e => e.selectionStart === 0 && e.selectionEnd === e.value.length));
  await go('/contact/?work=M999#inquiry');
  assert.ok(!(await page.locator('[data-inquiry-template]').inputValue()).includes('M999'));
  assert.ok((await page.locator('[data-copy-status]').innerText()).includes('找不到'));
  findings.push('作品預填、未知編號拒絕、剪貼簿拒絕備援正常');

  for (const width of [375, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    for (const route of ['/', '/gallery/', '/contact/', '/cities/hanoi/']) {
      await go(route);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} ${width}px 橫向溢出`);
    }
    if (width === 1440) { await go('/'); await page.screenshot({ path: `${output}/home-desktop.png` }); }
  }
  findings.push('375、390、768、1440px 四種寬度，四個主要頁面無橫向溢出');
  // 在隔離頁面攔截標籤，不下載 Google SDK，也不向真實 GA4 傳送事件。
  await page.setViewportSize({ width: 390, height: 844 });
  const banner = page.locator('.analytics-consent');
  const settings = page.locator('.analytics-settings-button');
  const deny = page.locator('[data-analytics-deny]');
  const allow = page.locator('[data-analytics-allow]');
  const events = () => page.evaluate(() => (window.dataLayer || []).filter(x => x[0] === 'event').map(x => x[1]));
  let tags = 0;
  await page.route('https://www.googletagmanager.com/gtag/js**', route => {
    tags++;
    return route.fulfill({ contentType: 'application/javascript', body: '' });
  });
  await go('/gallery/');
  assert.ok(!requests.some(url => /googletagmanager|google-analytics/.test(url)));
  // 只在本機測試環境建立假 Cookie；不得動到其他服務或其他評估 ID。
  const cookieNames = () => page.evaluate(() => document.cookie.split('; ').map(pair => pair.split('=')[0]));
  const seedCookies = () => page.evaluate(() => {
    for (const name of ['_ga', '_ga_W2RMKRVMKJ', '_ga_OTHER', 'site_pref']) document.cookie = name + '=sample; Path=/';
  });
  const checkCleared = async () => {
    const names = await cookieNames();
    assert.ok(!names.includes('_ga') && !names.includes('_ga_W2RMKRVMKJ'), '拒絕或撤回後須清除本站 GA Cookie');
    assert.ok(names.includes('_ga_OTHER') && names.includes('site_pref'), '不應清掉其他 Cookie');
  };
  await deny.click();
  await seedCookies();
  await go('/contact/?work=R048#inquiry');
  await checkCleared();
  assert.equal(await banner.isVisible(), false);
  assert.equal(tags, 0);
  await settings.click();
  assert.ok(await banner.evaluate(el => el === document.activeElement && el.parentElement === document.body));
  const intercepted = page.waitForResponse('https://www.googletagmanager.com/gtag/js**');
  await allow.click();
  await intercepted;
  assert.ok(await settings.evaluate(el => el === document.activeElement));
  assert.deepEqual(await events(), ['page_view']);
  await seedCookies();
  assert.ok((await cookieNames()).includes('_ga_W2RMKRVMKJ'));
  await settings.click();
  await deny.click();
  await checkCleared();
  await page.evaluate(() => { navigator.clipboard.writeText = async () => {}; });
  await page.locator('[data-copy-inquiry]').click();
  assert.deepEqual(await events(), ['page_view'], '撤回後不得再計入複製');
  await settings.click();
  await allow.click();
  assert.deepEqual(await events(), ['page_view'], '同頁重新允許不得補送或重複計數');
  assert.equal(tags, 1);
  assert.ok(!requests.some(url => /google-analytics/.test(url)));
  findings.push('首訪兩選項可見、跨頁拒絕、頁尾重新開啟與焦點還原、撤回及同頁重複允許正常');

  // 測試時只擋導頁，不修改正式監聽。確認帶 via 的入口與一般導覽不會混計。
  for (const route of ['/', '/services/opening-stand-vietnam/', '/cities/hanoi/', '/pricing/', '/gallery/']) {
    await go(route);
    await page.evaluate(() => document.addEventListener('click', e => {
      if (e.target.closest('a')) e.preventDefault();
    }, true));
    await page.locator('header a.nav-cta').evaluate(a => a.click());
    assert.deepEqual(await events(), ['page_view'], '一般導覽不可當詢價');
    const button = page.locator('main a.button[href^="/contact/"]:not([href*="work="])').first();
    await button.click();
    assert.deepEqual(await events(), ['page_view', 'inquiry_start'], route + ' 一般詢價應計一次');
    await page.locator('footer a[href*="line.me"]').click();
    await page.locator('footer a[href*="zalo.me"]').click();
    const channels = await page.evaluate(() => window.dataLayer.filter(x => x[1] === 'contact_click').map(x => x[2].channel));
    assert.deepEqual(channels, ['line', 'zalo']);
  }
  findings.push('五頁一般詢價與導覽分流、LINE 和 Zalo 渠道正確');

  // 暫停延遲主腳本，驗證提示在第一個版面就有正確尺寸，並非靠移動其他內容插入。
  const early = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const firstVisit = await early.newPage();
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  await early.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(base).origin) return route.abort();
    if (/\/main-[a-f0-9]+\.js$/.test(url.pathname)) await paused;
    return route.continue();
  });
  try {
    await firstVisit.goto(base + '/gallery/', { waitUntil: 'commit' });
    await firstVisit.locator('[data-gallery-controls]').waitFor();
    const top = () => firstVisit.locator('[data-gallery-controls]').evaluate(el => el.getBoundingClientRect().top);
    const initial = await top();
    assert.ok(await firstVisit.locator('.analytics-consent').isVisible(), '主腳本載入前須排好偏好提示');
    resume();
    await firstVisit.waitForLoadState('load');
    assert.equal(await top(), initial, '偏好初始化不得推移分類與搜尋');
  } finally {
    resume();
    await early.close();
  }
  findings.push('延遲腳本前後提示位置穩定，撤回與已拒絕回訪只清除本站 GA Cookie');
  // 舊瀏覽器也要先篩選再載入影片封面，回到玫瑰後才啟用。
  const legacy = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await legacy.addInitScript(() => { delete window.IntersectionObserver; });
  const legacyImages = [];
  await legacy.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/images/responsive/')) legacyImages.push(url.pathname);
    return url.origin === new URL(base).origin && route.request().method() === 'GET' ? route.continue() : route.abort();
  });
  const plain = await legacy.newPage();
  await plain.goto(standRoute);
  await plain.locator('#work-O001 img').evaluate(img => img.decode());
  assert.ok(legacyImages.length && legacyImages.every(path => /\/o\d{3}-/.test(path)), '無觀察器也不應載入玫瑰封面');
  await plain.locator('[data-gallery-filter="roses"]').click();
  assert.ok(await plain.locator('video[data-poster]').evaluateAll(list => list.length === 2
    && list.every(v => v.getAttribute('poster') === v.dataset.poster)));
  await legacy.close();
  findings.push('無觀察器時，玫瑰影片封面在切回對應分類後載入');

  const noJS = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const fallback = await noJS.newPage();
  await fallback.goto(base + '/gallery/');
  assert.equal(await fallback.locator('.portfolio-work').count(), workCodes.length);
  assert.equal(await fallback.locator('[data-work-search]').isVisible(), false);
  assert.equal(await fallback.locator('.analytics-consent').isVisible(), false, '無腳本時不顯示無法操作的提示');
  assert.equal(await fallback.locator('nav[aria-label="作品分類"]').isVisible(), true);
  assert.equal(await fallback.locator('#work-R040 a[href*="/contact/"]').getAttribute('href'), '/contact/?work=R040#inquiry');
  await fallback.goto(base + '/contact/#inquiry');
  assert.match(await fallback.locator('[data-inquiry-template]').inputValue(), /收件人姓名：[\s\S]*卡片內容：/);
  await fallback.goto(base + '/faq/');
  await fallback.locator('details.faq-item summary').first().click();
  assert.equal(await fallback.locator('details.faq-item').first().evaluate(e => e.open), true);
  await noJS.close();
  findings.push('無 JavaScript 時作品、分類與詢價連結仍可用');
  assert.deepEqual(errors, [], '瀏覽器不得有未處理 JavaScript 錯誤');
  await writeFile(`${output}/report.json`, JSON.stringify({ browser: browser.version(), base, findings, errors }, null, 2) + '\n');
  console.log(findings.join('\n'));
} finally { await browser.close(); }
