# Flower Shop VN 開發與發布規範

保留目前專案位置及 iCloud 同步。**從開發到發布、收尾，全程停在 `codex/media-performance-20261224`**。本機 `main` 只作發布指標，推送它會觸發 Cloudflare Workers Builds。分別遵守本次開發、快轉、推送及部署授權，只做本機作業時不得觸發自動發布。

## 1. 開工與分支管理

- 先執行 `git status --short --branch --untracked-files=all`、`git branch -vv`、`git worktree list`。記錄起始分支、提交、已暫存與未追蹤檔案，保留既有工作。唯讀查核不切分支。
- 寫入前確認目前為開發分支。若不符，先查明原因，不自動切換或覆蓋工作樹。只暫存本次檔案，用 `git diff --cached --check` 和 `git diff --cached --stat` 核對範圍。
- 作品從 `content/gallery.json` 維護，文章從 `content/blog/` 維護；共用版面改建置來源。只在內容實質修改時更新 `content/page-dates.json` 對應日期。比對建置前後的文案、連結與所有 Sitemap 日期，避免帶入無關修改。

## 2. iCloud 同步副本與發布包

開工時建立基準，建置前、推送前、發布完成時及延遲複查時重比。**Git 忽略了 `dist/`，工作樹乾淨仍須另驗發布包。**

1. 檢查專案根目錄、原始碼、生成頁、圖片、影片、腳本與 `dist/`。留意 `index 2.html`、`worker 2.mjs`、`_headers 2`、`dist 2/` 等帶編號或衝突標記的檔案與目錄。檔名只能作為線索，逐檔比對相對路徑、大小及 SHA-256，區分相同副本、不同版本與無對應原檔。
2. 記錄副本相對路徑、大小及 SHA-256，分開列出既有、新增、消失與內容改變的項目。未獲授權的副本留在原位，不提交、不覆寫、不批次刪除、不用忽略規則掩蓋。獲准移動時保留原目錄結構和雜湊清單於 `backups/`，移後再驗。`.git/` 內疑似副本僅唯讀記錄。
3. `build-site.mjs` 會改寫頁面，`build-release.mjs` 會替換整個 `dist/`。工作區舊包若存在，先對照其原有清單並保留，與候選分開檢查。來源不明或驗證不符時停止發布，先查明原因。

## 3. 本機驗收

純文件變更核對文件、指令、路徑和 Git 差異即可。網站變更一律在同步範圍外建置。開發中可將明確選定的修改套入隔離副本；新增或更換圖片時在副本執行 `python3 scripts/optimize-images.py`。只帶回經審查、應納入版本控制的來源及生成檔案。不要將整份工作區、`.git/` 或舊 `dist/` 複製進候選。

提交後在原專案根目錄記下完整候選 SHA，匯出至全新暫存目錄。下列各段任一步失敗即停止。保留 `candidate` 和 `stage` 供後續核對，候選有變動須重新匯出並驗收。

```sh
candidate=$(git rev-parse --verify refs/heads/codex/media-performance-20261224) &&
stage=$(mktemp -d /private/tmp/flower-shop-vn.XXXXXXXX) &&
git archive --format=tar --output="$stage/source.tar" "$candidate" &&
mkdir "$stage/site" &&
tar -xf "$stage/source.tar" -C "$stage/site"
```

從原專案根目錄執行下列子殼層，結束後仍在原工作目錄。

```sh
(
cd "${stage:?}/site" &&
node scripts/build-site.mjs &&
node scripts/check-content-integrity.mjs &&
node scripts/check-seo.mjs &&
node scripts/check-gallery-inquiry.mjs &&
node scripts/check-analytics-consent.mjs &&
node scripts/check-video-range.mjs &&
node scripts/build-release.mjs
)
```

- 在 `$stage/site` 核對 `dev-notes/release-manifest.json`、`dist/` 及對應來源。逐檔比對路徑集合、位元組數及 SHA-256，另驗 `worker.mjs`、`wrangler.jsonc` 與候選提交相同。拒絕多檔、缺檔、雜湊不符或符號連結。以本次清單為準，保存清單及驗收證據，不把產物覆寫回同步目錄。
- 以下預覽和瀏覽器測試均在 `$stage/site` 內執行，正式快轉與推送則回到原儲存庫。
- 只提供 `dist/` 作為預覽根目錄，例如 `python3 -m http.server 4318 --bind 127.0.0.1 --directory dist`。另開終端執行 `node scripts/check-browser.mjs http://127.0.0.1:4318`。作品分享變更加跑 `scripts/check-work-sharing.mjs`，效能變更加跑 `scripts/measure-performance.mjs`，提供相同基底網址。各輪證據分開保存。
- 驗證 Sitemap 各頁、SEO、圖片與影片、導覽、分類、搜尋、放大、作品編號帶入和模擬複製。檢查 375、390、768、1440 px 無溢出。涉及版面或媒體時，對照原版幾何、截圖和素材雜湊。禁止送出真實詢價、訂單或測試分析事件。
- 效能比較須在變更前留基準。固定裝置、網路、CPU、快取與觀測時間，每頁至少三次取中位數。分列 TTFB、LCP、CLS、首圖下載完成時間和傳輸量，圖片統計包含影片封面。本機、正式網域與真實訪客數據分開回報。

## 4. 不切換分支快轉 main，再依授權推送

快轉前及推送前各用 `git ls-remote --heads origin refs/heads/main` 查即時遠端，對照核准的基準並確認其為候選的祖先。遠端有新異動、分歧或無法確認就停止。記錄本機原 `main` SHA，確認沒有其他程序正在更新分支。

只在本機驗收通過且獲准快轉後執行。下列 `.` 指本機儲存庫，來源鎖定已驗收的完整 SHA。若 `main` 已在任一工作樹簽出、分支分歧或候選已變，停止，不得改用強制更新或切換分支重試。

```sh
test "$(git branch --show-current)" = codex/media-performance-20261224 &&
test "$(git rev-parse HEAD)" = "${candidate:?}" &&
trees=$(git worktree list --porcelain) &&
printf '%s\n' "$trees" | awk '$0 == "branch refs/heads/main" { exit 1 }' &&
git merge-base --is-ancestor refs/heads/main "$candidate" &&
git fetch --no-write-fetch-head --no-tags --no-recurse-submodules . "${candidate}:refs/heads/main" &&
test "$(git rev-parse refs/heads/main)" = "$candidate" &&
test "$(git rev-parse HEAD)" = "$candidate" &&
test "$(git branch --show-current)" = codex/media-performance-20261224
```

比對快轉前後工作樹與索引，確認既有修改和副本未被改寫。只授權本機快轉時直接收尾。正式發布前保存當前 Worker 版本、流量、正式站前測及可回退依據。重查遠端、候選 SHA、同步副本和隔離發布包。獲准後只執行 `git push origin refs/heads/main:refs/heads/main`，再讀回遠端 SHA。禁止強推；結果不明先查遠端，不盲目重送。

## 5. 等待 Cloudflare 自動發布

- 推送後先查該 SHA 的 GitHub **Checks**，等待 `Workers Builds: flower-shop-vn` 完成。可查 `GET /repos/s2339956/flower-shop-vn/commits/{sha}/check-runs`。只看 combined status、GitHub Pages 或 Cloudflare Pages 成功都不足以確認 Worker 已上線。
- 尚未顯示、排隊、執行中、逾時或短暫仍見舊版時，持續查核該提交及 Cloudflare 建置紀錄。**不得並行執行 `wrangler deploy`，也不得以重推觸發第二次發布。** 無法確認時回報待確認，保留建置連結與目前版本。
- 成功後比對 Checks 的 `head_sha`、Build ID、Version ID，以及 `wrangler deployments status --name flower-shop-vn` 的實際版本與流量。確認目標版本承接 100% 流量，並讀回正式網域的資產指紋。若版本再次切換，核對新版本來源，重測受影響項目。
- 只有查明自動建置失敗或確實未觸發、已排除排隊與重試、且目標版本尚未上線，才依授權評估手動補發。先確認遠端 SHA 和現行 Worker 未再變更，從已驗證的隔離副本使用既有 Wrangler 設定發布一次。保留既有變數、網域及綁定，完成後同樣讀回驗收。

## 6. 正式驗收與收尾

- 在 `https://flower-shop-vn.com/` 核對 Sitemap、各公開頁 HTTP 狀態、關鍵資源和實際文案。只排除已辨識的 Cloudflare 動態插入內容。重跑手機、桌機關鍵流程和同條件效能後測。影片需驗證封面、播放、跳轉、續播與頭尾 Range 的 HTTP 206 及位元組內容。
- 將發布前後 SHA、Worker 版本與流量、Checks 連結、效能及功能證據存入本機 `dev-notes/`，標明未測項目與異常。若驗收失敗，先確認影響和可回退版本，依授權處理，勿宣告成功。
- **立即檢查**。成功、停止或受阻均須收尾。關閉本輪預覽服務，保留清單與證據，只清理本輪可辨識的暫存副本。用 `git branch -vv` 確認仍在開發分支，用 `git status --porcelain --untracked-files=all` 和第 2 節核對工作樹及發布包。發布成功時，本機兩分支及即時遠端 `main` 應指向相同 SHA。
- **發布後延遲複查**。以正式版本接手 100% 流量的時間為起點，20～30 分鐘後再做一次唯讀檢查。比較開工、發布完成與延遲複查三份快照，核對 Git 狀態、新增或異動副本、工作區 `dist/` 及其清單，記錄時間、差異和結論。若當下無法等候或安排複查，列出預定時段及「待複查」，不得把立即檢查當成延遲結果。未部署不啟動計時。
- 只有狀態輸出為空才回報 Git 乾淨。若有使用者變更、待確認副本或無法安全切換，保留原狀並列明原因。不得用 `git clean`、`git reset --hard`、擅自 stash 或提交無關檔案清空狀態。
