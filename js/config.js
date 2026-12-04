// 系統設定
// 本階段（前端開發）使用模擬服務；串接 Firebase 時把 USE_MOCK 改為 false，
// 並在 firebase.js / data.js / ai.js 填入真實實作（介面不變，畫面程式不用改）。

export const USE_MOCK = true;

// AI 模型備援順序（第 8 章）：逾時或 503／429 時自動換下一個
export const AI_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
export const AI_TIMEOUT_MS = 30000;

// Firebase 網頁設定（串接時逐字貼上主控台的 firebaseConfig，避免 appId 打錯）
export const FIREBASE_CONFIG = null;
export const APP_CHECK_SITE_KEY = null;

// 開發用網址參數（只在模擬模式生效）：
//   ?today=2026-12-10   模擬今天日期
//   ?ai=503|fail|badjson|slow   模擬 AI 錯誤情境
//   ?aiTimeout=3000     縮短 AI 逾時（測試用）
export const DEV_PARAMS = (() => {
  try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); }
})();
