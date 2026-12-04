// 應用狀態與資料同步：畫面只讀 state、只呼叫這裡的動作，不直接碰資料層
import { data } from './data.js';
import { auth, cache } from './firebase.js';
import { todayStr, addDays, isoWeekId } from './clock.js';
import {
  defaultWeeklyHours, minutesByDate, computeStreak, planShouldEnd, weekStats, lastWeekStart, completion,
} from './scheduler.js';
import * as ai from './ai.js';

export const state = {
  user: null,
  profile: undefined, // undefined = 讀取中；null = 沒有資料
  plans: undefined,
  tasks: {},          // planId → task[]
  exceptions: {},
  reports: [],
  checksDone: false,
  newReportId: null,
};

const listeners = new Set();
let pending = false;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() {
  if (pending) return;
  pending = true;
  queueMicrotask(() => { pending = false; for (const fn of listeners) fn(state); });
}

let unsubs = [];
const taskSubs = new Map();

export function startSession(user) {
  stopSession();
  Object.assign(state, { user, profile: undefined, plans: undefined, tasks: {}, exceptions: {}, reports: [], checksDone: false, newReportId: null, loadedOnce: false });
  const uid = user.uid;
  unsubs.push(data.watchUser(uid, (u) => { state.profile = u; emit(); }));
  unsubs.push(data.watchPlans(uid, (plans) => { state.plans = plans; syncTaskWatches(plans); emit(); }));
  unsubs.push(data.watchExceptions(uid, (ex) => { state.exceptions = ex; emit(); }));
  unsubs.push(data.watchReports(uid, (r) => { state.reports = r; emit(); }));
  emit();
}

export function stopSession() {
  unsubs.forEach((u) => u());
  unsubs = [];
  for (const u of taskSubs.values()) u();
  taskSubs.clear();
  Object.assign(state, { user: null, profile: undefined, plans: undefined, tasks: {}, exceptions: {}, reports: [], checksDone: false, loadedOnce: false });
  emit();
}

function syncTaskWatches(plans) {
  const ids = new Set(plans.map((p) => p.id));
  for (const [id, u] of taskSubs) if (!ids.has(id)) { u(); taskSubs.delete(id); delete state.tasks[id]; }
  for (const p of plans) {
    if (taskSubs.has(p.id)) continue;
    // 進行中計畫：讀今天前 30 天起的任務（第 6 章讀取方式）；已結束計畫讀全部（唯讀檢視）
    const from = p.status === 'active' ? addDays(todayStr(), -30) : null;
    taskSubs.set(p.id, data.watchTasks(state.user.uid, p.id, (list) => { state.tasks[p.id] = list; emit(); }, from));
  }
}

/* ---------------- 衍生資料 ---------------- */

// 第一次全部讀完後就視為已載入（之後新增計畫時不會閃回讀取畫面）
export function isLoaded() {
  if (state.loadedOnce) return true;
  const ok = state.profile !== undefined && state.plans !== undefined && state.plans.every((p) => state.tasks[p.id] !== undefined);
  if (ok) state.loadedOnce = true;
  return ok;
}

export function settings() {
  return {
    weeklyHours: state.profile?.weeklyHours || defaultWeeklyHours(),
    mode: state.profile?.mode || 'interleave',
  };
}
export const activePlans = () => (state.plans || []).filter((p) => p.status === 'active');
export const planById = (id) => (state.plans || []).find((p) => p.id === id);
export const tasksOf = (planId) => state.tasks[planId] || [];

/** 所有進行中計畫的任務（附 subjectKey = planId:subjectId 方便跨計畫） */
export function activeTasks() {
  return activePlans().flatMap((p) => tasksOf(p.id).map((t) => ({ ...t, planId: p.id, subjectKey: `${p.id}:${t.subjectId}` })));
}
export function activeSubjects() {
  return activePlans().flatMap((p) => p.subjects.map((s) => ({ ...s, key: `${p.id}:${s.id}`, planId: p.id, planName: p.name })));
}
export function subjectOf(planId, subjectId) {
  return planById(planId)?.subjects.find((s) => s.id === subjectId);
}
/** 其他進行中計畫每天已排的分鐘（FR-04 每日上限要扣掉） */
export function otherMinutes(excludePlanId = null) {
  return minutesByDate(activePlans().filter((p) => p.id !== excludePlanId).flatMap((p) => tasksOf(p.id)));
}
export function planCompletion(planId) { return completion(tasksOf(planId)); }

/* ---------------- 動作 ---------------- */

const uid = () => state.user.uid;

export const saveProfile = (patch) => data.setUser(uid(), patch);

export function finishOnboarding({ weeklyHours, mode }) {
  return data.setUser(uid(), {
    displayName: state.user.displayName, weeklyHours, mode, streak: state.profile?.streak || 0,
    lastStreakDate: state.profile?.lastStreakDate || '', onboarded: true,
  });
}

export function toggleTask(task, done) {
  return data.updateTask(uid(), task.planId, task.id, { done, doneAt: done ? Date.now() : null });
}
export const updateTask = (task, patch) => data.updateTask(uid(), task.planId, task.id, patch);
export const addTask = (planId, task) => data.addTask(uid(), planId, { ...task, source: 'manual' });
export const deleteTask = (task) => data.deleteTask(uid(), task.planId, task.id);
export const deletePlan = (planId) => data.deletePlan(uid(), planId);
export const updatePlan = (planId, patch) => data.updatePlan(uid(), planId, patch);
export const setException = (date, hours) => data.setException(uid(), date, hours);

export function createPlan(plan, tasks) {
  return data.createPlan(uid(), plan, tasks.map((t) => ({
    subjectId: t.subjectId, title: t.title, type: t.type, date: t.date, minutes: t.minutes,
    optional: !!t.optional, source: t.source || 'ai',
  })));
}

/** 套用重排結果（一次寫入）：被移動的任務 rescheduledCount + 1 */
export function applyReplan(result) {
  const ops = [];
  for (const c of result.changes) {
    ops.push({ op: 'update', planId: c.task.planId, taskId: c.task.id, data: { date: c.to, rescheduledCount: (c.task.rescheduledCount || 0) + 1 } });
  }
  for (const a of result.adds) {
    ops.push({ op: 'add', planId: a.planId, data: { subjectId: a.subjectId, title: a.title, type: a.type, date: a.date, minutes: a.minutes, optional: !!a.optional, source: 'ai' } });
  }
  for (const d of result.deletes) ops.push({ op: 'delete', planId: d.planId, taskId: d.id });
  return data.commitBatch(uid(), ops);
}

/* ---------------- 每次開啟的檢查（流程 B） ---------------- */

export async function runDailyChecks() {
  if (state.checksDone || !isLoaded() || !state.profile?.onboarded) return;
  state.checksDone = true;
  const today = todayStr();
  // FR-11：所有考試日都過去 → 自動結束
  for (const p of activePlans()) {
    if (planShouldEnd(p, today)) await data.updatePlan(uid(), p.id, { status: 'done' });
  }
  await refreshStreak();
  await maybeWeeklyReport();
}

/** FR-10：連續完成天數（存回使用者文件） */
export async function refreshStreak() {
  const today = todayStr();
  const all = (state.plans || []).flatMap((p) => tasksOf(p.id));
  const streak = computeStreak(all, today);
  if (state.profile && (state.profile.streak !== streak || state.profile.lastStreakDate !== today)) {
    await data.setUser(uid(), { streak, lastStreakDate: today });
  }
  return streak;
}

/** FR-12：每週第一次開啟（週一起），上週週報不存在且上週有任務 → 自動產生 */
async function maybeWeeklyReport() {
  const ws = lastWeekStart(todayStr());
  const id = isoWeekId(ws);
  if (state.reports.some((r) => r.id === id)) return;
  try { await generateReport(ws, { silentIfEmpty: true }); } catch (e) { console.warn('週報產生失敗（不影響其他功能）', e); }
}

export async function generateReport(ws, { silentIfEmpty = false, onStatus } = {}) {
  const plans = state.plans || [];
  const tasks = plans.flatMap((p) => tasksOf(p.id).map((t) => ({ ...t, planId: p.id })));
  const stats = weekStats({ tasks, plans, ws });
  if (!stats.planned) {
    if (silentIfEmpty) return null;
    const e = new Error('那一週沒有任務，不產生週報。'); e.code = 'empty'; throw e;
  }
  const res = await ai.weeklyReport(stats, settings(), { onStatus });
  const id = isoWeekId(ws);
  await data.saveReport(uid(), id, { weekStart: ws, stats, aiText: res.text, suggestions: res.suggestions });
  state.newReportId = id;
  cache.set('newReport', id);
  emit();
  return id;
}

export { cache, auth };
