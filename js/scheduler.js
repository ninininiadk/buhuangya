// 排程與統計核心（純函式，不碰 DOM、不碰資料庫）
// 對應規格：FR-04 計算規則、第 8 章程式檢查規則、FR-05 建議、FR-08 來得及、FR-09 重排、FR-10 不慌鴨、週報統計

import { addDays, dateRange, diffDays, dowKey, weekStart } from './clock.js';

export const FEEL_WEIGHT = { easy: 0.7, normal: 1.0, hard: 1.5 };
export const FEEL_LABEL = { easy: '輕鬆', normal: '普通', hard: '吃力' };
export const CAP_RATIO = 0.8;          // 只排 80%，保留 20% 緩衝
export const MAX_TASK_MINUTES = 120;   // 超過就拆成多個任務
export const MAX_SUBJECTS_PER_DAY = 3; // 交錯模式每天最多 3 科
export const DEFAULT_HOURS = 2;        // 未設定時數 → 每天 2 小時
export const SUBJECT_COLORS = ['#3B6FD8', '#E07B39', '#2E9D6A', '#7B5CC9', '#D2558A', '#2B9BB0'];
export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_LABEL = { mon: '週一', tue: '週二', wed: '週三', thu: '週四', fri: '週五', sat: '週六', sun: '週日' };
export const REVIEW_TITLE = '總複習';

export const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
const sum = (arr, f = (x) => x) => arr.reduce((s, x) => s + f(x), 0);

export function defaultWeeklyHours() {
  return Object.fromEntries(DAY_KEYS.map((k) => [k, DEFAULT_HOURS]));
}

/* ---------------- 時數 ---------------- */

export function hoursOn(date, settings, exceptions = {}) {
  if (exceptions && exceptions[date] != null) return Number(exceptions[date]);
  const h = settings?.weeklyHours?.[dowKey(date)];
  return h == null ? DEFAULT_HOURS : Number(h);
}

/** 每日上限分鐘 = 可讀時數 × 60 × ratio − 其他進行中計畫當天已排分鐘 */
export function capOn(date, ctx, ratio = CAP_RATIO) {
  if (ctx.caps) return Math.max(0, ctx.caps[date] ?? 0); // 直接給定每日上限分鐘表（AI 輸入格式）
  const raw = Math.floor(hoursOn(date, ctx.settings, ctx.exceptions) * 60 * ratio);
  return Math.max(0, raw - (ctx.otherMinutes?.[date] || 0));
}

export function minutesByDate(tasks) {
  const m = {};
  for (const t of tasks) if (t.date) m[t.date] = (m[t.date] || 0) + t.minutes;
  return m;
}

/* ---------------- 需求 ---------------- */

function partLabel(p, parts) {
  if (parts === 2) return ['上', '下'][p];
  if (parts === 3) return ['上', '中', '下'][p];
  return `${p + 1}/${parts}`;
}

/**
 * 依科目產生未排日期的任務：一章一任務，超過 splitMax（≤120）就拆。
 * optional：章節 index 的 Set，標為選讀（不計入需求與完成率）。
 * 最後加一筆總複習（需求分鐘的 15%，至少 60 分鐘），排在考前一天。
 */
export function subjectTasks(subject, { optional = new Set(), splitMax = MAX_TASK_MINUTES } = {}) {
  const w = FEEL_WEIGHT[subject.feel] ?? 1;
  const per = round5(subject.minutesPerChapter * w);
  const max = Math.max(15, Math.min(MAX_TASK_MINUTES, Math.floor(splitMax / 5) * 5));
  const out = [];
  subject.chapters.forEach((ch, i) => {
    const parts = Math.ceil(per / max);
    const base = Math.max(5, Math.floor(per / parts / 5) * 5);
    for (let p = 0; p < parts; p++) {
      out.push({
        subjectId: subject.id,
        title: parts === 1 ? ch : `${ch}（${partLabel(p, parts)}）`,
        type: 'study',
        minutes: p < parts - 1 ? base : per - base * (parts - 1),
        optional: optional.has(i),
        chapterIndex: i,
      });
    }
  });
  const studyReq = sum(out.filter((t) => !t.optional), (t) => t.minutes);
  out.push(reviewTaskFor(subject, studyReq));
  return out;
}

export function reviewTaskFor(subject, studyRequiredMinutes) {
  return {
    subjectId: subject.id,
    title: REVIEW_TITLE,
    type: 'review',
    minutes: Math.max(60, round5(studyRequiredMinutes * 0.15)),
    optional: false,
  };
}

export function requiredMinutes(tasks) {
  return sum(tasks.filter((t) => !t.optional), (t) => t.minutes);
}

/* ---------------- 排程引擎 ---------------- */

/**
 * 把任務排到日期上。
 * - fixed：不可移動、但會佔用時間的任務（已完成任務、正確位置的總複習）
 * - keep：已有日期、合法就留在原地的任務（盡量少動）；不合法就重排
 * - queue：需要排日期的任務
 * 規則：日期在 startDate～考前一天；每天 ≤ 上限；交錯每天 ≤ 3 科、專心每天 1 科；
 *       總複習固定在考前一天；越接近考試的科目越優先（急迫度 = 剩餘分鐘 ÷ 剩餘可用分鐘）。
 */
export function schedule({ subjects, queue = [], keep = [], fixed = [], startDate, ctx, mode = 'interleave', ratio = CAP_RATIO }) {
  const subj = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const load = {};
  const sset = {};
  const placed = [];
  const unplaced = [];
  const dropped = [];
  const capCache = {};
  const cap = (d) => (capCache[d] ??= capOn(d, ctx, ratio));
  const lastDay = (sid) => addDays(subj[sid].examDate, -1);
  const put = (t, d) => {
    load[d] = (load[d] || 0) + t.minutes;
    (sset[d] ||= new Set()).add(t.subjectId);
  };
  const okSubject = (d, sid) => {
    const s = sset[d];
    if (!s || s.size === 0 || s.has(sid)) return true;
    return mode === 'focus' ? false : s.size < MAX_SUBJECTS_PER_DAY;
  };
  const fits = (t, d) => !!subj[t.subjectId] && d >= startDate && d <= lastDay(t.subjectId)
    && (load[d] || 0) + t.minutes <= cap(d) && okSubject(d, t.subjectId);

  for (const t of fixed) if (t.date) put(t, t.date);

  const order = new Map(queue.map((t, i) => [t, i]));
  const pending = [...queue];
  const keepSorted = [...keep].filter((t) => subj[t.subjectId]).sort((a, b) => (a.date || '').localeCompare(b.date || '')
    || subj[a.subjectId].examDate.localeCompare(subj[b.subjectId].examDate));
  for (const t of keepSorted) {
    if (t.date && fits(t, t.date)) { put(t, t.date); placed.push({ ...t }); } else pending.push(t);
  }

  // 1) 總複習固定在考前一天
  for (const t of pending.filter((x) => x.type === 'review')) {
    if (!subj[t.subjectId]) { unplaced.push(t); continue; }
    const d = lastDay(t.subjectId);
    if (fits(t, d)) { put(t, d); placed.push({ ...t, date: d }); } else unplaced.push(t);
  }

  const study = pending.filter((x) => x.type !== 'review' && subj[x.subjectId]);
  const lastExam = subjects.reduce((m, s) => (s.examDate > m ? s.examDate : m), startDate);
  const days = dateRange(startDate, addDays(lastExam, -1));

  // 平均分散：先把每天排到「同樣比例」的份量（目標 = 剩餘可用 × 需求比例），排不下的再補進剩餘時間
  const runPass = (tasks, target = null) => {
    const queues = {};
    for (const t of tasks) (queues[t.subjectId] ||= []).push(t);
    const freeFrom = (d, sid) => sum(dateRange(d, lastDay(sid)), (x) => Math.max(0, cap(x) - (load[x] || 0)));
    const remaining = (sid) => sum(queues[sid], (t) => t.minutes);
    const room = (d) => !target || (load[d] || 0) < target(d);
    for (const d of days) {
      const active = Object.keys(queues).filter((sid) => queues[sid].length && d <= lastDay(sid));
      if (!active.length) continue;
      if (mode === 'focus') {
        const existing = sset[d] && sset[d].size ? [...sset[d]][0] : null;
        const sid = existing ?? active.sort((a, b) => subj[a].examDate.localeCompare(subj[b].examDate))[0];
        while (queues[sid]?.length && room(d) && fits(queues[sid][0], d)) {
          const t = queues[sid].shift(); put(t, d); placed.push({ ...t, date: d, __src: t });
        }
      } else {
        while (room(d)) {
          const cands = active.filter((sid) => queues[sid].length && fits(queues[sid][0], d));
          if (!cands.length) break;
          let best = null; let bestU = -1;
          for (const sid of cands) {
            const free = freeFrom(d, sid);
            const u = free <= 0 ? Infinity : remaining(sid) / free;
            if (u > bestU || (u === bestU && subj[sid].examDate < subj[best].examDate)) { best = sid; bestU = u; }
          }
          const t = queues[best].shift(); put(t, d); placed.push({ ...t, date: d, __src: t });
        }
      }
    }
    return Object.values(queues).flat();
  };

  const required = study.filter((t) => !t.optional);
  const base = { ...load };
  const totalFree = sum(days, (d) => Math.max(0, cap(d) - (base[d] || 0)));
  const ratioNeed = totalFree > 0 ? Math.min(1, sum(required, (t) => t.minutes) / totalFree) : 1;
  const target = (d) => (base[d] || 0) + Math.max(0, cap(d) - (base[d] || 0)) * ratioNeed;
  const leftover = ratioNeed < 1 ? runPass(required, target) : required;
  unplaced.push(...runPass(leftover));
  dropped.push(...runPass(study.filter((t) => t.optional)));

  // 同一科、同樣分鐘的任務依章節順序排（避免第 4 章排在第 3 章之前）
  const groups = {};
  placed.forEach((p, idx) => {
    if (p.type === 'review') return;
    const src = queue.find((q) => q === p.__src);
    if (!src) return;
    (groups[`${p.subjectId}|${p.minutes}`] ||= []).push(idx);
  });
  for (const idxs of Object.values(groups)) {
    const dates = idxs.map((i) => placed[i].date).sort();
    const tasksSorted = idxs.map((i) => placed[i]).sort((a, b) => order.get(a.__src) - order.get(b.__src));
    tasksSorted.forEach((t, k) => { t.date = dates[k]; });
  }
  for (const p of placed) delete p.__src;

  placed.sort((a, b) => a.date.localeCompare(b.date) || subj[a.subjectId].examDate.localeCompare(subj[b.subjectId].examDate));
  return { placed, unplaced, dropped, load };
}

/* ---------------- 程式檢查規則（第 8 章） ---------------- */

export function checkSchedule({ tasks, subjects, startDate, ctx, mode = 'interleave', ratio = CAP_RATIO, fixed = [], demand = null }) {
  const errs = [];
  const subj = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const movable = tasks.filter((t) => !t.done);
  // 1. 日期範圍
  for (const t of movable) {
    const s = subj[t.subjectId];
    if (!s) continue;
    if (t.date < startDate || t.date > addDays(s.examDate, -1)) errs.push({ rule: 1, msg: `「${t.title}」的日期 ${t.date} 不在 ${startDate}～考前一天之間` });
  }
  // 2. 每日上限
  const all = [...tasks, ...fixed];
  const byDay = minutesByDate(all.filter((t) => t.date >= startDate));
  for (const [d, m] of Object.entries(byDay)) {
    if (m > capOn(d, ctx, ratio)) errs.push({ rule: 2, msg: `${d} 共 ${m} 分鐘，超過上限 ${capOn(d, ctx, ratio)} 分鐘` });
  }
  // 3. 每天科目數
  const subjByDay = {};
  for (const t of all) if (t.date >= startDate) (subjByDay[t.date] ||= new Set()).add(t.subjectId);
  const limit = mode === 'focus' ? 1 : MAX_SUBJECTS_PER_DAY;
  for (const [d, s] of Object.entries(subjByDay)) if (s.size > limit) errs.push({ rule: 3, msg: `${d} 排了 ${s.size} 科，超過 ${limit} 科` });
  // 4. 考前一天有總複習
  for (const s of subjects) {
    const r = all.find((t) => t.subjectId === s.id && t.type === 'review');
    if (!r) errs.push({ rule: 4, msg: `「${s.name}」缺少總複習` });
    else if (r.date !== addDays(s.examDate, -1)) errs.push({ rule: 4, msg: `「${s.name}」的總複習不在考前一天` });
  }
  // 5. 各科分鐘與需求相差 ≤ 5%
  if (demand) {
    for (const s of subjects) {
      const got = requiredMinutes(all.filter((t) => t.subjectId === s.id));
      const need = demand[s.id] || 0;
      if (need && Math.abs(got - need) / need > 0.05) errs.push({ rule: 5, msg: `「${s.name}」排了 ${got} 分鐘，需求 ${need} 分鐘，差距超過 5%` });
    }
  }
  return errs;
}

/* ---------------- FR-04 產生計畫（程式先算） ---------------- */

export function buildRequirement({ subjects, optionalMap = {}, startDate, ctx }) {
  const tasks = [];
  const demand = {};
  for (const s of subjects) {
    const win = dateRange(startDate, addDays(s.examDate, -1));
    const maxCap = win.reduce((m, d) => Math.max(m, capOn(d, ctx)), 0);
    const ts = subjectTasks(s, { optional: new Set(optionalMap[s.id] || []), splitMax: maxCap || MAX_TASK_MINUTES });
    demand[s.id] = requiredMinutes(ts);
    tasks.push(...ts);
  }
  const lastExam = subjects.reduce((m, s) => (s.examDate > m ? s.examDate : m), startDate);
  const available = sum(dateRange(startDate, addDays(lastExam, -1)), (d) => capOn(d, ctx));
  return { tasks, demand, totalDemand: sum(Object.values(demand)), available, lastExam };
}

/** 回傳完整草稿：排得下與否、任務、摘要 */
export function draftPlan({ subjects, optionalMap = {}, today, settings, exceptions = {}, otherMinutes = {}, mode = 'interleave' }) {
  const startDate = addDays(today, 1);
  const ctx = { settings, exceptions, otherMinutes };
  const req = buildRequirement({ subjects, optionalMap, startDate, ctx });
  const res = schedule({ subjects, queue: req.tasks, startDate, ctx, mode });
  const feasible = res.unplaced.length === 0;
  return {
    startDate, ctx, mode,
    demand: req.demand, totalDemand: req.totalDemand, available: req.available, lastExam: req.lastExam,
    tasks: res.placed, unplaced: res.unplaced, dropped: res.dropped, feasible,
  };
}

export function summarize(draft, subjects) {
  const days = Math.max(1, diffDays(draft.lastExam, draft.startDate));
  const total = sum(draft.tasks, (t) => t.minutes);
  return {
    subjectCount: subjects.length,
    taskCount: draft.tasks.length,
    avgHours: Math.round((total / 60 / days) * 10) / 10,
    days,
    from: draft.startDate,
    to: addDays(draft.lastExam, -1),
    feasible: draft.feasible,
    shortfall: sum(draft.unplaced, (t) => t.minutes),
    perSubject: subjects.map((s) => ({
      id: s.id, name: s.name, color: s.color, feel: s.feel,
      minutes: sum(draft.tasks.filter((t) => t.subjectId === s.id), (t) => t.minutes),
      demand: draft.demand[s.id] || 0,
    })),
  };
}

/* ---------------- FR-05 排不下的建議（程式產生，不呼叫 AI） ---------------- */

export function suggestFixes(input) {
  const out = [];
  const base = draftPlan(input);
  if (base.feasible) return out;
  const failing = [...new Set(base.unplaced.map((t) => t.subjectId))];

  // A. 每天多讀 30 分鐘起跳
  for (let extra = 30; extra <= 240; extra += 30) {
    const wh = Object.fromEntries(DAY_KEYS.map((k) => [k, Math.min(12, Number(input.settings.weeklyHours?.[k] ?? DEFAULT_HOURS) + extra / 60)]));
    const r = draftPlan({ ...input, settings: { ...input.settings, weeklyHours: wh } });
    if (r.feasible) {
      out.push({ type: 'moreTime', id: `more-${extra}`, label: `每天多讀 ${extra} 分鐘`, detail: `週一～週日的可讀時數各加 ${extra / 60} 小時（採用計畫時一併更新設定）`, weeklyHours: wh, feasible: true });
      break;
    }
  }

  // B. 把排不下科目的最後幾章列為選讀
  const subjById = Object.fromEntries(input.subjects.map((s) => [s.id, s]));
  const maxK = Math.max(...failing.map((id) => subjById[id].chapters.length - 1));
  for (let k = 1; k <= maxK; k++) {
    const optionalMap = { ...(input.optionalMap || {}) };
    for (const id of failing) {
      const n = subjById[id].chapters.length;
      const kk = Math.min(k, n - 1);
      optionalMap[id] = [...new Set([...(optionalMap[id] || []), ...Array.from({ length: kk }, (_, i) => n - 1 - i)])];
    }
    const r = draftPlan({ ...input, optionalMap });
    if (r.feasible) {
      const names = failing.map((id) => `「${subjById[id].name}」`).join('、');
      out.push({ type: 'optional', id: `opt-${k}`, label: `把${names}最後 ${k} 章列為選讀`, detail: '選讀章節有空才排，不計入完成率', optionalMap, feasible: true });
      break;
    }
  }

  // C. 降低某科權重
  const lower = { hard: 'normal', normal: 'easy' };
  const cands = input.subjects.filter((s) => lower[s.feel]).sort((a, b) => (base.demand[b.id] || 0) - (base.demand[a.id] || 0));
  let bestTry = null;
  for (const s of cands) {
    const subjects = input.subjects.map((x) => (x.id === s.id ? { ...x, feel: lower[x.feel] } : x));
    const r = draftPlan({ ...input, subjects });
    const item = { type: 'lowerWeight', id: `low-${s.id}`, label: `把「${s.name}」的評估改為${FEEL_LABEL[lower[s.feel]]}`, detail: `每章時間 × ${FEEL_WEIGHT[lower[s.feel]]}（原本 × ${FEEL_WEIGHT[s.feel]}）`, subjectId: s.id, feel: lower[s.feel], feasible: r.feasible, shortfall: sum(r.unplaced, (t) => t.minutes) };
    if (r.feasible) { bestTry = item; break; }
    if (!bestTry || item.shortfall < bestTry.shortfall) bestTry = item;
  }
  if (bestTry) out.push(bestTry);
  return out;
}

/* ---------------- FR-09 / FR-06 重排 ---------------- */

/**
 * 重新安排一份計畫的未完成任務。
 * kind = 'overdue'：先只把過期未完成任務塞進今天起的 20% 緩衝（不動其他任務），塞不下再整體重排。
 * kind = 'replan'：新增科目／改考試日／改章節／改設定後，未完成任務重排；缺少的章節任務與總複習會補上。
 * 已完成任務與（位置正確的）總複習不會被移動。
 * 回傳 { changes:[{task, from, to}], adds:[task], deletes:[task], unplaced:[task] }
 */
export function replanPlan({ plan, tasks, today, settings, exceptions = {}, otherMinutes = {}, mode = 'interleave', kind = 'replan' }) {
  const subjects = plan.subjects.filter((s) => s.examDate > today); // 考試已到的科目不再排
  const subjIds = new Set(subjects.map((s) => s.id));
  const ctx = { settings, exceptions, otherMinutes };
  const deletes = [];
  const adds = [];

  // 已刪除章節的未完成任務 → 刪除；科目已刪除 → 刪除
  const live = [];
  for (const t of tasks) {
    const s = plan.subjects.find((x) => x.id === t.subjectId);
    if (!s) { if (!t.done) deletes.push(t); continue; }
    if (!t.done && t.type === 'study' && kind === 'replan' && !s.chapters.some((ch) => t.title === ch || t.title.startsWith(ch + '（'))) {
      if (t.source !== 'manual') { deletes.push(t); continue; }
    }
    live.push(t);
  }

  // 補上缺少的章節任務與總複習（replan）
  if (kind === 'replan') {
    for (const s of subjects) {
      const mine = live.filter((t) => t.subjectId === s.id);
      const gen = subjectTasks(s);
      const missingCh = s.chapters.map((ch, i) => i).filter((i) => !mine.some((t) => t.type === 'study' && (t.title === s.chapters[i] || t.title.startsWith(s.chapters[i] + '（'))));
      for (const t of gen) if (t.type === 'study' && missingCh.includes(t.chapterIndex)) adds.push({ ...t, source: 'ai' });
      if (!mine.some((t) => t.type === 'review')) {
        const studyReq = requiredMinutes([...mine.filter((t) => t.type === 'study'), ...adds.filter((t) => t.subjectId === s.id)]);
        adds.push({ ...reviewTaskFor(s, studyReq), source: 'ai' });
      }
    }
  }

  const fixed = [];
  const keep = [];
  const queue = [...adds];
  for (const t of live) {
    if (!subjIds.has(t.subjectId)) continue; // 考試已到：不動
    const s = subjects.find((x) => x.id === t.subjectId);
    if (t.done) { if (t.date >= today) fixed.push(t); continue; }
    if (t.type === 'review') {
      if (t.date === addDays(s.examDate, -1)) fixed.push(t); else queue.push(t);
      continue;
    }
    if (t.date < today) queue.push(t); else keep.push(t);
  }

  const run = (ratio, keepList, extraQueue) => schedule({ subjects, queue: [...queue, ...extraQueue], keep: keepList, fixed, startDate: today, ctx, mode, ratio });
  let res;
  if (kind === 'overdue') {
    res = run(1.0, keep, []);
    if (res.unplaced.length) res = run(1.0, [], keep);
  } else {
    res = run(CAP_RATIO, keep, []);
  }

  const changes = [];
  const newAdds = [];
  for (const p of res.placed) {
    const orig = live.find((t) => t.id && t.id === p.id);
    if (orig) { if (orig.date !== p.date) changes.push({ task: orig, from: orig.date, to: p.date }); } else newAdds.push(p);
  }
  // 選讀任務排不進去時留在原日期（不移動）；考試已到的科目之過期任務無法重排
  const stuck = live.filter((t) => !t.done && t.date < today && !subjIds.has(t.subjectId));
  return { changes, adds: newAdds, deletes, unplaced: [...res.unplaced, ...stuck] };
}

/** 重排對照用：受影響日子的前後分鐘數與上限（上限依 100% 可讀時數） */
export function affectedDays({ changes, adds = [], deletes = [], allTasks, settings, exceptions = {} }) {
  const days = new Set();
  for (const c of changes) { days.add(c.from); days.add(c.to); }
  for (const a of adds) days.add(a.date);
  for (const d of deletes) if (d.date) days.add(d.date);
  const before = minutesByDate(allTasks);
  const moved = new Map(changes.map((c) => [c.task.id, c.to]));
  const delIds = new Set(deletes.map((d) => d.id));
  const afterTasks = allTasks.filter((t) => !delIds.has(t.id)).map((t) => (moved.has(t.id) ? { ...t, date: moved.get(t.id) } : t)).concat(adds);
  const after = minutesByDate(afterTasks);
  return [...days].filter(Boolean).sort().map((d) => ({
    date: d,
    before: before[d] || 0,
    after: after[d] || 0,
    cap: Math.floor(hoursOn(d, settings, exceptions) * 60),
    cap80: Math.floor(hoursOn(d, settings, exceptions) * 60 * CAP_RATIO),
  }));
}

/* ---------------- FR-08 進度、倒數、來得及 ---------------- */

export function completion(tasks) {
  const req = tasks.filter((t) => !t.optional);
  const total = sum(req, (t) => t.minutes);
  const done = sum(req.filter((t) => t.done), (t) => t.minutes);
  return total ? done / total : 0;
}

export function paceLevel(ratio) {
  if (ratio <= 0.8) return 'ok';
  if (ratio <= 1.0) return 'tight';
  return 'late';
}
export const PACE_LABEL = { ok: '來得及', tight: '有點趕', late: '來不及', none: '尚未排程' };

/**
 * 每科的來得及判斷：
 * 比值 = 剩餘未完成分鐘 ÷ 今天起到考前一天的每日上限總和。
 * 多科共用同一段時間，所以「剩餘分鐘」包含所有考試日不晚於該科的科目（含其他進行中計畫）。
 */
export function paceBySubject({ subjects, tasks, today, settings, exceptions = {} }) {
  const upcoming = subjects.filter((s) => s.examDate >= today);
  const ctx = { settings, exceptions, otherMinutes: {} };
  const result = {};
  for (const s of upcoming) {
    const ids = new Set(upcoming.filter((x) => x.examDate <= s.examDate).map((x) => x.key || x.id));
    const remaining = sum(tasks.filter((t) => !t.done && !t.optional && ids.has(t.subjectKey || t.subjectId)), (t) => t.minutes);
    const capacity = sum(dateRange(today, addDays(s.examDate, -1)), (d) => capOn(d, ctx));
    const ratio = remaining === 0 ? 0 : capacity === 0 ? Infinity : remaining / capacity;
    const own = tasks.filter((t) => (t.subjectKey || t.subjectId) === (s.key || s.id));
    result[s.key || s.id] = { ratio, level: own.length ? paceLevel(ratio) : 'none', remaining, capacity, daysLeft: diffDays(s.examDate, today) };
  }
  return result;
}

/* ---------------- FR-09 / FR-10 狀態 ---------------- */

export const overdueTasks = (tasks, today) => tasks.filter((t) => !t.done && t.date < today);

export function duckState(tasks, today) {
  if (overdueTasks(tasks, today).length) return 'behind';
  if (tasks.some((t) => t.done && t.date > today)) return 'ahead';
  return 'normal';
}
export const DUCK_TEXT = { behind: '有點慌…要幫你重排嗎？', ahead: '穩穩的鴨！', normal: '不慌呀～' };

/** 連續天數：當天有任務且全部完成才 +1；沒任務不中斷；有任務沒做完歸零（今天還沒結束，不歸零） */
export function computeStreak(tasks, today) {
  const byDate = {};
  for (const t of tasks) (byDate[t.date] ||= []).push(t);
  const dates = Object.keys(byDate).sort();
  if (!dates.length) return 0;
  const earliest = dates[0];
  let streak = 0;
  for (let i = 0; ; i++) {
    const d = addDays(today, -i);
    if (d < earliest) break;
    const list = byDate[d];
    if (!list) continue;
    if (list.every((t) => t.done)) streak++;
    else if (i === 0) continue;
    else break;
  }
  return streak;
}

/** 計畫內所有考試日都已過去 → 應結束 */
export const planShouldEnd = (plan, today) => plan.subjects.length > 0 && plan.subjects.every((s) => s.examDate < today);

/* ---------------- FR-12 週報統計（程式算，AI 只寫文字） ---------------- */

export function weekStats({ tasks, plans, ws }) {
  const days = dateRange(ws, addDays(ws, 6));
  const inWeek = tasks.filter((t) => t.date >= ws && t.date <= days[6]);
  const daily = days.map((d) => {
    const list = inWeek.filter((t) => t.date === d);
    return { date: d, planned: list.length, done: list.filter((t) => t.done).length, minutes: sum(list.filter((t) => t.done), (t) => t.minutes) };
  });
  const planned = inWeek.length;
  const done = inWeek.filter((t) => t.done).length;
  const subjects = [];
  for (const p of plans) {
    for (const s of p.subjects) {
      const mine = tasks.filter((t) => t.planId === p.id && t.subjectId === s.id);
      if (!mine.length) continue;
      subjects.push({ name: s.name, color: s.color, planName: p.name, completion: Math.round(completion(mine) * 100) });
    }
  }
  return {
    weekStart: ws,
    planned, done,
    rate: planned ? Math.round((done / planned) * 100) : 0,
    minutes: sum(inWeek.filter((t) => t.done), (t) => t.minutes),
    rescheduled: inWeek.filter((t) => (t.rescheduledCount || 0) > 0).length,
    daily,
    subjects,
  };
}

export const lastWeekStart = (today) => addDays(weekStart(today), -7);
