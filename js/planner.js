// 規劃流程：建立計畫草稿（FR-04/05）、落後重排與重排剩餘任務（FR-09/06）
// 數字計算與檢查都在 scheduler.js；這裡負責把狀態、程式計算與 AI 串起來
import { todayStr, isDateStr, addDays } from './clock.js';
import { draftPlan, suggestFixes, summarize, checkSchedule, replanPlan, affectedDays, overdueTasks, capOn, hoursOn, minutesByDate, schedule, CAP_RATIO } from './scheduler.js';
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
  // 送給 AI 的只有科目名稱、考試日、任務標題與分鐘數（不含姓名、Email）
  const base4ai = d.tasks.map((t, i) => ({ i, subjectId: t.subjectId, title: t.title, minutes: t.minutes, type: t.type, optional: !!t.optional }));
  const payload = {
    today: input.today, startDate: d.startDate, mode: s.mode,
    subjects: form.subjects.map((x) => ({ id: x.id, name: x.name, examDate: x.examDate })),
    tasks: base4ai.map(({ optional, ...t }) => t),
    dailyCapMinutes: caps,
  };
  const check = (tasks) => checkSchedule({ tasks, subjects: form.subjects, startDate: d.startDate, ctx: { caps }, mode: s.mode, demand: d.demand });
  // 程式檢查：通過就採用；不通過先自動修正（違規的任務由程式重新安排），仍不行就請 AI 重做
  const validate = (json) => {
    if (!Array.isArray(json.assignments)) return { errors: ['缺少 assignments'] };
    const dateOf = new Map(json.assignments.filter((a) => a && Number.isInteger(Number(a.i)) && isDateStr(a.date)).map((a) => [Number(a.i), a.date]));
    const tasks = base4ai.map(({ i, ...t }) => ({ ...t, date: dateOf.get(i) || null }));
    const note = String(json.note || '').slice(0, 200);
    if (tasks.every((t) => t.date) && !check(tasks).length) return { errors: [], value: { tasks, note } };
    const fixed = schedule({ subjects: form.subjects, keep: tasks.filter((t) => t.date), queue: tasks.filter((t) => !t.date), startDate: d.startDate, ctx: { caps }, mode: s.mode });
    const errs = fixed.unplaced.length ? ['有任務排不進去'] : check(fixed.placed).map((e) => e.msg);
    if (errs.length) return { errors: errs };
    const moved = fixed.placed.filter((t) => t.date !== tasks.find((x) => x.title === t.title && x.subjectId === t.subjectId)?.date).length;
    return { errors: [], value: { tasks: fixed.placed, note: `${note}${moved ? `（有 ${moved} 項日期不符合規則，已由程式自動修正）` : ''}` } };
  };
  const res = await ai.generatePlan(payload, d.tasks, { onStatus: opts.onStatus, validate });
  draft.tasks = res.tasks.map((t) => withTempId({ ...t, source: 'ai' })).sort((a, b) => a.date.localeCompare(b.date));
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
  // 送給 AI：要移動的任務、程式方案、每日剩餘可用分鐘（100% 可讀時數，已扣掉其他任務）
  const allNow = activePlans().flatMap((p) => tasksOf(p.id).map((t) => ({ ...t, planId: p.id })));
  const movingIds = new Set(all.changes.map((c) => c.task.id));
  const examOf = (c) => c.subject?.examDate;
  const baseLoad = minutesByDate([...allNow.filter((t) => !movingIds.has(t.id) && !all.deletes.some((x) => x.id === t.id)), ...all.adds]);
  const lastExam = all.changes.reduce((m, c) => (examOf(c) > m ? examOf(c) : m), today);
  const caps = {};
  for (let d = today; d < lastExam; d = addDays(d, 1)) caps[d] = Math.max(0, Math.floor(hoursOn(d, s, state.exceptions) * 60) - (baseLoad[d] || 0));
  let res = { note: '目前不需要調整。', model: '' };
  if (all.changes.length) {
    const payload = {
      today, kind,
      tasks: all.changes.map((c) => ({ taskId: c.task.id, subject: c.subject?.name, examDate: examOf(c), title: c.task.title, minutes: c.task.minutes, type: c.task.type, from: c.from })),
      proposal: all.changes.map((c) => ({ taskId: c.task.id, newDate: c.to })),
      dailyCapMinutes: caps,
    };
    const byId = new Map(all.changes.map((c) => [c.task.id, c]));
    const validate = (json) => {
      const list = Array.isArray(json.changes) ? json.changes : [];
      const note = String(json.note || '').slice(0, 200);
      const used = {};
      const ok = list.length === byId.size && list.every((x) => {
        const c = byId.get(x?.taskId);
        if (!c || !isDateStr(x.newDate) || x.newDate < today || x.newDate >= examOf(c)) return false;
        if (c.task.type === 'review' && x.newDate !== addDays(examOf(c), -1)) return false;
        used[x.newDate] = (used[x.newDate] || 0) + c.task.minutes;
        return true;
      }) && Object.entries(used).every(([d, m]) => m <= (caps[d] ?? 0));
      if (ok) return { errors: [], value: { changes: list.map((x) => ({ taskId: x.taskId, newDate: x.newDate, reason: String(x.reason || '').slice(0, 40) })), note } };
      // 自動修正：AI 方案不符合規則時改用程式方案（程式方案已通過規則檢查）
      return { errors: [], value: { changes: all.changes.map((c) => ({ taskId: c.task.id, newDate: c.to, reason: c.reason })), note: `${note || '已依規則重排。'}（AI 建議有不符合規則的地方，已改用程式方案）` } };
    };
    res = await ai.reschedule(payload, all.changes, { onStatus, validate });
    const aiMap = new Map(res.changes.map((x) => [x.taskId, x]));
    all.changes = all.changes.map((c) => {
      const x = aiMap.get(c.task.id);
      return x ? { ...c, to: x.newDate, reason: x.reason || c.reason } : c;
    }).filter((c) => c.to !== c.from);
  }
  // 說明文字要和實際變動一致：新增／移除的任務由程式補充說明，不依賴 AI
  const extra = [all.adds.length ? `加入 ${all.adds.length} 項新任務（新的科目、章節或總複習）` : '', all.deletes.length ? `移除 ${all.deletes.length} 項任務` : ''].filter(Boolean).join('、');
  if (!all.changes.length) res.note = extra ? `已${extra}；其他任務不用移動。` : '目前不需要調整。';
  else if (extra) res.note = `已${extra}。${res.note}`;
  const allTasks = allNow;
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
