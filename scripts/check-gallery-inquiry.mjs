import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../assets/js/main.js", import.meta.url), "utf8");
const gallery = await readFile(new URL("../gallery/index.html", import.meta.url), "utf8");
const codes = [...gallery.matchAll(/id="work-([A-Z]\d{3})"/g)].map((match) => match[1]);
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
    assert.ok(gallery.includes(`href="/contact/?work=${work}#inquiry">用 ${work} 詢價</a>`), "作品按鈕須帶入同一編號");
  } else {
    assert.equal(template.value, original, "未知或惡意作品參數應忽略");
  }
}
console.log(`作品詢價檢查通過：${codes.length} 款編號與連結正確帶入，空白、未知及惡意參數均忽略。`);
