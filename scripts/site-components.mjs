import { readFileSync } from 'node:fs';

export const siteUrl = 'https://flower-shop-vn.com';
export const catalog = JSON.parse(readFileSync(new URL('../content/gallery.json', import.meta.url), 'utf8'));
const images = JSON.parse(readFileSync(new URL('../content/image-manifest.json', import.meta.url), 'utf8'));
// 版本參數保留在頁面與作品資料中，只有查詢實體檔案清單時才去掉。
const imageInfo = src => images[src?.split('?')[0]];
const social = JSON.parse(readFileSync(new URL('../content/social-image.json', import.meta.url), 'utf8'));
// 頁面與 Sitemap 共用同一份手動維護的更新日，不以建置時間覆寫。
export const pageDates = JSON.parse(readFileSync(new URL('../content/page-dates.json', import.meta.url), 'utf8'));
export const workCodes = catalog.flatMap(group => group.works.map(work => work.id));
export const escape = (value = '') => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const navItems = [['/', '首頁'], ['/services/', '服務'], ['/cities/', '城市'], ['/gallery/', '作品參考'], ['/pricing/', '價格'], ['/faq/', '常見問題'], ['/blog/', '送花指南']];
export function siteHeader(route) {
  return `<header class="site-header"><div class="container header-inner"><a class="brand" href="/"><span class="brand-mark">花</span><span class="brand-text"><strong>越南花禮代訂所</strong><span>Flower Shop VN</span></span></a><button class="nav-toggle" type="button" aria-label="切換導覽" aria-expanded="false" aria-controls="site-navigation" data-nav-toggle><span></span><span></span><span></span></button><nav class="site-nav" id="site-navigation" aria-label="主選單" data-nav>${navItems.map(([url, label]) => `<a href="${url}"${route === url ? ' aria-current="page"' : ''}>${label}</a>`).join('')}<a href="/contact/" class="nav-cta"${route === '/contact/' ? ' aria-current="page"' : ''}>立即諮詢</a></nav></div></header>`;
}

// 將提示放進初始 HTML。只在初訪顯示，不為已表態或停用腳本的訪客留下空位。
const consentPrompt = `<aside class="analytics-consent" aria-label="網站分析偏好" aria-describedby="analytics-consent-description" tabindex="-1" hidden>
    <p id="analytics-consent-description">允許 Google Analytics 4 分析瀏覽與聯絡互動嗎？<span>廣告追蹤維持關閉。<a href="/ordering-policy/">隱私說明</a></span></p>
    <div class="analytics-consent-actions">
      <button type="button" data-analytics-deny>暫不允許</button>
      <button type="button" data-analytics-allow>允許分析</button>
    </div>
  </aside><script data-consent-init>
  (() => {
    const banner = document.currentScript.previousElementSibling;
    const key = "flower-shop-vn.analytics-consent";
    let choice;
    try { choice = localStorage.getItem(key); } catch {}
    if (choice === "granted" || choice === "denied") return;
    if (location.pathname === "/contact/" && location.hash === "#inquiry") banner.dataset.inquiry = "";
    else banner.hidden = false;
    // 主腳本還在下載時也能選擇，實際的標籤載入仍由主腳本驗證。
    banner.onclick = event => {
      if (!event.target.matches("[data-analytics-allow], [data-analytics-deny]")) return;
      const value = event.target.hasAttribute("data-analytics-allow") ? "granted" : "denied";
      try { localStorage.setItem(key, value); } catch { banner.earlyChoice = value; }
      banner.hidden = true;
    };
  })();
  </script>`;

export function placeConsent(html, route) {
  // 重建時先移除先前產生的提示，再依原有三種頁面結構插入。
  const clean = html.replace(/<aside class="analytics-consent"[\s\S]*?<\/aside><script data-consent-init>[\s\S]*?<\/script>/g, "");
  const anchor = route === "/" ? /<div class="hero-metrics">[\s\S]*?<\/div>\s*<\/div>/
    : route.startsWith("/gallery/") && route !== "/gallery/" ? /<div class="container work-detail-heading">[\s\S]*?<div class="button-row">[\s\S]*?<\/div>/
    : /<h1[^>]*>[\s\S]*?<\/h1>\s*<p[^>]*>[\s\S]*?<\/p>/;
  if (!anchor.test(clean)) throw new Error(`${route} 找不到分析偏好提示的位置`);
  return clean.replace(anchor, value => value + consentPrompt);
}

// 原始 URL 留在 data-image-source；重跑建置仍從原圖取得候選圖，不連續壓縮。
export function responsiveImages(html, route) {
  let preload = '';
  // 一般總覽及開幕分類共用相同卡片尺寸，候選圖各自由第一張作品產生。
  const firstStand = route === '/gallery/' && catalog.find(g => g.id === 'opening-stands').works[0].photos[0].src;
  let standSrcset = '';
  const result = html.replace(/<picture>\s*<source[^>]+>\s*(<img[^>]+>)\s*<\/picture>/g, '$1').replace(/<img\b([^>]+)>/g, (tag, attrs) => {
    const fields = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    let source = fields['data-image-source'] || fields.src;
    if (fields.fetchpriority === 'high' && source === '/images/gallery/2026/b001.webp' && !route.startsWith('/gallery/')) {
      // 大型主視覺改用既有高解析實拍；作品 B001 本身保留原圖與原編號。
      source = '/images/gallery/2026/r039.webp';
      fields.alt = '奶油色玫瑰・淡色網紗';
    }
    const info = imageInfo(source);
    if (!info) return tag;
    const fallback = info.variants.find(v => v.width >= 640) || info.variants.at(-1);
    fields.src = fallback.src;
    fields['data-image-source'] = source;
    // 大量作品卡僅輸出會用到的候選寬度，避免每張卡重複七組 URL 膨脹 HTML。
    const candidates = route === '/gallery/' ? info.variants.filter(v => [360, 640, 960, 1280].includes(v.width) || v === info.variants.at(-1)) : info.variants;
    fields.srcset = candidates.map(v => `${v.src} ${v.width}w`).join(', ');
    // 精選卡實際只有頁寬的四分之一或一半，支援 auto 的瀏覽器可直接採用排版寬度。
    fields.sizes = fields.class === 'pick-photo'
      ? 'auto, (max-width: 374px) 100vw, (max-width: 1024px) 50vw, 280px'
      : route === '/gallery/'
      ? '(max-width: 374px) calc(100vw - 32px), (max-width: 640px) calc((100vw - 44px) / 2), (max-width: 980px) calc((100vw - 56px) / 2), 380px'
      : route === '/' ? '(max-width: 640px) 70vw, (max-width: 980px) 45vw, 380px' : '(max-width: 640px) calc(100vw - 32px), (max-width: 980px) 60vw, 560px';
    if (source === firstStand) standSrcset = fields.srcset;
    fields.width = info.width;
    fields.height = info.height;
    // 總覽的 JSON-LD 較長，讓瀏覽器提早得知首圖，沿用完全相同的選圖條件。
    if (route === '/gallery/' && fields.fetchpriority === 'high' && !preload) {
      preload = `  <link rel="preload" as="image" imagesrcset="${fields.srcset}" imagesizes="${fields.sizes}" fetchpriority="high" media="not all">\n`;
    }
    // 直接開啟聯絡頁的預載與實際主圖使用相同候選，避免重複下載。
    if (route === '/contact/' && source === '/images/gallery/2026/f002.webp') {
      preload = `<link data-contact-preload rel="preload" media="not all" as="image" fetchpriority="high" imagesrcset="${fields.srcset}" imagesizes="${fields.sizes}">`;
    }
    // src 放第一個，兼容原有素材稽核；保留 lazy、alt 與讀取優先順序。
    return `<img ${Object.entries(fields).map(([k, v]) => `${k}="${v}"`).join(' ')}>`;
  });
  if (route === '/contact/') {
    // 與選款卡共用 F002 小圖；無腳本或瀏覽器不支援 scripting 時仍由 img 選取原尺寸。
    const preview = images['/images/gallery/2026/f002.webp']?.pickPreview;
    if (!preview || !preload) throw new Error('聯絡頁缺少 F002 主圖或預覽，請檢查圖片清單。');
    return result.replace(/<link data-contact-preload[^>]*>/, preload).replace(/<source data-inquiry-preview[^>]*>/,
      `<source data-inquiry-preview media="(scripting: enabled)" srcset="data:image/webp;base64,${preview}">`);
  }
  if (route !== '/gallery/') return result;
  if (!preload || !standSrcset) throw new Error('作品總覽缺少預載首圖。');
  preload = preload.replace(' media="not all"', ` media="not all" data-stand-srcset="${standSrcset}"`);
  return result.replace(/^  <link rel="preload" as="image" imagesrcset="[^"]+"[^>]*>\n/gm, '')
    .replace('  <style data-opening-start', preload + '$&');
}

export function renderCatalog(groups = catalog, detail = false) {
  return groups.map(group => `<section class="section-tight portfolio-section" id="${group.id}" aria-labelledby="${group.id}-title"><div class="container">${detail ? `<h2 class="sr-only" id="${group.id}-title">作品照片</h2>` : `<div class="section-heading"><h2 id="${group.id}-title">${escape(group.name)}</h2><p>${escape(group.description)}</p></div>`}<div class="case-gallery-grid">${group.works.map((work, index) => {
    const photo = (image, first) => {
      // 總覽首圖由頁首依入口決定是否預載。原生 lazy 讓隱藏分類不會搶先下載。
      let content = `<img src="${escape(image.src)}" alt="${escape(image.alt)}" width="${image.width}" height="${image.height}" loading="${first && detail ? 'eager' : 'lazy'}" decoding="async"${first && (detail || (group.id === 'roses' && index === 0)) ? ' fetchpriority="high"' : ''}>`;
      if (!detail && first && group.id === 'opening-stands') {
        const preview = imageInfo(image.src)?.pickPreview;
        if (!preview) throw new Error(`${work.id} 缺少花架預覽，請重新產生圖片清單。`);
        // 不支援 scripting 或關閉腳本時，直接使用 img 的原生響應式圖片。
        content = `<picture class="stand-preview"><source media="(scripting: enabled)" srcset="data:image/webp;base64,${preview}">${content}</picture>`;
      }
      return `<a href="${escape(image.full)}" target="_blank" rel="noopener" aria-label="放大作品 ${work.id}：${escape(image.alt)}">${content}</a>`;
    };
    // 影片是獨立補充，不包進照片連結，避免被既有圖片燈箱當成圖片。
    const videos = (work.videos || []).map(video => {
      // 重用同款照片的候選。獨立頁可顯示較寬的影片，使用最大衍生圖。
      const { variants, posterPreview } = imageInfo(video.poster) || {};
      const cardPoster = detail ? undefined : variants?.find(image => image.width >= 640);
      const preview = cardPoster || variants?.at(-1);
      const poster = preview?.src || video.poster;
      // 用封面實際比例預留高度，透明底讓無腳本環境仍能看見背景圖與原生控制列。
      const placeholder = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${preview?.width || video.width}' height='${preview?.height || video.height}'/%3E`;
      // 背景在完整封面下載中或失敗時仍可見；獨立頁沿用原生封面。
      if (!detail && !/^[A-Za-z0-9+/]+={0,2}$/.test(posterPreview || '')) {
        throw new Error(`${work.id} 缺少有效封面預覽，請先執行 python3 scripts/optimize-images.py`);
      }
      const attributes = detail ? `poster="${escape(poster)}"` : `poster="${placeholder}" data-poster="${escape(poster)}" style="background: #111 url(data:image/webp;base64,${posterPreview}) center/contain no-repeat"`;
      const fallback = detail ? '' : `<noscript><style>#work-${work.id} video{background: #111 url("${escape(poster)}") center/contain no-repeat !important}</style></noscript>`;
      return `<figure class="work-video">${fallback}<video controls playsinline preload="none" ${attributes} width="${video.width}" height="${video.height}" aria-label="${escape(video.label)}"><source src="${escape(video.src)}" type="${escape(video.type)}"><a href="${escape(video.src)}">下載${escape(video.label)}</a></video><figcaption>${escape(video.label)}</figcaption></figure>`;
    }).join('');
    // 總覽先列詢價與分享，避免直式影片把同一列的詢價鈕推到畫面外。
    const actions = `<div class="button-row"><a class="button button-secondary" href="/contact/?work=${work.id}#inquiry">用 ${work.id} 詢價</a><a class="work-permalink" href="/gallery/${work.id}/">作品連結</a></div>`;
    return `<article class="case-card portfolio-work" id="work-${work.id}">${photo(work.photos[0], true)}<div class="case-card-body"><span class="case-category">${escape(work.kind)}</span><p class="work-code">作品 ${work.id}</p><h3>${escape(work.title)}</h3><p>${escape(work.description)}</p>${work.photos.length > 1 ? `<details class="work-angles"><summary>查看另一角度照片</summary>${work.photos.slice(1).map(p => photo(p, false)).join('')}</details>` : ''}${detail ? videos + actions : actions + videos}</div></article>`;
  }).join('\n')}</div></div></section>`).join('\n');
}

// 入口頁只維護選款順序，名稱、照片與編號一律從作品集取用，避免另存一套商品資料。
export function renderWorkPicks(html) {
  return html.replace(/(<div class="case-gallery-grid" data-work-picks="([^"]*)">)[\s\S]*?<!-- end-work-picks -->/g, (_, start, codes) => {
    const ids = codes.trim().split(/\s+/);
    if (new Set(ids).size !== ids.length) throw new Error(`精選作品編號重複：${codes}`);
    const works = catalog.flatMap(group => group.works);
    const cards = ids.map(id => {
      const work = works.find(item => item.id === id);
      const photo = work?.photos[0];
      const info = imageInfo(photo?.src);
      if (!info) throw new Error(`找不到精選作品或縮圖：${id}`);
      // 手機先顯示同款小圖。未啟用腳本或不支援 scripting 時，直接使用原生響應式圖片。
      const preview = info.pickPreview;
      const thumb = preview ? `<source media="(max-width: 640px) and (scripting: enabled)" srcset="data:image/webp;base64,${preview}">` : '';
      const title = escape(work.title.split('・')[0]);
      return `<article class="case-card portfolio-work">
          <a href="/gallery/${id}/" aria-label="查看 ${id} ${title}"><picture class="pick-preview">${thumb}<img src="${escape(photo.src)}" class="pick-photo" alt="${escape(photo.alt)}" loading="lazy" decoding="async" fetchpriority="low"></picture></a>
          <div class="case-card-body"><h3>${title}</h3><a class="button button-secondary" href="/contact/?work=${id}#inquiry">用 ${id} 詢價</a></div>
        </article>`;
    });
    // 只在有選款的頁面輸出。點按首段按鈕時開始載入，正常捲動則在接近卡片時切換。
    return start + '\n        ' + cards.join('\n        ') + `
        </div>
        <script>
        (() => {
          const previews = document.querySelectorAll(".pick-preview source");
          // 內嵌圖不需網路，先解碼第二排，讓直接跳到選款區時也能看到照片。
          previews.forEach(source => {
            if (matchMedia(source.media).matches) source.nextElementSibling.loading = "eager";
          });
          const load = () => {
            previews.forEach(source => {
              if (!source.isConnected) return;
              // 高解析度圖片下載失敗時，保留已內嵌的同款照片及作品連結。
              const image = source.nextElementSibling;
              image.loading = "lazy";
              image.addEventListener("error", () => { image.srcset = source.srcset; }, { once: true });
              source.remove();
            });
            observer?.disconnect();
          };
          const observer = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) load();
          }, { rootMargin: "96px 0px" }) : null;
          if (!observer || location.hash === "#work-picks") return load();
          observer.observe(document.querySelector("[data-work-picks]"));
          document.querySelector('a[href="#work-picks"]')?.addEventListener("click", load, { once: true });
        })();
        </script><!-- end-work-picks -->`;
  });
}

export function normalizeCatalog(html) {
  // 作品唯一來源同步所有卡片、照片、分類數量及結構化資料。
  const blocks = [...html.matchAll(/<section class="section-tight portfolio-section"[\s\S]*?<\/section>/g)];
  if (blocks.length !== catalog.length) throw new Error('作品區塊數量不符，停止覆寫。');
  let result = html.slice(0, blocks[0].index) + renderCatalog() + html.slice(blocks.at(-1).index + blocks.at(-1)[0].length);
  result = result.replace(/<div class="container" data-gallery-controls(?: hidden)?>[\s\S]*?<p data-gallery-status[^>]*>[\s\S]*?<\/p>(?:<button [^>]*data-gallery-clear[^>]*>[^<]*<\/button>)?<\/div>/, galleryControls());
  result = result.replace(/<nav class="button-row" aria-label="作品分類">[\s\S]*?<\/nav>/, '');
  return result.replace(/[ \t]+\n/g, '\n').replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (_, json) => {
    const schema = JSON.parse(json);
    const gallery = schema['@graph'].find(node => node['@type'] === 'ImageGallery');
    gallery.associatedMedia = catalog.flatMap(group => group.works.flatMap(work => work.photos.map(photo => ({ '@type': 'ImageObject', contentUrl: siteUrl + photo.full, caption: `${work.id} ${photo.alt}（${work.kind}）`, width: photo.width, height: photo.height }))));
    return `<script type="application/ld+json">\n${JSON.stringify(schema)}\n</script>`;
  });
}

export function galleryControls() {
  return `<div class="container" data-gallery-controls><nav class="gallery-filters" aria-label="作品分類"><a href="/gallery/" role="button" data-gallery-filter="all" aria-pressed="true">全部作品 · ${workCodes.length}</a>${catalog.map(g => `<a href="#${g.id}" role="button" data-gallery-filter="${g.id}" aria-pressed="false">${escape(g.name)} · ${g.works.length}</a>`).join('')}</nav><div data-gallery-search hidden><label for="work-search">搜尋作品編號、花色或名稱</label><input id="work-search" type="search" data-work-search placeholder="例如 R040、粉色、玫瑰" autocomplete="off"></div><p data-gallery-status hidden role="status" aria-live="polite">目前顯示 ${workCodes.length} 款作品。</p><button type="button" class="gallery-clear button button-secondary" data-gallery-clear hidden>清除篩選</button></div>`;
}

export function normalizeMetadata(html, route) {
  if (route === '/404.html') return html;
  html = html.replace(/(<meta (?:property="og:image"|name="twitter:image") content=")https:\/\/flower-shop-vn\.com\/(?:images\/gallery\/2026\/b001\.webp|images\/social\/flowers-[a-f0-9]+\.jpg)(">)/g, `$1${siteUrl}${social.src}$2`);
  const title = html.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1].replace(/<[^>]*>/g, '') || '';
  return html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (_, json) => {
    const data = JSON.parse(json);
    const graph = data['@graph'] || [Object.fromEntries(Object.entries(data).filter(([key]) => key !== '@context'))];
    for (const node of graph) {
      if (pageDates[route] && ['WebPage', 'CollectionPage', 'Article', 'BlogPosting', 'ImageGallery'].includes(node['@type'])) node.dateModified = pageDates[route];
      if (['Article', 'BlogPosting'].includes(node['@type']) && String(node.image || '').includes('/favicon_io/')) delete node.image;
    }
    if (!graph.some(n => n['@type'] === 'BreadcrumbList')) {
      const pieces = route.split('/').filter(Boolean);
      const items = [{ '@type': 'ListItem', position: 1, name: '首頁', item: siteUrl + '/' }];
      if (pieces.length > 1) items.push({ '@type': 'ListItem', position: 2, name: navItems.find(([url]) => url === `/${pieces[0]}/`)?.[1] || pieces[0], item: `${siteUrl}/${pieces[0]}/` });
      if (pieces.length) items.push({ '@type': 'ListItem', position: items.length + 1, name: title, item: siteUrl + route });
      graph.push({ '@type': 'BreadcrumbList', itemListElement: items });
    }
    if (!graph.some(n => n['@type'] === 'Organization')) graph.push({ '@type': 'Organization', '@id': siteUrl + '/#organization', name: '越南花禮代訂所 Flower Shop VN', url: siteUrl + '/', logo: siteUrl + '/images/favicon_io/android-chrome-512x512.png' });
    return `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}\n</script>`;
  });
}
