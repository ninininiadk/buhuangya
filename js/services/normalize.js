// 寫入前的資料正規化與格式檢查（對應第 6 章資料結構與 firestore.rules）
import { isDateStr } from '../clock.js';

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

/* ---------------- 與 firestore.rules 相同的格式檢查 ---------------- */

export function validTask(d) {
  return ['subjectId', 'title', 'type', 'date', 'minutes', 'done'].every((k) => k in d)
    && typeof d.title === 'string' && d.title.length > 0 && d.title.length <= 80
    && ['study', 'review'].includes(d.type) && isDateStr(d.date)
    && Number.isInteger(d.minutes) && d.minutes >= 5 && d.minutes <= 600 && typeof d.done === 'boolean';
}
export function validPlan(d) {
  return typeof d.name === 'string' && d.name.length <= 30 && Array.isArray(d.subjects) && d.subjects.length <= 6;
}

