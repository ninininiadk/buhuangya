// Firebase Authentication：Google 登入（FR-01）
// 彈出視窗被瀏覽器阻擋時，自動改用重新導向登入
import { app, FB } from './firebase-app.js';

const A = await import(FB('auth'));
const fa = A.getAuth(app);
fa.languageCode = 'zh-TW';

const MESSAGES = {
  'auth/popup-closed-by-user': '登入視窗已關閉，請再試一次。',
  'auth/cancelled-popup-request': '登入視窗已關閉，請再試一次。',
  'auth/unauthorized-domain': '這個網址還沒加入 Firebase 授權網域（Authentication → 設定 → 授權網域）。',
  'auth/operation-not-allowed': 'Firebase 尚未啟用 Google 登入（Authentication → 登入方式）。',
  'auth/network-request-failed': '網路連線失敗，請確認網路後再試。',
  'auth/too-many-requests': '嘗試次數太多，請稍後再試。',
};
const friendly = (e) => {
  const err = new Error(MESSAGES[e.code] || e.message || '登入失敗');
  err.code = e.code || 'unknown';
  return err;
};

const listeners = new Set();
let current = null;
let ready = false;
const toUser = (u) => (u ? {
  uid: u.uid,
  displayName: u.displayName || (u.email ? u.email.split('@')[0] : '同學'),
  email: u.email || '',
  photoURL: u.photoURL || null,
} : null);

A.onAuthStateChanged(fa, (u) => {
  current = toUser(u);
  ready = true;
  for (const cb of listeners) cb(current);
});
export let redirectError = null;
A.getRedirectResult(fa).catch((e) => { redirectError = friendly(e); });

export const auth = {
  isMock: false,
  accounts: [],
  get ready() { return ready; },
  get currentUser() { return current; },
  onChange(cb) {
    listeners.add(cb);
    if (ready) cb(current);
    return () => listeners.delete(cb);
  },
  async signInWithGoogle() {
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await A.signInWithPopup(fa, provider);
    } catch (e) {
      if (e.code === 'auth/popup-blocked') {
        try { await A.signInWithRedirect(fa, provider); return; } catch (e2) { throw friendly(e2); }
      }
      throw friendly(e);
    }
  },
  async signOut() { await A.signOut(fa); },
};
