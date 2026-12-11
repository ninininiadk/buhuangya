// Cloud Firestore 資料存取（第 6 章）
// 路徑：users/{uid}、users/{uid}/plans/{planId}、.../tasks/{taskId}、users/{uid}/reports/{weekId}、users/{uid}/exceptions/{date}
// 讀取：onSnapshot 即時同步；寫入：採用計畫、重排都用 writeBatch 一次寫入（單批 ≤ 500 筆）
import { app, FB } from './firebase-app.js';
import { normalizeUser, normalizePlan, normalizeTask, validTask, validPlan } from './normalize.js';
import { isDateStr } from '../clock.js';

const F = await import(FB('firestore'));
const db = F.getFirestore(app);
const { doc, collection, query, where, onSnapshot, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, Timestamp } = F;

const BATCH_LIMIT = 500;

/* ---------------- 路徑 ---------------- */
const userRef = (uid) => doc(db, 'users', uid);
const plansCol = (uid) => collection(db, 'users', uid, 'plans');
const planRef = (uid, pid) => doc(db, 'users', uid, 'plans', pid);
const tasksCol = (uid, pid) => collection(db, 'users', uid, 'plans', pid, 'tasks');
const taskRef = (uid, pid, tid) => doc(db, 'users', uid, 'plans', pid, 'tasks', tid);
const reportRef = (uid, wid) => doc(db, 'users', uid, 'reports', wid);
const exceptionRef = (uid, date) => doc(db, 'users', uid, 'exceptions', date);

/* ---------------- 轉換 ---------------- */
// 讀出：Timestamp → 毫秒數字（畫面與規則程式只處理數字）
const toMillis = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v ?? null);
function read(snap) {
  const d = snap.data({ serverTimestamps: 'estimate' });
  const out = { ...d };
  for (const k of ['createdAt', 'updatedAt', 'doneAt']) if (k in out) out[k] = toMillis(out[k]);
  return out;
}
// 寫入：doneAt 毫秒 → Timestamp
function taskForWrite(t) {
  const n = normalizeTask(t);
  if ('doneAt' in n) n.doneAt = n.doneAt == null ? null : Timestamp.fromMillis(Number(n.doneAt));
  return n;
}
function denied(msg) {
  const e = new Error(`資料格式不正確：${msg}`);
  e.code = 'invalid-argument';
  return e;
}
const TASK_DEFAULTS = { optional: false, done: false, doneAt: null, rescheduledCount: 0 };

/** Firestore 錯誤轉成看得懂的訊息（保留錯誤代碼） */
function wrap(e) {
  if (e.code === 'permission-denied') { const x = new Error('權限不足：只能讀寫自己的資料，請重新登入。'); x.code = e.code; return x; }
  if (e.code === 'unavailable') { const x = new Error('連不上資料庫，請確認網路後再試。'); x.code = e.code; return x; }
  return e;
}
const guard = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { throw wrap(e); } };

function watch(ref, map, cb) {
  return onSnapshot(ref, (snap) => cb(map(snap)), (e) => {
    console.error('Firestore 同步錯誤', e);
    window.dispatchEvent(new CustomEvent('bhy:data-error', { detail: wrap(e) }));
  });
}

/** 超過 500 筆時分批送出（每批各自原子寫入） */
async function commitInChunks(ops) {
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const b = writeBatch(db);
    for (const op of ops.slice(i, i + BATCH_LIMIT)) op(b);
    await b.commit();
  }
}

export const newId = () => doc(collection(db, '_ids')).id;

export const data = {
  newId,

  watchUser: (uid, cb) => watch(userRef(uid), (s) => (s.exists() ? read(s) : null), cb),
  watchPlans: (uid, cb) => watch(plansCol(uid), (qs) => qs.docs.map((d) => ({ id: d.id, ...read(d) })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)), cb),
  watchTasks: (uid, planId, cb, from = null) => watch(
    from ? query(tasksCol(uid, planId), where('date', '>=', from)) : tasksCol(uid, planId),
    (qs) => qs.docs.map((d) => ({ id: d.id, planId, ...read(d) })).sort((a, b) => a.date.localeCompare(b.date)),
    cb,
  ),
  watchReports: (uid, cb) => watch(collection(db, 'users', uid, 'reports'), (qs) => qs.docs.map((d) => ({ id: d.id, ...read(d) })).sort((a, b) => b.weekStart.localeCompare(a.weekStart)), cb),
  watchExceptions: (uid, cb) => watch(collection(db, 'users', uid, 'exceptions'), (qs) => Object.fromEntries(qs.docs.map((d) => [d.data().date, d.data().hours])), cb),

  getUser: guard(async (uid) => {
    const s = await getDoc(userRef(uid));
    return s.exists() ? read(s) : null;
  }),

  setUser: guard((uid, patch) => setDoc(userRef(uid), { ...normalizeUser(patch), updatedAt: serverTimestamp() }, { merge: true })),

  /** 採用計畫：計畫與所有任務一次寫入 */
  createPlan: guard(async (uid, plan, tasks) => {
    const p = normalizePlan({ status: 'active', ...plan });
    if (!validPlan(p)) throw denied('計畫名稱最多 30 字、最多 6 科');
    const ref = doc(plansCol(uid));
    const rows = tasks.map((t) => {
      const n = taskForWrite({ ...TASK_DEFAULTS, source: 'ai', ...t });
      if (!validTask(n)) throw denied(t.title);
      return n;
    });
    if (rows.length + 1 > BATCH_LIMIT) throw denied('單批寫入不可超過 500 筆，請減少章節');
    const b = writeBatch(db);
    b.set(ref, { ...p, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    for (const n of rows) b.set(doc(tasksCol(uid, ref.id)), n);
    await b.commit();
    return ref.id;
  }),

  updatePlan: guard((uid, planId, patch) => updateDoc(planRef(uid, planId), { ...normalizePlan(patch), updatedAt: serverTimestamp() })),

  /** 刪除計畫：子集合不會自動刪，先刪全部任務再刪計畫 */
  deletePlan: guard(async (uid, planId) => {
    const qs = await getDocs(tasksCol(uid, planId));
    const ops = qs.docs.map((d) => (b) => b.delete(d.ref));
    ops.push((b) => b.delete(planRef(uid, planId)));
    await commitInChunks(ops);
  }),

  addTask: guard(async (uid, planId, task) => {
    const n = taskForWrite({ ...TASK_DEFAULTS, source: 'manual', ...task });
    if (!validTask(n)) throw denied(task.title || '任務');
    const ref = doc(tasksCol(uid, planId));
    await setDoc(ref, n);
    return ref.id;
  }),

  updateTask: guard((uid, planId, taskId, patch) => updateDoc(taskRef(uid, planId, taskId), taskForWrite(patch))),

  deleteTask: guard((uid, planId, taskId) => deleteDoc(taskRef(uid, planId, taskId))),

  /** 重排採用：ops = [{ op:'add'|'update'|'delete', planId, taskId?, data? }]，一次寫入 */
  commitBatch: guard(async (uid, ops) => {
    if (ops.length > BATCH_LIMIT) throw denied('單批寫入不可超過 500 筆');
    const b = writeBatch(db);
    for (const o of ops) {
      if (o.op === 'delete') b.delete(taskRef(uid, o.planId, o.taskId));
      else if (o.op === 'add') {
        const n = taskForWrite({ ...TASK_DEFAULTS, source: 'ai', ...o.data });
        if (!validTask(n)) throw denied(o.data.title);
        b.set(doc(tasksCol(uid, o.planId)), n);
      } else b.update(taskRef(uid, o.planId, o.taskId), taskForWrite(o.data));
    }
    await b.commit();
  }),

  saveReport: guard((uid, weekId, r) => setDoc(reportRef(uid, weekId), {
    weekStart: r.weekStart,
    stats: r.stats,
    aiText: String(r.aiText || '').slice(0, 2000),
    suggestions: r.suggestions || [],
    createdAt: serverTimestamp(),
  })),

  setException: guard(async (uid, date, hours) => {
    if (!isDateStr(date)) throw denied('日期格式');
    if (hours == null) await deleteDoc(exceptionRef(uid, date));
    else await setDoc(exceptionRef(uid, date), { date, hours: Math.round(Math.min(12, Math.max(0, Number(hours) || 0)) * 2) / 2 });
  }),

  isEmpty: () => false,
  importMock: () => {},
};
