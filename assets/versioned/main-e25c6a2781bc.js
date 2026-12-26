const ANALYTICS_ID = "G-W2RMKRVMKJ";
const ANALYTICS_CONSENT_KEY = "flower-shop-vn.analytics-consent";
const ANALYTICS_DISABLE_KEY = `ga-disable-${ANALYTICS_ID}`;
const SITE_URL = "https://flower-shop-vn.com";
const CONTACT_CHANNELS = new Map([
  ["https://line.me/ti/p/s2339956", "line"],
  ["https://zalo.me/0836058119", "zalo"],
  ["mailto:s2339956@gmail.com", "email"],
  ["tel:+886916316950", "phone"],
  ["https://shopee.tw/product/3151001/29700986020/", "shopee"],
]);
const REFERRER_ORIGINS = new Map([
  ["google.com", "https://www.google.com"],
  ["www.google.com", "https://www.google.com"],
  ["google.com.tw", "https://www.google.com"],
  ["www.google.com.tw", "https://www.google.com"],
  ["google.com.vn", "https://www.google.com"],
  ["www.google.com.vn", "https://www.google.com"],
  ["bing.com", "https://www.bing.com"],
  ["www.bing.com", "https://www.bing.com"],
  ["chatgpt.com", "https://chatgpt.com"],
  ["chat.openai.com", "https://chatgpt.com"],
  ["perplexity.ai", "https://www.perplexity.ai"],
  ["www.perplexity.ai", "https://www.perplexity.ai"],
  ["copilot.com", "https://copilot.com"],
  ["www.copilot.com", "https://copilot.com"],
  ["copilot.microsoft.com", "https://copilot.com"],
  ["gemini.google.com", "https://gemini.google.com"],
]);

let analyticsGranted = false;
let analyticsPage = null;
let analyticsQuerySanitized = !window.location?.search;

// 來源只接受建置器列出的公開代號，不能從網址取得地名、用途或任意返回網址。
function consumeInquiryContext() {
  const { pathname, search, hash } = window.location;
  const query = new URLSearchParams(search);
  const state = window.history?.state;
  const inquiry = pathname === "/contact/" && hash === "#inquiry";
  const work = search ? query.get("work") : (inquiry ? state?.inquiryWork : null);
  const via = search ? query.get("via") : state?.inquiryVia;
  const data = document.querySelector("main[data-inquiry-sources]")?.dataset.inquirySources;
  const sources = data ? JSON.parse(data) : [];
  const origin = sources.find(item => item.path === pathname);
  // 作品詳情只包含該款的入口。聯絡頁另核對來源與作品配對，重複參數不套用來源。
  const source = !origin && query.getAll("via").length <= 1 && query.getAll("work").length <= 1
    ? sources.find(item => item.key === via
      && (pathname !== "/gallery/" || (item.category && hash === `#${item.category}`))
      && (work == null || (inquiry && item.picks.includes(work))))
    : null;

  if (search) {
    analyticsQuerySanitized = false;
    try {
      // 公開編號及來源只留在這筆瀏覽紀錄。先清除整段 query，再初始化分析。
      const next = { ...state };
      if (inquiry) next.inquiryWork = getKnownWorkCodes().has(work) ? work : null;
      if (source) next.inquiryVia = source.key;
      else delete next.inquiryVia;
      window.history.replaceState(next, "", pathname + hash);
      analyticsQuerySanitized = !window.location.search;
    } catch {
      // 網址無法清理時不載入或傳送分析資料。
    }
  }

  // 將直接詢價及先看詳情的路徑串起來。普通作品集、分享網址、外部聯絡連結保持原樣。
  if (origin) {
    addInquiryOrigin('a[href="/contact/"], a[href="/contact/#inquiry"], #work-picks a[href^="/contact/?work="], #work-picks a[href^="/gallery/"]', origin.key);
    if (origin.category) addInquiryOrigin(`a[href="/gallery/#${origin.category}"]`, origin.key);
  } else if (source && pathname.startsWith("/gallery/")) {
    addInquiryOrigin('.work-detail a[href^="/contact/?work="]', source.key);
  }
  return { work, source };
}

function addInquiryOrigin(selector, key) {
  for (const link of document.querySelectorAll(selector)) {
    const url = new URL(link.href);
    if (url.pathname === "/gallery/" && !url.hash) continue;
    url.searchParams.set("via", key);
    link.href = url.pathname + url.search + url.hash;
  }
}

function getReferrerParameters() {
  // 只在同意後分類當頁來源，不保存原始路徑，也不跨頁回推同意前的來源。
  const ignored = { page_referrer: "", ignore_referrer: true };
  let referrerState = document.referrer ? "other" : "none";
  try {
    const referrer = new URL(document.referrer);
    if (referrer.protocol !== "https:" || referrer.port || referrer.username || referrer.password) throw new Error();
    const mappedOrigin = REFERRER_ORIGINS.get(referrer.hostname);
    if (mappedOrigin) return { referrer: { page_referrer: mappedOrigin }, referrerState: "recognized" };
    if (referrer.origin === SITE_URL) referrerState = "internal";
  } catch {
    // 空白、格式錯誤或非白名單來源一律不傳送原始 referrer。
  }
  return { referrer: ignored, referrerState };
}

function getAnalyticsPage() {
  if (!analyticsQuerySanitized || window.location?.search) return null;

  const canonicalElement = document.querySelector('link[rel="canonical"]');
  const rawCanonical = canonicalElement?.getAttribute?.("href") || "";
  try {
    const canonical = new URL(rawCanonical);
    const navigation = typeof performance === "undefined"
      ? null
      : performance.getEntriesByType?.("navigation")?.[0];
    if (
      canonical.href !== rawCanonical
      || canonical.protocol !== "https:"
      || canonical.origin !== SITE_URL
      || canonical.username
      || canonical.password
      || canonical.port
      || canonical.search
      || canonical.hash
      || canonical.pathname !== window.location?.pathname
      || (Number.isInteger(navigation?.responseStatus) && navigation.responseStatus >= 400)
    ) return null;

    return {
      location: canonical.href,
      pathname: canonical.pathname,
      ...getReferrerParameters(),
    };
  } catch {
    return null;
  }
}

function getKnownWorkCodes() {
  const codes = (document.body?.dataset.workCodes || "").split(",").filter(Boolean);
  const countText = document.body?.dataset.workCount || "";
  const expectedCount = Number(countText);
  // 數量與清單都由 catalog 產生；任一標記不完整時寧可不計事件。
  if (
    !/^[1-9]\d*$/.test(countText)
    || !Number.isSafeInteger(expectedCount)
    || codes.length !== expectedCount
    || new Set(codes).size !== expectedCount
    || codes.some((code) => !/^[A-Z]\d{3}$/.test(code))
  ) return new Set();
  return new Set(codes);
}

function getWorkInquiryCode(href, knownWorkCodes) {
  try {
    const target = new URL(href, SITE_URL);
    const work = target.searchParams.get("work");
    if (
      target.origin === SITE_URL
      && target.pathname === "/contact/"
      && target.hash === "#inquiry"
      && target.searchParams.getAll("work").length === 1
      && knownWorkCodes.has(work)
    ) return work;
  } catch {
    // 非 URL 或未知作品不產生事件。
  }
  return null;
}

function sendAnalyticsEvent(name, parameters) {
  if (
    !analyticsGranted
    || window[ANALYTICS_DISABLE_KEY]
    || !analyticsPage
    || typeof window.gtag !== "function"
    || !["contact_click", "work_inquiry", "inquiry_copy", "inquiry_start"].includes(name)
    || !parameters
    || typeof parameters !== "object"
    || Array.isArray(parameters)
  ) return;

  const keys = Reflect.ownKeys(parameters);
  let eventParameters;
  if (name === "contact_click") {
    if (keys.length !== 1 || keys[0] !== "channel" || !new Set(CONTACT_CHANNELS.values()).has(parameters.channel)) return;
    eventParameters = { channel: parameters.channel };
  } else if (name === "work_inquiry") {
    if (keys.length !== 1 || keys[0] !== "work_code" || !getKnownWorkCodes().has(parameters.work_code)) return;
    eventParameters = { work_code: parameters.work_code };
  } else {
    if (keys.length) return;
    eventParameters = {};
  }

  // 每個事件都固定乾淨頁面脈絡，避免 gtag 回退到含 hash 或原始來源的瀏覽器值。
  window.gtag("event", name, {
    ...eventParameters,
    send_to: ANALYTICS_ID,
    page_location: analyticsPage.location,
    ...analyticsPage.referrer,
  });
}

function trackAnalyticsInteractions() {
  const knownWorkCodes = getKnownWorkCodes();
  document.addEventListener("click", (event) => {
    const link = event.target?.closest?.("a[href]");
    if (!link) return;

    const href = link.getAttribute("href") || "";
    const channel = CONTACT_CHANNELS.get(href);
    if (channel) {
      sendAnalyticsEvent("contact_click", { channel });
      return;
    }
    const work = getWorkInquiryCode(href, knownWorkCodes);
    if (work) {
      sendAnalyticsEvent("work_inquiry", { work_code: work });
    } else if (link.getAttribute("data-inquiry-start") !== null
      && /^\/contact\/(?:\?via=[a-z]+)?(?:#inquiry)?$/.test(href)) {
      // 僅計明確詢價按鈕，排除導覽、異常作品碼及其他目的地。不傳 via。
      sendAnalyticsEvent("inquiry_start", {});
    }
  });
}

// GA4 採基本同意模式：訪客允許前不下載 Google 標籤，也不送出分析請求。
function initAnalyticsConsent() {
  let analyticsConfigured = false;
  let pageViewSent = false;
  const readConsent = () => {
    try {
      return localStorage.getItem(ANALYTICS_CONSENT_KEY);
    } catch {
      return null;
    }
  };

  const saveConsent = (value) => {
    try {
      localStorage.setItem(ANALYTICS_CONSENT_KEY, value);
    } catch {
      // 隱私模式可能禁止儲存；本頁選擇仍會生效，下次造訪再詢問。
    }
  };

  const prepareGoogleTag = () => {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtag() {
      window.dataLayer.push(arguments);
    };
  };

  // 本站使用 GA4 預設根路徑，只清除共用識別碼和本站的工作階段 Cookie。
  const clearAnalyticsCookies = () => {
    const domain = new URL(SITE_URL).hostname;
    for (const name of ["_ga", `_ga_${ANALYTICS_ID.slice(2)}`]) {
      const expired = `${name}=; Max-Age=0; Path=/`;
      try {
        document.cookie = expired;
        if (window.location.hostname === domain || window.location.hostname?.endsWith(`.${domain}`)) {
          document.cookie = `${expired}; Domain=${domain}`;
        }
      } catch {
        // 瀏覽器封鎖 Cookie 時仍須保留拒絕狀態並停用分析。
      }
    }
  };

  const denyGoogleConsent = () => {
    // Google 官方停用旗標會阻止既有標籤繼續設定 Cookie 或傳送資料。
    analyticsGranted = false;
    analyticsPage = null;
    window[ANALYTICS_DISABLE_KEY] = true;
    if (!window.gtag) return;
    window.gtag("consent", "update", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
  };

  const loadAnalytics = () => {
    const page = getAnalyticsPage();
    if (!page) {
      denyGoogleConsent();
      return;
    }

    window[ANALYTICS_DISABLE_KEY] = false;
    prepareGoogleTag();
    // SDK 載入前先固定頁面脈絡，阻止初始化事件讀取原始 URL 或 referrer。
    window.gtag("set", {
      send_page_view: false,
      page_location: page.location,
      ...page.referrer,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const existingTag = document.querySelector(`[data-ga4-id="${ANALYTICS_ID}"]`);
    if (!existingTag) {
      window.gtag("consent", "default", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
    }
    window.gtag("consent", "update", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    analyticsGranted = true;
    analyticsPage = page;

    if (!analyticsConfigured) {
      window.gtag("js", new Date());
      window.gtag("config", ANALYTICS_ID, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        send_page_view: false,
        page_location: page.location,
        ...page.referrer,
      });
      analyticsConfigured = true;
    }
    if (!pageViewSent) {
      window.gtag("event", "page_view", {
        send_to: ANALYTICS_ID,
        referrer_state: page.referrerState,
        page_location: page.location,
        ...page.referrer,
      });
      pageViewSent = true;
    }
    if (existingTag) return;

    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${ANALYTICS_ID}`;
    script.dataset.ga4Id = ANALYTICS_ID;
    // 若下載標籤期間撤回，在標籤執行完再清理一次。
    script.addEventListener("load", () => {
      if (!analyticsGranted) clearAnalyticsCookies();
    }, { once: true });
    document.head.append(script);
  };

  const banner = document.querySelector(".analytics-consent");
  window[ANALYTICS_DISABLE_KEY] = true;
  if (!banner) return;
  banner.onclick = null;
  const allowButton = banner.querySelector("[data-analytics-allow]");
  const denyButton = banner.querySelector("[data-analytics-deny]");
  const settingsButton = document.createElement("button");
  settingsButton.className = "analytics-settings-button";
  settingsButton.type = "button";
  settingsButton.textContent = "分析偏好設定";
  document.querySelector(".footer-grid > div:last-child")?.append(settingsButton);

  let restoreSettingsFocus = false;
  // 沿用首屏已排好的同一份提示，從頁尾重開才移到設定入口旁。
  settingsButton.addEventListener("click", () => {
    restoreSettingsFocus = true;
    document.body.append(banner);
    banner.hidden = false;
    banner.focus();
  });

  const hideBanner = () => {
    banner.hidden = true;
    if (restoreSettingsFocus) settingsButton.focus();
    restoreSettingsFocus = false;
  };

  allowButton.addEventListener("click", () => {
    saveConsent("granted");
    loadAnalytics();
    hideBanner();
  });

  // 只有拒絕與撤回需要清除 Cookie；單頁 canonical 驗證失敗只停用該頁分析。
  const withdraw = () => {
    denyGoogleConsent();
    clearAnalyticsCookies();
    hideBanner();
  };
  denyButton.addEventListener("click", () => {
    saveConsent("denied");
    withdraw();
  });

  const consent = banner.earlyChoice || readConsent();
  banner.hidden = consent === "granted" || consent === "denied";
  if (consent === "granted") loadAnalytics();
  else if (consent === "denied") clearAnalyticsCookies();

  // 另一分頁撤回後，本頁也必須停送，避免舊標籤重新寫入。
  window.addEventListener("storage", event => {
    if (event.key === ANALYTICS_CONSENT_KEY && event.newValue === "denied") withdraw();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted && readConsent() === "denied") withdraw();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const { work: requestedWork, source } = consumeInquiryContext();
  initAnalyticsConsent();
  trackAnalyticsInteractions();

  const navToggle = document.querySelector("[data-nav-toggle]");
  const nav = document.querySelector("[data-nav]");

  // 行動版導覽：只切換 class 與 aria 狀態，避免改動既有連結結構。
  if (navToggle && nav) {
    // aria-controls 讓螢幕閱讀器知道按鈕控制哪一個導覽區塊；root 頁面會提供固定 id，
    // 這裡保留缺少 id 時的退路，避免舊頁面因增強腳本而失去導覽功能。
    const navId = nav.id || "site-navigation";
    nav.id = navId;
    navToggle.setAttribute("aria-controls", navId);

    let lastFocusedElement = navToggle;
    const closeNav = (restoreFocus = false) => {
      nav.classList.remove("is-open");
      navToggle.setAttribute("aria-expanded", "false");
      navToggle.setAttribute("aria-label", "切換導覽");
      if (restoreFocus && typeof lastFocusedElement?.focus === "function") {
        lastFocusedElement.focus();
      }
    };

    navToggle.addEventListener("click", () => {
      const isOpen = nav.classList.contains("is-open");
      if (isOpen) {
        closeNav();
        return;
      }

      lastFocusedElement = document.activeElement || navToggle;
      nav.classList.add("is-open");
      navToggle.setAttribute("aria-expanded", "true");
      navToggle.setAttribute("aria-label", "關閉導覽");
    });

    nav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => {
        closeNav();
      });
    });

    // Escape 與導覽外點擊都能關閉手機選單；Escape 將焦點送回觸發按鈕。
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && nav.classList.contains("is-open")) {
        event.preventDefault();
        closeNav(true);
      }
    });
    document.addEventListener("click", (event) => {
      if (!nav.classList.contains("is-open")) return;
      if (navToggle.contains(event.target) || nav.contains(event.target)) return;
      closeNav();
    });
  }

  // FAQ 展開：沿用 hidden 屬性，讓輔助工具與無樣式狀態都能正確理解內容。
  document.querySelectorAll(".faq-item").forEach((item) => {
    const button = item.querySelector(".faq-question");
    const answer = item.querySelector(".faq-answer");

    if (!button || !answer || button.tagName !== "BUTTON") return;

    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      answer.hidden = expanded;
      const icon = button.querySelector(".faq-icon");
      if (icon) {
        icon.textContent = expanded ? "+" : "−";
      }
    });
  });

  const inquiryTemplate = document.querySelector("[data-inquiry-template]");
  const copyInquiry = document.querySelector("[data-copy-inquiry]");
  const copyStatus = document.querySelector("[data-copy-status]");
  const selectedWork = document.querySelector("[data-selected-work]");

  // 作品與初詢欄位只供客戶編輯、複製，不自動傳送。
  if (inquiryTemplate) {
    // 靜態版保留完整模板，啟用腳本後以空行分隔初詢與正式確認的欄位。
    const addDelivery = document.querySelector("[data-add-delivery]");
    const [initial, delivery] = inquiryTemplate.value.split("\n\n");
    // 只有詢價卡出現在畫面時才收起手機浮動鈕，捲離後恢復快速聯絡。
    const floating = document.querySelector(".floating-contact");
    if (floating && "IntersectionObserver" in window) {
      new IntersectionObserver(([entry]) => {
        floating.classList.toggle("inquiry-visible", entry.isIntersecting);
      }).observe(document.querySelector(".inquiry-template"));
    }
    if (addDelivery && delivery) {
      inquiryTemplate.value = initial;
      addDelivery.hidden = false;
      addDelivery.addEventListener("click", () => {
        const start = inquiryTemplate.value.length + 1;
        inquiryTemplate.value += `\n${delivery}`;
        addDelivery.hidden = true;
        copyStatus.textContent = "已補上收件欄位，填好後請重新複製。";
        inquiryTemplate.focus();
        const address = start + delivery.split("\n")[0].length;
        inquiryTemplate.setSelectionRange(address, address);
        inquiryTemplate.scrollTop = inquiryTemplate.scrollHeight;
      });
    }

    // 只替空白欄位帶入預設值。客戶可改寫，補上完整收件資料時仍保留編輯結果。
    if (source) {
      inquiryTemplate.value = inquiryTemplate.value
        .replace(/^收件城市或區域：$/m, `收件城市或區域：${source.city || ""}`)
        .replace(/^送花用途：$/m, `送花用途：${source.purpose || ""}`);
    }
    const work = requestedWork;
    const workCodes = (inquiryTemplate.dataset.workCodes || "").split(",").filter(Boolean);
    if (work && workCodes.includes(work)) {
      inquiryTemplate.value = inquiryTemplate.value.replace(
        "作品編號或參考連結：",
        `想詢問 ${work}（https://flower-shop-vn.com/gallery/${work}/）`,
      );

      if (selectedWork) {
        selectedWork.hidden = false;
        if (copyInquiry) copyInquiry.textContent = "複製這款詢價";
        selectedWork.textContent = "已選作品 ";
        const workLink = document.createElement("a");
        // 僅站內重看連結延續已驗證的來源；上方詢價文字和分享網址不附參數。
        const via = source ? `?via=${source.key}` : "";
        workLink.href = `/gallery/${work}/${via}`;
        workLink.textContent = work;
        const chooseAgain = document.createElement("a");
        // 回到服務帶入的分類後，下一次換款仍可沿用用途。
        chooseAgain.href = source ? `${source.path}#work-picks` : "/gallery/";
        if (source?.category) chooseAgain.href = `/gallery/${via}#${source.category}`;
        chooseAgain.textContent = "重新選款";
        selectedWork.append(workLink, "　", chooseAgain);
      }
    } else if (work && copyStatus && workCodes.length) {
      // 不回顯未驗證的 query 字串，只提供可理解的錯誤與回到作品頁的方向。
      copyStatus.textContent = "找不到此作品編號，請回到作品頁重新選擇。";
    }
  }

  // 詢價內容只在瀏覽器內複製，不會由網站收集或傳送。
  if (inquiryTemplate && copyInquiry && copyStatus) {
    inquiryTemplate.addEventListener("input", () => { copyStatus.textContent = ""; });
    copyInquiry.addEventListener("click", async () => {
      try {
        if (navigator.clipboard?.writeText && window.isSecureContext) {
          await navigator.clipboard.writeText(inquiryTemplate.value);
        } else {
          inquiryTemplate.focus();
          inquiryTemplate.select();
          if (!document.execCommand("copy")) throw new Error("瀏覽器拒絕複製");
        }
        copyStatus.textContent = "已複製，請到 LINE 或 Zalo 貼上。";
        if (analyticsPage?.pathname === "/contact/") sendAnalyticsEvent("inquiry_copy", {});
      } catch {
        inquiryTemplate.focus();
        inquiryTemplate.select();
        copyStatus.textContent = "無法自動複製，請手動複製已選取的文字。";
      }
    });
  }

  // 進場動畫：使用 IntersectionObserver，只操作 opacity 與 transform，避免捲動時持續 reflow。
  const revealTargets = [...document.querySelectorAll(
    [
      ".section-heading",
      ".trust-item",
      ".card",
      ".process-step",
      ".city-card",
      ".gallery-card",
      ".testimonial",
      ".faq-item",
      ".cta-band",
      ".page-hero-copy",
      ".image-card",
      ".info-panel",
      ".content-block",
      ".contact-card",
      ".article-card",
      ".price-card",
      ".case-card"
    ].join(",")
  )].filter(target => {
    if (target.closest(".hero, .page-hero")) return false;
    // 主腳本較晚到達時，首屏已露出的作品不要再被透明動畫藏起來。
    if (!target.matches(".portfolio-work")) return true;
    const rect = target.getBoundingClientRect();
    return rect.bottom <= 0 || rect.top >= window.innerHeight;
  });

  if ("IntersectionObserver" in window) {
    // 同意提示會把首排作品往下推，卡片一進入畫面就淡入，避免高卡片一直透明。
    const galleryWithConsent = document.querySelector("[data-gallery-controls]") && document.querySelector(".analytics-consent:not([hidden])");
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        });
      },
      galleryWithConsent ? { threshold: 0 } : { threshold: 0.12, rootMargin: "0px 0px -8% 0px" }
    );

    revealTargets.forEach((target, index) => {
      // 作品深連結直接顯示，避免動畫位移改變瀏覽器已計算的錨點位置。
      if (target.id && window.location.hash === `#${target.id}`) {
        target.classList.add("is-revealed");
        return;
      }
      target.classList.add("reveal-item");
      target.style.transitionDelay = `${Math.min(index % 4, 3) * 90}ms`;
      revealObserver.observe(target);
    });
  } else {
    revealTargets.forEach((target) => target.classList.add("is-revealed"));
  }
});
