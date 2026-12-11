// 本機快取（草稿、提示紀錄等）：登出時清除（NFR-04）
export const CACHE_PREFIX = 'bhy-cache:';

const safe = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 無痕或停用儲存 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
export { safe };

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

export const cache = {
  get(key, fallback = null) {
    const raw = safe.get(CACHE_PREFIX + key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },
  set(key, value) { safe.set(CACHE_PREFIX + key, JSON.stringify(value)); },
  del(key) { safe.del(CACHE_PREFIX + key); },
};
