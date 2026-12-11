// 登入服務入口（FR-01）：依設定載入真正的 Firebase Authentication 或模擬登入
// 畫面程式只用：auth.onChange / auth.signInWithGoogle / auth.signOut / auth.currentUser / auth.ready
import { USE_MOCK } from './config.js';
import { clearLocalCache, cache, CACHE_PREFIX } from './services/cache.js';

const impl = USE_MOCK ? await import('./services/auth.mock.js') : await import('./services/auth.firebase.js');

export const auth = impl.auth;
const rawSignOut = auth.signOut.bind(auth);
auth.signOut = async () => { await rawSignOut(); clearLocalCache(); };

export const MOCK_ACCOUNTS = impl.MOCK_ACCOUNTS || [];
export const redirectError = () => impl.redirectError || null;
export { clearLocalCache, cache, CACHE_PREFIX };
