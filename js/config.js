// 系統設定
// FIREBASE_CONFIG 有填 → 使用真正的 Firebase（Google 登入、Firestore、AI Logic）
// FIREBASE_CONFIG 為 null，或網址加 ?mock=1 → 使用模擬服務（離線展示、自動化測試用）

// Firebase 網頁設定：從 Firebase 主控台「專案設定 → 你的應用程式」整段複製，逐字貼上（避免 appId 打錯）
// 這段是公開設定，不是密碼，放在前端是正常的；資料安全由 firestore.rules 保護
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBCe1l_xvTl1h7k_w0arh1G7q1l6SSGihw',
  authDomain: 'buhuangya.firebaseapp.com',
  projectId: 'buhuangya',
  storageBucket: 'buhuangya.firebasestorage.app',
  messagingSenderId: '1001278328112',
  appId: '1:1001278328112:web:e6c5dd40572d2e0de54cf5',
};

// App Check（Fraud Defense／reCAPTCHA Enterprise 網站金鑰）；未設定時不啟用
export const APP_CHECK_SITE_KEY = '6Lc7okQuAAAAAFGQGOhFOqZhaRtT-2QcLeOjcOH5';

export const FIREBASE_VERSION = '12.5.0';

// AI 模型備援順序（第 8 章）：逾時或 503／429／404 時自動換下一個
export const AI_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
export const AI_TIMEOUT_MS = 30000;

export const DEV_PARAMS = (() => {
  try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); }
})();

export const USE_MOCK = !FIREBASE_CONFIG || DEV_PARAMS.get('mock') === '1';

// 開發用網址參數（只在模擬模式生效）：
//   ?mock=1             強制使用模擬服務
//   ?today=2026-12-10   模擬今天日期
//   ?ai=503|fail|badjson|slow   模擬 AI 錯誤情境
//   ?aiTimeout=3000     縮短 AI 逾時（測試用）
