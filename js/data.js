// 資料存取層（第 6 章資料結構）
// 目前為「模擬 Firestore」：資料存在瀏覽器 localStorage（bhy-cloud:{uid}），
// 並模擬 onSnapshot 即時同步（同分頁立即通知、其他分頁透過 storage 事件同步）與安全規則檢查。
// 串接 Firebase 時，用相同函式名稱改寫為 Firestore 呼叫即可：
//   watchX → onSnapshot、commitBatch → writeBatch、時間戳記 → serverTimestamp()

import { auth } from './firebase.js';
import { isDateStr } from './clock.js';

const CLOUD_PREFIX = 'bhy-cloud:';
const LATENCY = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 正規化（寫入前一律經過） ---------------- */

const str = (v, max) => String(v ?? '').trim().slice(0, max);
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

export function normalizeUser(u) {
  const out = {};
  if ('displayName' in u) out.displayName = str(u.displayName, 60);
  if ('weeklyHours' in u) {
    out.weeklyHours = {};
    for (const k of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) out.weeklyHours[k] = Math.round(clampNum(u.weeklyHours?.[k], 0, 12) * 2) / 2;
  }
  if ('mode' in u) out.mode = u.mode === 'focus' ? 'focus' : 'interleave';
  if ('streak' in u) out.streak = clampInt(u.streak, 0, 100000);
  if ('lastStreakDate' in u) out.lastStreakDate = isDateStr(u.lastStreakDate) ? u.lastStreakDate : '';
  if ('onboarded' in u) out.onboarded = !!u.onboarded;
  return out;
}

export function normalizePlan(p) {
  const out = {};
  if ('name' in p) out.name = str(p.name, 30);
  if ('status' in p) out.status = p.status === 'done' ? 'done' : 'active';
  if ('subjects' in p) {
    out.subjects = (p.subjects || []).slice(0, 6).map((s) => ({
      id: str(s.id, 40),
      name: str(s.name, 20),
      examDate: s.examDate,
      chapters: (s.chapters || []).map((c) => str(c, 40)).filter(Boolean).slice(0, 20),
      feel: ['easy', 'normal', 'hard'].includes(s.feel) ? s.feel : 'normal',
      minutesPerChapter: clampInt(s.minutesPerChapter, 15, 240),
      color: str(s.color, 9),
    }));
  }
  return out;
}

export function normalizeTask(t) {
  const out = {};
  if ('subjectId' in t) out.subjectId = str(t.subjectId, 40);
  if ('title' in t) out.title = str(t.title, 80);
  if ('type' in t) out.type = t.type === 'review' ? 'review' : 'study';
  if ('date' in t) out.date = t.date;
  if ('minutes' in t) out.minutes = clampInt(t.minutes, 5, 600);
  if ('optional' in t) out.optional = !!t.optional;
  if ('done' in t) out.done = !!t.done;
  if ('doneAt' in t) out.doneAt = t.doneAt ?? null;
  if ('rescheduledCount' in t) out.rescheduledCount = clampInt(t.rescheduledCount, 0, 1000);
  if ('source' in t) out.source = t.source === 'manual' ? 'manual' : 'ai';
  return out;
}

/* ---------------- 模擬安全規則（對應 firestore.rules） ---------------- */

function denied(msg) {
  const e = new Error(`權限不足：${msg}`);
  e.code = 'permission-denied';
  return e;
}
function assertOwner(uid) {
  if (!auth.currentUser || auth.currentUser.uid !== uid) throw denied('只能讀寫自己的資料');
}
function validTask(d) {
  return ['subjectId', 'title', 'type', 'date', 'minutes', 'done'].every((k) => k in d)
    && typeof d.title === 'string' && d.title.length > 0 && d.title.length <= 80
    && ['study', 'review'].includes(d.type) && isDateStr(d.date)
    && Number.isInteger(d.minutes) && d.minutes >= 5 && d.minutes <= 600 && typeof d.done === 'boolean';
}
function validPlan(d) {
  return typeof d.name === 'string' && d.name.length <= 30 && Array.isArray(d.subjects) && d.subjects.length <= 6;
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
