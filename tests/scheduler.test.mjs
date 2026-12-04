// 規則測試（10.3）：3 組固定資料驗證排程 5 條規則與「來得及」判斷
// 執行：node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  draftPlan, checkSchedule, suggestFixes, summarize, paceBySubject, duckState, computeStreak,
  replanPlan, subjectTasks, capOn, planShouldEnd, weekStats, completion, defaultWeeklyHours,
} from '../js/scheduler.js';
import { addDays } from '../js/clock.js';

const TODAY = '2026-12-04'; // 週五
const ch = (n, p = '第') => Array.from({ length: n }, (_, i) => `${p} ${i + 1} 章`);
const settings = (h = 3) => ({ weeklyHours: { mon: h, tue: h, wed: h, thu: h, fri: h, sat: h, sun: h } });

const SUBJECTS = [
  { id: 's1', name: '統計學', examDate: '2026-12-14', chapters: ch(5), feel: 'hard', minutesPerChapter: 60, color: '#3B6FD8' },
  { id: 's2', name: '組織行為', examDate: '2026-12-17', chapters: ch(6), feel: 'normal', minutesPerChapter: 60, color: '#E07B39' },
  { id: 's3', name: '英文', examDate: '2026-12-21', chapters: ch(8), feel: 'easy', minutesPerChapter: 60, color: '#2E9D6A' },
];

function assertRules(d, subjects, mode = 'interleave', optionalMap = {}) {
  const errs = checkSchedule({ tasks: d.tasks, subjects, startDate: d.startDate, ctx: d.ctx, mode, demand: d.demand });
  assert.deepEqual(errs, [], errs.map((e) => e.msg).join('\n'));
  // 章節全部排到
  for (const s of subjects) {
    for (const [i, c] of s.chapters.entries()) if (!(optionalMap[s.id] || []).includes(i)) assert.ok(d.tasks.some((t) => t.subjectId === s.id && t.title.startsWith(c)), `${s.name} ${c} 沒排到`);
  }
}

test('資料組 1：時間充足 → 排得下且通過 5 條規則（交錯）', () => {
  const d = draftPlan({ subjects: SUBJECTS, today: TODAY, settings: settings(3) });
  assert.equal(d.feasible, true);
  assertRules(d, SUBJECTS);
  assert.ok(d.tasks.every((t) => t.date >= addDays(TODAY, 1)), '從明天開始排');
  const sum = summarize(d, SUBJECTS);
  assert.equal(sum.subjectCount, 3);
  assert.equal(sum.taskCount, d.tasks.length);
});

test('資料組 1：專心模式每天只排一科', () => {
  const d = draftPlan({ subjects: SUBJECTS, today: TODAY, settings: settings(4), mode: 'focus' });
  assert.equal(d.feasible, true);
  assertRules(d, SUBJECTS, 'focus');
});

test('資料組 2：時間剛好 → 每天不超過 80% 上限', () => {
  // 單科 6 章 × 45 = 270 + 複習 60 = 330；5 天 × 96 分 = 480（使用率約 69%）
  const s = [{ id: 'a', name: '會計', examDate: addDays(TODAY, 6), chapters: ch(6), feel: 'normal', minutesPerChapter: 45, color: '#3B6FD8' }];
  const d = draftPlan({ subjects: s, today: TODAY, settings: settings(2) });
  assert.equal(d.feasible, true);
  assert.ok(d.totalDemand / d.available > 0.65);
  assertRules(d, s);
  for (const t of d.tasks) assert.ok(t.minutes <= 96);
});

test('資料組 3：時間不足 → 不硬塞，產生建議且建議可解決', () => {
  const s = [{ id: 'a', name: '微積分', examDate: addDays(TODAY, 4), chapters: ch(10), feel: 'hard', minutesPerChapter: 60, color: '#3B6FD8' }];
  const input = { subjects: s, today: TODAY, settings: settings(2), exceptions: {}, otherMinutes: {}, mode: 'interleave' };
  const d = draftPlan(input);
  assert.equal(d.feasible, false);
  assert.ok(d.unplaced.length > 0);
  const fixes = suggestFixes(input);
  assert.ok(fixes.length >= 2, '至少兩個建議');
  const opt = fixes.find((f) => f.type === 'optional');
  assert.ok(opt && opt.feasible);
  const d2 = draftPlan({ ...input, optionalMap: opt.optionalMap });
  assert.equal(d2.feasible, true);
  assertRules(d2, s, 'interleave', opt.optionalMap);
  const more = fixes.find((f) => f.type === 'moreTime');
  if (more) assert.equal(draftPlan({ ...input, settings: { weeklyHours: more.weeklyHours } }).feasible, true);
});

test('超過 120 分鐘的章節會拆成多個任務', () => {
  const s = { id: 'a', name: 'X', examDate: '2026-12-30', chapters: ['第 1 章'], feel: 'hard', minutesPerChapter: 180, color: '' };
  const ts = subjectTasks(s);
  const study = ts.filter((t) => t.type === 'study');
  assert.equal(study.length, 3);
  assert.equal(study.reduce((a, t) => a + t.minutes, 0), 270);
  assert.ok(study.every((t) => t.minutes <= 120));
  assert.equal(study[0].title, '第 1 章（上）');
  const review = ts.find((t) => t.type === 'review');
  assert.equal(review.minutes, 60);
});

test('每日上限扣掉其他進行中計畫的分鐘', () => {
  const ctx = { settings: settings(2), exceptions: {}, otherMinutes: { '2026-12-05': 40 } };
  assert.equal(capOn('2026-12-05', ctx), 56);
  assert.equal(capOn('2026-12-06', ctx), 96);
  ctx.exceptions = { '2026-12-06': 0 };
  assert.equal(capOn('2026-12-06', ctx), 0);
});

test('特定日期例外（0 小時）→ 該日不排任務', () => {
  const ex = { '2026-12-07': 0, '2026-12-08': 0 };
  const d = draftPlan({ subjects: SUBJECTS, today: TODAY, settings: settings(3), exceptions: ex });
  assert.ok(!d.tasks.some((t) => ex[t.date] === 0));
});

test('來得及判斷：≤0.8 綠、≤1.0 橘、>1.0 紅', () => {
  const subj = [{ key: 'p:a', id: 'a', name: 'A', examDate: addDays(TODAY, 5) }];
  // 今天起到考前一天 5 天 × 96 = 480
  const mk = (m) => [{ subjectKey: 'p:a', subjectId: 'a', minutes: m, done: false, optional: false, date: TODAY }];
  const p = (m) => paceBySubject({ subjects: subj, tasks: mk(m), today: TODAY, settings: settings(2) })['p:a'];
  assert.equal(p(384).level, 'ok');      // 0.8
  assert.equal(p(480).level, 'tight');   // 1.0
  assert.equal(p(481).level, 'late');
  assert.equal(p(0).level, 'ok');
});

test('不慌鴨狀態：落後 > 超前 > 正常', () => {
  const t = (date, done) => ({ date, done, minutes: 30 });
  assert.equal(duckState([t('2026-12-03', false)], TODAY), 'behind');
  assert.equal(duckState([t('2026-12-03', false), t('2026-12-06', true)], TODAY), 'behind');
  assert.equal(duckState([t('2026-12-06', true)], TODAY), 'ahead');
  assert.equal(duckState([t(TODAY, true), t('2026-12-06', false)], TODAY), 'normal');
});

test('連續天數：全部完成才 +1、沒任務不中斷、沒做完歸零、今天未完成不歸零', () => {
  const t = (date, done) => ({ date, done, minutes: 30 });
  const tasks = [t('2026-11-29', false), t('2026-11-30', true), t('2026-12-01', true), t('2026-12-03', true), t(TODAY, false)];
  assert.equal(computeStreak(tasks, TODAY), 3); // 11/30、12/1、（12/2 沒任務）、12/3
  tasks[4].done = true;
  assert.equal(computeStreak(tasks, TODAY), 4);
});

test('落後重排：只移動過期未完成任務，不動已完成與總複習，優先用 20% 緩衝', () => {
  const plan = { id: 'p', subjects: [SUBJECTS[0]] };
  const d = draftPlan({ subjects: plan.subjects, today: '2026-12-01', settings: settings(3) });
  const tasks = d.tasks.map((x, i) => ({ ...x, id: 't' + i, done: x.date < TODAY && i !== 0, source: 'ai' }));
  const overdue = tasks.filter((x) => !x.done && x.date < TODAY);
  assert.ok(overdue.length >= 1);
  const r = replanPlan({ plan, tasks, today: TODAY, settings: settings(3), kind: 'overdue' });
  assert.equal(r.unplaced.length, 0);
  const movedIds = new Set(r.changes.map((c) => c.task.id));
  for (const o of overdue) assert.ok(movedIds.has(o.id), '過期任務要被移動');
  for (const c of r.changes) {
    assert.ok(!c.task.done, '不可移動已完成任務');
    assert.notEqual(c.task.type, 'review', '不可移動總複習');
    assert.ok(c.to >= TODAY && c.to <= addDays(SUBJECTS[0].examDate, -1));
  }
  // 緩衝優先：其他未來任務不動
  assert.equal(r.changes.length, overdue.length);
});

test('重排剩下的任務：新增科目會補上該科任務與總複習，已完成不變', () => {
  const plan = { id: 'p', subjects: [SUBJECTS[0]] };
  const d = draftPlan({ subjects: plan.subjects, today: TODAY, settings: settings(3) });
  const tasks = d.tasks.map((x, i) => ({ ...x, id: 't' + i, done: i === 0, source: 'ai' }));
  const plan2 = { ...plan, subjects: [SUBJECTS[0], SUBJECTS[1]] };
  const r = replanPlan({ plan: plan2, tasks, today: TODAY, settings: settings(3), kind: 'replan' });
  assert.equal(r.adds.filter((a) => a.subjectId === 's2' && a.type === 'study').length, 6);
  assert.ok(r.adds.some((a) => a.subjectId === 's2' && a.type === 'review' && a.date === '2026-12-16'));
  assert.ok(!r.changes.some((c) => c.task.done));
});

test('改考試日 → 總複習移到新的考前一天', () => {
  const plan = { id: 'p', subjects: [SUBJECTS[1]] };
  const d = draftPlan({ subjects: plan.subjects, today: TODAY, settings: settings(3) });
  const tasks = d.tasks.map((x, i) => ({ ...x, id: 't' + i, done: false, source: 'ai' }));
  const plan2 = { ...plan, subjects: [{ ...SUBJECTS[1], examDate: '2026-12-15' }] };
  const r = replanPlan({ plan: plan2, tasks, today: TODAY, settings: settings(3), kind: 'replan' });
  const rv = r.changes.find((c) => c.task.type === 'review');
  assert.equal(rv.to, '2026-12-14');
  for (const c of r.changes) assert.ok(c.to <= '2026-12-14');
});

test('計畫自動結束與完成率（不含選讀）', () => {
  assert.equal(planShouldEnd({ subjects: [{ examDate: '2026-12-03' }] }, TODAY), true);
  assert.equal(planShouldEnd({ subjects: [{ examDate: TODAY }] }, TODAY), false);
  assert.equal(completion([{ minutes: 60, done: true }, { minutes: 60, done: false }, { minutes: 60, done: false, optional: true }]), 0.5);
});

test('週統計', () => {
  const tasks = [
    { planId: 'p', subjectId: 's1', date: '2026-11-23', done: true, minutes: 60 },
    { planId: 'p', subjectId: 's1', date: '2026-11-24', done: false, minutes: 60, rescheduledCount: 1 },
  ];
  const s = weekStats({ tasks, plans: [{ id: 'p', name: 'P', subjects: [SUBJECTS[0]] }], ws: '2026-11-23' });
  assert.equal(s.rate, 50);
  assert.equal(s.minutes, 60);
  assert.equal(s.rescheduled, 1);
  assert.equal(s.daily.length, 7);
  assert.deepEqual(defaultWeeklyHours().mon, 2);
});

test('平均分散：第一份計畫不會把每天排滿，章節順序不顛倒', () => {
  const d = draftPlan({ subjects: SUBJECTS, today: TODAY, settings: settings(3) });
  const byDay = {};
  for (const t of d.tasks) byDay[t.date] = (byDay[t.date] || 0) + t.minutes;
  const full = Object.values(byDay).filter((m) => m >= 144).length;
  assert.ok(full < Object.keys(byDay).length / 2, `太多天排滿：${full}`);
  for (const s of SUBJECTS) {
    const study = d.tasks.filter((t) => t.subjectId === s.id && t.type === 'study');
    const idx = study.map((t) => s.chapters.findIndex((c) => t.title.startsWith(c)));
    assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${s.name} 章節順序`);
  }
});
