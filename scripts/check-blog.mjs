import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// 真正執行建稿和建置，所有測試文章與重建頁面均限於臨時副本。
const cwd = await mkdtemp(path.join(tmpdir(), "flower-blog-"));
try {
  for (const name of ["index.html", "404.html", "cities", "services", "contact", "faq", "pricing", "ordering-policy", "gallery/index.html", "content", "assets", "scripts"]) {
    await cp(name, path.join(cwd, name), { recursive: true });
  }
  await mkdir(path.join(cwd, "blog"));
  execFileSync(process.execPath, ["scripts/new-blog-post.mjs", '--title=越南 "生日" 花束', "--slug=blog-check",
    "--description=生日 & 祝福", "--category=送花", '--heroAlt=粉色 "玫瑰"'], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const file = path.join(cwd, "content/blog/blog-check.md");
  const draft = await readFile(file, "utf8");
  assert.match(draft, /^draft: true$/m);
  const content = draft.replace(/^draft: true$/m, "draft: false") + `
- 先選款
再詢價
[LINE & Zalo](/contact/?work=R045&via=birthday#inquiry)
![花 & "卡" <圖>](/test.jpg?a=1&b=2)
`;
  await writeFile(file, content.replaceAll("\n", "\r\n"));
  // 舊手寫稿的內層引號沒有 JSON 跳脫，也不能讓整站建置中止。
  await writeFile(path.join(cwd, "content/blog/old-draft.md"), '---\ntitle: "生日" 與 "週年"\ndraft: true\n---\n');
  execFileSync(process.execPath, ["scripts/build-site.mjs"], { cwd });
  const html = await readFile(path.join(cwd, "blog/blog-check/index.html"), "utf8");
  assert.ok(html.includes("<h1>越南 &quot;生日&quot; 花束</h1>"), "建稿引號應往返原文");
  assert.ok(html.includes("<li>先選款</li></ul><p>再詢價"), "清單和下一段不可顛倒");
  assert.ok(html.includes('<a href="/contact/?work=R045&amp;via=birthday#inquiry">LINE &amp; Zalo</a>'), "連結參數與文字只能編碼一次");
  assert.ok(html.includes('<img src="/test.jpg?a=1&amp;b=2" alt="花 &amp; &quot;卡&quot; &lt;圖&gt;"'), "圖片網址與替代文字應安全編碼一次");
  console.log("建稿與文章建置通過：非互動、CRLF、引號、清單、連結及圖片。");
} finally {
  await rm(cwd, { recursive: true, force: true });
}
