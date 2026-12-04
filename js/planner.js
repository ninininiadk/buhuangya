// 規劃流程：建立計畫草稿（FR-04/05）、落後重排與重排剩餘任務（FR-09/06）
// 數字計算與檢查都在 scheduler.js；這裡負責把狀態、程式計算與 AI 串起來
import { todayStr } from './clock.js';
import { draftPlan, suggestFixes, summarize, checkSchedule, replanPlan, affectedDays, overdueTasks, capOn, CAP_RATIO } from './scheduler.js';
import * as ai from './ai.js';
import { state, settings, otherMinutes, activePlans, tasksOf, cache } from './store.js';

/* ---------------- 建立計畫 ---------------- */

/**
 * form = { name, subjects:[{id,name,examDate,chapters,feel,minutesPerChapter,color}] }
 * opts = { optionalMap, weeklyHours（建議套用後的時數）, onStatus }
 * 回傳 draftState：排得下 → 呼叫 AI 排日期並檢查；排不下 → 不呼叫 AI，直接回傳建議
 */
export async function generateDraft(form, opts = {}) {
  const base = settings();
  const s = { ...base, weeklyHours: opts.weeklyHours || base.weeklyHours };
  const input = {
    subjects: form.subjects, optionalMap: opts.optionalMap || {}, today: todayStr(), settings: s,
    exceptions: state.exceptions, otherMinutes: otherMinutes(), mode: s.mode,
  };
  const d = draftPlan(input);
  const draft = {
    form, optionalMap: input.optionalMap, weeklyHours: opts.weeklyHours || null, mode: s.mode,
    feasible: d.feasible, tasks: [], summary: null, suggestions: [], note: '', model: '', adopted: false,
  };
  if (!d.feasible) {
    draft.suggestions = suggestFixes(input);
    draft.summary = summarize(d, form.subjects);
    draft.tasks = d.tasks.map(withTempId);
    return draft;
  }
  const caps = {};
  for (let day = d.startDate; day < d.lastExam; day = nextDay(day)) caps[day] = capOn(day, d.ctx);
  const payload = {
    today: input.today, mode: s.mode,
    subjects: form.subjects.map((x) => ({ id: x.id, name: x.name, examDate: x.examDate, chapters: x.chapters, demandMinutes: d.demand[x.id] })),
    tasks: d.tasks.map((t) => ({ subjectId: t.subjectId, title: t.title, minutes: t.minutes, type: t.type })),
    dailyCapMinutes: caps,
  };
  const validate = (json) => {
    if (!Array.isArray(json.tasks)) return ['缺少 tasks'];
    return checkSchedule({ tasks: json.tasks, subjects: form.subjects, startDate: d.startDate, ctx: { caps }, mode: s.mode, demand: d.demand }).map((e) => e.msg);
  };
  const res = await ai.generatePlan(payload, d.tasks, { onStatus: opts.onStatus, validate });
  const optFlag = new Map(d.tasks.map((t) => [`${t.subjectId}|${t.title}`, !!t.optional]));
  draft.tasks = res.tasks.map((t) => withTempId({ ...t, optional: optFlag.get(`${t.subjectId}|${t.title}`) || false, source: 'ai' }));
  draft.summary = summarize({ ...d, tasks: draft.tasks }, form.subjects);
  draft.note = res.note;
  draft.model = res.model;
  return draft;
}

const nextDay = (d) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
let tmp = 0;
const withTempId = (t) => ({ ...t, id: t.id || `tmp${++tmp}` });

export const saveDraft = (d) => cache.set('draft', d);
export const loadDraft = () => cache.get('draft');
export const clearDraft = () => cache.del('draft');

/** 預覽中修改任務後重算摘要 */
export function resummarize(draft) {
  const start = nextDay(todayStr());
  const lastExam = draft.form.subjects.reduce((m, s) => (s.examDate > m ? s.examDate : m), start);
  const demand = Object.fromEntries((draft.summary?.perSubject || []).map((p) => [p.id, p.demand]));
  return summarize({ tasks: draft.tasks, startDate: start, lastExam, demand, feasible: draft.feasible, unplaced: [] }, draft.form.subjects);
}

/* ---------------- 重排 ---------------- */

let proposal = null;
export const getProposal = () => proposal;
export const clearProposal = () => { proposal = null; };

/**
 * kind = 'overdue'（落後偵測，FR-09）或 'replan'（重新排程剩下的任務，FR-06／設定變更）
 * planIds：要處理的計畫（預設全部進行中）
 */
export async function proposeReplan(kind, { planIds = null, onStatus } = {}) {
  const today = todayStr();
  const s = settings();
  const plans = activePlans().filter((p) => !planIds || planIds.includes(p.id));
  const all = { changes: [], adds: [], deletes: [], unplaced: [] };
  for (const plan of plans) {
    const tasks = tasksOf(plan.id).map((t) => ({ ...t, planId: plan.id }));
    if (kind === 'overdue' && !overdueTasks(tasks, today).length) continue;
    const r = replanPlan({ plan, tasks, today, settings: s, exceptions: state.exceptions, otherMinutes: otherMinutes(plan.id), mode: s.mode, kind });
    const tag = (t) => ({ ...t, planId: plan.id, planName: plan.name });
    all.changes.push(...r.changes.map((c) => ({ ...c, task: tag(c.task), subject: plan.subjects.find((x) => x.id === c.task.subjectId), reason: reasonFor(c, today, s) })));
    all.adds.push(...r.adds.map((a) => ({ ...tag(a), subject: plan.subjects.find((x) => x.id === a.subjectId) })));
    all.deletes.push(...r.deletes.map(tag));
    all.unplaced.push(...r.unplaced.map((u) => ({ ...tag(u), subject: plan.subjects.find((x) => x.id === u.subjectId) })));
  }
  const payload = {
    today, kind,
    overdue: all.changes.filter((c) => c.from < today).map((c) => ({ taskId: c.task.id, minutes: c.task.minutes, subjectId: c.task.subjectId })),
    remainingCount: activePlans().reduce((n, p) => n + tasksOf(p.id).filter((t) => !t.done && t.date >= today).length, 0),
  };
  const res = await ai.reschedule(payload, all.changes, { onStatus });
  const allTasks = activePlans().flatMap((p) => tasksOf(p.id).map((t) => ({ ...t, planId: p.id })));
  proposal = {
    kind, ...all, note: res.note, model: res.model,
    days: affectedDays({ changes: all.changes, adds: all.adds, deletes: all.deletes, allTasks, settings: s, exceptions: state.exceptions }),
    untouched: allTasks.filter((t) => !t.done && t.date >= today).length - all.changes.filter((c) => c.from >= today).length,
    overdueCount: overdueTasks(activePlans().flatMap((p) => tasksOf(p.id)), today).length,
  };
  return proposal;
}

function reasonFor(c, today, s) {
  const cap80 = (d) => Math.floor((s.weeklyHours?.[dow(d)] ?? 2) * 60 * CAP_RATIO);
  const label = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'][new Date(c.to + 'T00:00:00Z').getUTCDay()];
  if (c.from < today) {
    const dayLoad = (state.plans || []).flatMap((p) => tasksOf(p.id)).filter((t) => t.date === c.to).reduce((a, t) => a + t.minutes, 0);
    return dayLoad + c.task.minutes > cap80(c.to) ? `使用${label}的緩衝時間` : `${label}還有空檔`;
  }
  if (c.task.type === 'review') return '考試日改了，總複習跟著移到考前一天';
  return '配合新的安排調整日期';
}
const dow = (d) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(d + 'T00:00:00Z').getUTCDay()];

/* ---------------- 需要重排的提示（FR-06 / FR-02） ---------------- */
export const markNeedsReplan = (planId) => cache.set(`replan:${planId}`, true);
export const needsReplan = (planId) => !!cache.get(`replan:${planId}`);
export const clearNeedsReplan = (planId) => cache.del(`replan:${planId}`);
