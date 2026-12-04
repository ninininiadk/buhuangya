// 模擬資料：「示範帳號」第一次登入時寫入，方便體驗所有功能
// - 期末考計畫（3 科，一週前建立，昨天有 2 項沒完成 → 會觸發落後偵測）
// - 多益計畫（1 科）
// - 期中考計畫（考試都已過去，但狀態仍是進行中 → 開啟 App 時會自動結束）

import { addDays, isoWeekId, weekStart } from '../clock.js';
import { draftPlan, minutesByDate, SUBJECT_COLORS, weekStats } from '../scheduler.js';
import { newId } from '../data.js';
import { mockReport } from '../ai.js';

const chapters = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));

export function buildSeed(user, today) {
  const settings = { weeklyHours: { mon: 3, tue: 2.5, wed: 3, thu: 2.5, fri: 2, sat: 4, sun: 4 }, mode: 'interleave' };
  const created = addDays(today, -7);
  const db = {
    user: { displayName: user.displayName, ...settings, streak: 0, lastStreakDate: '', onboarded: true, updatedAt: Date.now() },
    plans: {}, tasks: {}, reports: {}, exceptions: {},
  };
  const allTasks = [];

  function addPlan(name, subjects, start, { status = 'active', overdue = 0, ahead = 0 } = {}) {
    const other = minutesByDate(allTasks);
    const d = draftPlan({ subjects, today: start, settings, otherMinutes: other, mode: 'interleave' });
    const pid = newId();
    db.plans[pid] = { name, status, subjects, createdAt: Date.now() - 7 * 864e5, updatedAt: Date.now() };
    const tmap = {};
    const past = d.tasks.filter((t) => t.date < today);
    const lastPastDay = past.length ? past[past.length - 1].date : null;
    let left = overdue;
    let aheadLeft = ahead;
    for (const t of d.tasks) {
      let done = t.date < today;
      if (done && t.date === lastPastDay && left > 0) { done = false; left--; }
      if (!done && t.date > today && aheadLeft > 0 && t.type === 'study') { done = true; aheadLeft--; }
      const task = {
        subjectId: t.subjectId, title: t.title, type: t.type, date: t.date, minutes: t.minutes,
        optional: !!t.optional, done, doneAt: done ? Date.now() : null, rescheduledCount: 0, source: 'ai',
      };
      tmap[newId()] = task;
      allTasks.push({ ...task, planId: pid });
    }
    db.tasks[pid] = tmap;
    return pid;
  }

  addPlan('期中考計畫', [
    { id: 's1', name: '經濟學', examDate: addDays(today, -40), chapters: chapters(4, (i) => `第 ${i} 章`), feel: 'normal', minutesPerChapter: 60, color: SUBJECT_COLORS[0] },
    { id: 's2', name: '管理學', examDate: addDays(today, -37), chapters: chapters(4, (i) => `第 ${i} 章`), feel: 'easy', minutesPerChapter: 60, color: SUBJECT_COLORS[1] },
  ], addDays(today, -50));

  addPlan('期末考計畫', [
    { id: 's1', name: '統計學', examDate: addDays(today, 6), chapters: ['第 1 章 敘述統計', '第 2 章 機率', '第 3 章 抽樣分配', '第 4 章 估計', '第 5 章 假設檢定'], feel: 'hard', minutesPerChapter: 60, color: SUBJECT_COLORS[0] },
    { id: 's2', name: '組織行為', examDate: addDays(today, 9), chapters: chapters(6, (i) => `第 ${i} 章`), feel: 'normal', minutesPerChapter: 50, color: SUBJECT_COLORS[1] },
    { id: 's3', name: '英文', examDate: addDays(today, 13), chapters: chapters(8, (i) => `Unit ${i}`), feel: 'easy', minutesPerChapter: 50, color: SUBJECT_COLORS[2] },
  ], created, { overdue: 2 });

  addPlan('多益計畫', [
    { id: 's1', name: '多益', examDate: addDays(today, 20), chapters: chapters(6, (i) => `模擬測驗 ${i}`), feel: 'easy', minutesPerChapter: 60, color: SUBJECT_COLORS[0] },
  ], created);

  // 期中考那一週的週報（歷史）
  const ws2 = weekStart(addDays(today, -44));
  const plansArr = Object.entries(db.plans).map(([id, p]) => ({ id, ...p }));
  const stats = weekStats({ tasks: allTasks, plans: plansArr, ws: ws2 });
  if (stats.planned) {
    const r = mockReport(stats, settings);
    db.reports[isoWeekId(ws2)] = { weekStart: ws2, stats, aiText: r.text, suggestions: r.suggestions, createdAt: Date.now() };
  }
  return db;
}
