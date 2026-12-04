// 登入服務（FR-01）
// 目前為「模擬 Google 登入」；串接時改用 Firebase Authentication：
//   signInWithPopup(auth, new GoogleAuthProvider())，遇到 auth/popup-blocked 改用 signInWithRedirect
// 對外介面（畫面程式只用這些）：
//   auth.onChange(cb) / auth.signInWithGoogle(accountId?) / auth.signOut() / auth.currentUser / clearLocalCache()

import { USE_MOCK } from './config.js';

const SESSION_KEY = 'bhy-session';
export const CACHE_PREFIX = 'bhy-cache:';

const safe = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 無痕或停用儲存 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// 模擬的 Google 帳號（只在開發模式出現）
export const MOCK_ACCOUNTS = [
  { uid: 'mock-demo', displayName: '余妍萱', email: 'demo.student@example.com', note: '含範例計畫（體驗所有功能）', seed: true },
  { uid: 'mock-new', displayName: '林小鴨', email: 'new.student@example.com', note: '全新帳號（從首次設定開始）', seed: false },
];

const listeners = new Set();
let current = null;

function load() {
  const raw = safe.get(SESSION_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function emit() { for (const cb of listeners) cb(current); }

/** NFR-04：登出後清除本機快取（草稿、提示紀錄等） */
export function clearLocalCache() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
  } catch { /* ignore */ }
}

export const auth = {
  isMock: USE_MOCK,
  accounts: MOCK_ACCOUNTS,
  get currentUser() { return current; },

  onChange(cb) {
    listeners.add(cb);
    cb(current);
    return () => listeners.delete(cb);
  },

  async signInWithGoogle(accountId) {
    await new Promise((r) => setTimeout(r, 350));
    const acc = MOCK_ACCOUNTS.find((a) => a.uid === accountId);
    if (!acc) {
      const err = new Error('登入視窗已關閉，請再試一次。');
      err.code = 'auth/popup-closed-by-user';
      throw err;
    }
    current = { uid: acc.uid, displayName: acc.displayName, email: acc.email, photoURL: null, seed: acc.seed };
    safe.set(SESSION_KEY, JSON.stringify(current));
    emit();
    return current;
  },

  async signOut() {
    current = null;
    safe.del(SESSION_KEY);
    clearLocalCache();
    emit();
  },
};

current = load();

// 其他分頁登入／登出時同步
try {
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_KEY) { current = load(); emit(); }
  });
} catch { /* 非瀏覽器環境 */ }

/** 本機快取（會在登出時清除） */
export const cache = {
  get(key, fallback = null) {
    const raw = safe.get(CACHE_PREFIX + key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },
  set(key, value) { safe.set(CACHE_PREFIX + key, JSON.stringify(value)); },
  del(key) { safe.del(CACHE_PREFIX + key); },
};
