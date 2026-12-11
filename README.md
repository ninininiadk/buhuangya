# 不慌鴨（AI 讀書計畫助手）

> 考試來了？不慌呀～

用 AI 把考試範圍拆成每天讀得完的任務，落後時一鍵重排。電腦版為主、手機版為輔的 Web App。

**目前進度：前端完成；後端串接 Firebase（Google 登入、Cloud Firestore、Firebase AI Logic）。**

- `js/config.js` 的 `FIREBASE_CONFIG` 有填 → 使用真正的 Firebase。
- 沒填，或網址加 `?mock=1` → 使用模擬服務（離線展示、自動化測試用）。

## 本機執行

ES Modules 需要透過網頁伺服器開啟（直接點兩下 index.html 不能執行）：

```bash
cd buhuangya
python3 -m http.server 8765
# 瀏覽器開啟 http://localhost:8765/
```

VS Code 使用者也可以用 Live Server 擴充套件。

### 模擬帳號

按「使用 Google 登入」會出現模擬帳號選單：

| 帳號 | 用途 |
| --- | --- |
| 余妍萱（示範） | 已有範例資料：期末考計畫（昨天有沒完成的任務 → 體驗落後重排）、多益計畫、已過期的期中考計畫（開啟時自動結束）、歷史週報 |
| 林小鴨（新帳號） | 空白帳號，從首次設定開始 |

### 開發用網址參數

| 參數 | 用途 |
| --- | --- |
| `?today=2026-12-10` | 模擬今天日期（測試跨日、落後、計畫結束、週報） |
| `?ai=503` | 第一個模型回 503 → 自動換下一個模型 |
| `?ai=fail` | 三個模型都失敗 → 顯示錯誤原因與「再試一次」 |
| `?ai=badjson` | AI 回傳格式錯誤 → 重試一次後顯示「AI 這次沒排好」 |
| `?ai=slow&aiTimeout=3000` | 模擬逾時換模型 |

清除所有模擬資料：瀏覽器開發者工具 → Application → Local Storage → 刪除 `bhy-` 開頭的項目。

## 功能（對照最終系統規格書）

| 編號 | 功能 | 位置 |
| --- | --- | --- |
| FR-01 | Google 登入／登出（模擬） | 介紹頁、設定 |
| FR-02 | 首次設定精靈、每週可讀時數、排程偏好 | 首次設定、設定 |
| FR-03 | 建立／編輯／刪除考試計畫、多份計畫 | 新增考試計畫、計畫詳情 |
| FR-04 | AI 產生讀書計畫（程式計算＋模擬 AI＋5 條檢查規則） | 幫我排計畫 |
| FR-05 | 摘要卡、時間不夠的建議、預覽修改後採用 | 計畫預覽 |
| FR-06 | 清單／月曆、拖曳改日期、編輯／刪除／手動新增、重新排程剩下的任務 | 計畫詳情 |
| FR-07 | 今日任務與勾選 | 首頁 |
| FR-08 | 各科進度、考試倒數、來得及判斷 | 首頁、計畫詳情 |
| FR-09 | 落後偵測與重排（前後對照） | 首頁 → 重排對照 |
| FR-10 | 不慌鴨狀態、完成動畫、連續天數 | 首頁 |
| FR-11 | 計畫列表、自動結束 | 我的計畫 |
| FR-12 | AI 週報（加分） | 週報 |
| FR-13 | 貼上公告拆章節（加分） | 科目卡「貼上公告」 |
| FR-14 | 特定日期例外（加分） | 計畫詳情 → 點日期 |

## 檔案結構

```
buhuangya/
├─ index.html            單頁應用程式入口
├─ css/style.css         設計規範（色彩、字級、元件、RWD）
├─ js/
│  ├─ config.js          USE_MOCK 開關、AI 模型備援順序、Firebase 設定位置
│  ├─ clock.js           日期工具（Asia/Taipei、週一為一週開始）
│  ├─ scheduler.js       時數計算、排程、檢查規則、建議、來得及、不慌鴨狀態（純函式）
│  ├─ firebase.js        登入服務（目前：模擬 Google 登入）＋本機快取
│  ├─ data.js            資料存取層（目前：模擬 Firestore，含即時同步與安全規則檢查）
│  ├─ ai.js              AI 服務（目前：模擬，保留備援／逾時／重試流程）
│  ├─ store.js           應用狀態、資料訂閱、使用者動作
│  ├─ planner.js         建立計畫與重排流程（串起程式計算與 AI）
│  ├─ components.js      月曆、清單、當日側欄、任務對話框、AI 等待畫面
│  ├─ ui.js              h()、線條圖示、不慌鴨插圖、對話框、提示
│  ├─ app.js             路由與版面
│  ├─ views/             各頁面
│  └─ mock/seed.js       示範帳號的範例資料
├─ firestore.rules       安全規則（第 6 章）
├─ tests/                規則測試、功能測試、截圖
└─ TESTING.md            測試紀錄
```

## 前後端分工

| 圖上的位置 | 本系統 | 檔案 |
| --- | --- | --- |
| 前端：瀏覽器 | HTML／CSS／JavaScript（ES Modules，無框架） | `index.html`、`css/`、`js/views/` |
| 部署 | GitHub Pages | `https://ninininiadk.github.io/buhuangya/` |
| 後端：Google 登入 | Firebase Authentication（彈出視窗，被阻擋時改用重新導向） | `js/services/auth.firebase.js` |
| 後端：資料庫 | Cloud Firestore（onSnapshot 即時同步、writeBatch 一次寫入）＋安全規則 | `js/services/data.firebase.js`、`firestore.rules` |
| 後端：AI 與權限驗證 | Firebase AI Logic（Gemini）＋ App Check；權限由 Firestore 安全規則把關 | `js/services/ai.firebase.js`、`js/ai.js` |

不使用 Cloud Functions：Cloud Functions 需要付費的 Blaze 方案；本系統用 Firebase AI Logic 從前端安全呼叫 Gemini（API 金鑰不放在程式裡，由 Firebase 代管，可加 App Check 防濫用），資料權限由安全規則驗證，在免費的 Spark 方案就能完成。

## 分層設計

畫面（views）→ 狀態與動作（store / planner）→ 服務入口（firebase.js / data.js / ai.js）→ 實作（`js/services/*.firebase.js` 或 `*.mock.js`）

畫面程式不會直接碰資料庫或 AI；真實與模擬兩套實作的函式名稱與參數完全相同。

## Firebase 專案設定

1. Firebase 主控台新增專案 `buhuangya`（Spark 免費方案）。
2. 新增網頁應用程式，把 `firebaseConfig` 整段貼到 `js/config.js` 的 `FIREBASE_CONFIG`。
3. Authentication → 啟用 Google；設定 → 授權網域加入 `ninininiadk.github.io`。
4. Firestore Database → 建立資料庫（asia-east1、正式版模式）→ 規則貼上 `firestore.rules` → 發布。
5. AI Logic → 開始使用 → Gemini Developer API。
6. App Check：Google Cloud「Fraud Defense」建立網站金鑰（網域 `ninininiadk.github.io`、`localhost`）→ Firebase App Check 註冊網頁應用程式（Fraud Defense 供應商）→ 金鑰填入 `APP_CHECK_SITE_KEY`。

本專案以上 6 步皆已設定完成（專案 ID：`buhuangya`，Firestore 位置 asia-east1）。

## 測試

```bash
node --test tests/scheduler.test.mjs   # 規則測試
python3 tests/e2e.py                   # 功能測試（需先啟動伺服器，並安裝 playwright；測試會自動加 ?mock=1 使用模擬服務）
```

結果見 `TESTING.md`。
