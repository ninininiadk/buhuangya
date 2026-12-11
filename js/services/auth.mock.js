// 模擬 Google 登入（離線展示與自動化測試用）
import { safe } from './cache.js';

const SESSION_KEY = 'bhy-session';

export const MOCK_ACCOUNTS = [
  { uid: 'mock-demo', displayName: '余妍萱', email: 'demo.student@example.com', note: '含範例計畫（體驗所有功能）', seed: true },
  { uid: 'mock-new', displayName: '林小鴨', email: 'new.student@example.com', note: '全新帳號（從首次設定開始）', seed: false },
];

const listeners = new Set();
let current = null;
const load = () => { try { return JSON.parse(safe.get(SESSION_KEY)); } catch { return null; } };
const emit = () => { for (const cb of listeners) cb(current); };

export const auth = {
  isMock: true,
  ready: true,
  accounts: MOCK_ACCOUNTS,
  get currentUser() { return current; },
  onChange(cb) { listeners.add(cb); cb(current); return () => listeners.delete(cb); },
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
  async signOut() { current = null; safe.del(SESSION_KEY); emit(); },
};

current = load();
try { window.addEventListener('storage', (e) => { if (e.key === SESSION_KEY) { current = load(); emit(); } }); } catch { /* ignore */ }
