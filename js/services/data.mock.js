// 模擬 Firestore（離線展示與自動化測試用）
// 資料存在瀏覽器 localStorage（bhy-cloud:{uid}），模擬 onSnapshot 即時同步與安全規則檢查。
// 函式名稱與參數和 data.firebase.js 完全相同。

import { auth } from '../firebase.js';
import { isDateStr } from '../clock.js';

const CLOUD_PREFIX = 'bhy-cloud:';
const LATENCY = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

import { normalizeUser, normalizePlan, normalizeTask, validTask, validPlan } from './normalize.js';
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

/* ---------------- 模擬安全規則（對應 firestore.rules） ---------------- */

function denied(msg) {
  const e = new Error(`權限不足：${msg}`);
  e.code = 'permission-denied';
  return e;
}
function assertOwner(uid) {
  if (!auth.currentUser || auth.currentUser.uid !== uid) throw denied('只能讀寫自己的資料');
}
/* ---------------- 模擬雲端儲存 ---------------- */

function readCloud(uid) {
  try {
    const raw = localStorage.getItem(CLOUD_PREFIX + uid);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { user: null, plans: {}, tasks: {}, reports: {}, exceptions: {} };
}
function writeCloud(uid, db) {
  localStorage.setItem(CLOUD_PREFIX + uid, JSON.stringify(db));
}

const subs = new Set(); // { uid, kind, planId, cb }

function snapshot(sub) {
  const db = readCloud(sub.uid);
  switch (sub.kind) {
    case 'user': return db.user ? { ...db.user } : null;
    case 'plans': return Object.entries(db.plans).map(([id, p]) => ({ id, ...p })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    case 'tasks': {
      const list = Object.entries(db.tasks[sub.planId] || {}).map(([id, t]) => ({ id, planId: sub.planId, ...t }));
      return (sub.from ? list.filter((t) => t.date >= sub.from) : list).sort((a, b) => a.date.localeCompare(b.date));
    }
    case 'reports': return Object.entries(db.reports).map(([id, r]) => ({ id, ...r })).sort((a, b) => b.weekStart.localeCompare(a.weekStart));
    case 'exceptions': return Object.fromEntries(Object.values(db.exceptions).map((e) => [e.date, e.hours]));
    default: return null;
  }
}

function notify(uid) {
  for (const s of subs) if (s.uid === uid) queueMicrotask(() => subs.has(s) && s.cb(snapshot(s)));
}

function watch(uid, kind, cb, extra = {}) {
  assertOwner(uid);
  const s = { uid, kind, cb, ...extra };
  subs.add(s);
  setTimeout(() => subs.has(s) && cb(snapshot(s)), LATENCY);
  return () => subs.delete(s);
}

try {
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith(CLOUD_PREFIX)) notify(e.key.slice(CLOUD_PREFIX.length));
  });
} catch { /* ignore */ }

export function newId() {
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 20; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}
const now = () => Date.now(); // 串接後改為 serverTimestamp()

async function mutate(uid, fn) {
  assertOwner(uid);
  await sleep(LATENCY);
  const db = readCloud(uid);
  const result = fn(db); // fn 內丟錯 → 整批不寫入（模擬 writeBatch 原子性）
  writeCloud(uid, db);
  notify(uid);
  return result;
}

/* ---------------- 對外 API ---------------- */

export const data = {
  newId,

  watchUser: (uid, cb) => watch(uid, 'user', cb),
  watchPlans: (uid, cb) => watch(uid, 'plans', cb),
  /** from：只讀日期 ≥ from 的任務（首頁讀今天前 30 天起） */
  watchTasks: (uid, planId, cb, from = null) => watch(uid, 'tasks', cb, { planId, from }),
  watchReports: (uid, cb) => watch(uid, 'reports', cb),
  watchExceptions: (uid, cb) => watch(uid, 'exceptions', cb),

  async getUser(uid) {
    assertOwner(uid);
    await sleep(LATENCY);
    return readCloud(uid).user;
  },

  setUser: (uid, patch) => mutate(uid, (db) => {
    db.user = { ...(db.user || {}), ...normalizeUser(patch), updatedAt: now() };
  }),

  /** 採用計畫：計畫與所有任務一次寫入 */
  createPlan: (uid, plan, tasks) => mutate(uid, (db) => {
    const id = newId();
    const p = { ...normalizePlan({ status: 'active', ...plan }), createdAt: now(), updatedAt: now() };
    if (!validPlan(p)) throw denied('計畫格式不正確');
    if (tasks.length > 500) throw new Error('單批寫入不可超過 500 筆');
    const tmap = {};
    for (const t of tasks) {
      const n = normalizeTask({ optional: false, done: false, doneAt: null, rescheduledCount: 0, source: 'ai', ...t });
      if (!validTask(n)) throw denied(`任務格式不正確：${t.title}`);
      tmap[newId()] = n;
    }
    db.plans[id] = p;
    db.tasks[id] = tmap;
    return id;
  }),

  updatePlan: (uid, planId, patch) => mutate(uid, (db) => {
    if (!db.plans[planId]) throw new Error('找不到計畫');
    const p = { ...db.plans[planId], ...normalizePlan(patch), updatedAt: now() };
    if (!validPlan(p)) throw denied('計畫格式不正確');
    db.plans[planId] = p;
  }),

  deletePlan: (uid, planId) => mutate(uid, (db) => {
    delete db.plans[planId];
    delete db.tasks[planId];
  }),

  addTask: (uid, planId, task) => mutate(uid, (db) => {
    const n = normalizeTask({ optional: false, done: false, doneAt: null, rescheduledCount: 0, source: 'manual', ...task });
    if (!validTask(n)) throw denied('任務格式不正確');
    const id = newId();
    (db.tasks[planId] ||= {})[id] = n;
    return id;
  }),

  updateTask: (uid, planId, taskId, patch) => mutate(uid, (db) => {
    const cur = db.tasks[planId]?.[taskId];
    if (!cur) throw new Error('找不到任務');
    const n = { ...cur, ...normalizeTask(patch) };
    if (!validTask(n)) throw denied('任務格式不正確');
    db.tasks[planId][taskId] = n;
  }),

  deleteTask: (uid, planId, taskId) => mutate(uid, (db) => {
    delete db.tasks[planId]?.[taskId];
  }),

  /**
   * 批次寫入（重排採用）：ops = [{ op:'add'|'update'|'delete', planId, taskId?, data? }]
   * 任何一筆不合格 → 整批不寫入
   */
  commitBatch: (uid, ops) => mutate(uid, (db) => {
    if (ops.length > 500) throw new Error('單批寫入不可超過 500 筆');
    const draft = JSON.parse(JSON.stringify(db.tasks));
    for (const o of ops) {
      const list = (draft[o.planId] ||= {});
      if (o.op === 'delete') { delete list[o.taskId]; continue; }
      if (o.op === 'add') {
        const n = normalizeTask({ optional: false, done: false, doneAt: null, rescheduledCount: 0, source: 'ai', ...o.data });
        if (!validTask(n)) throw denied(`任務格式不正確：${o.data.title}`);
        list[newId()] = n;
        continue;
      }
      if (!list[o.taskId]) throw new Error('找不到任務');
      const n = { ...list[o.taskId], ...normalizeTask(o.data) };
      if (!validTask(n)) throw denied(`任務格式不正確：${n.title}`);
      list[o.taskId] = n;
    }
    db.tasks = draft;
  }),

  saveReport: (uid, weekId, report) => mutate(uid, (db) => {
    db.reports[weekId] = {
      weekStart: report.weekStart,
      stats: report.stats,
      aiText: str(report.aiText, 2000),
      suggestions: report.suggestions || [],
      createdAt: now(),
    };
  }),

  /** hours = null → 取消例外 */
  setException: (uid, date, hours) => mutate(uid, (db) => {
    if (!isDateStr(date)) throw new Error('日期格式不正確');
    if (hours == null) delete db.exceptions[date];
    else db.exceptions[date] = { date, hours: Math.round(clampNum(hours, 0, 12) * 2) / 2 };
  }),

  /** 模擬模式專用：檢查帳號是否還沒有任何資料 */
  isEmpty(uid) {
    const db = readCloud(uid);
    return !db.user && !Object.keys(db.plans).length;
  },
  /** 模擬模式專用：寫入整份範例資料 */
  importMock(uid, db) {
    assertOwner(uid);
    writeCloud(uid, db);
    notify(uid);
  },
};
