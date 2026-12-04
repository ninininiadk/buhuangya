// 日期工具：系統內日期一律為 'YYYY-MM-DD' 字串，「今天」依 Asia/Taipei（NFR-07）
// 開發模式可用網址參數 ?today=2026-12-10 模擬日期（方便測試跨日、落後、計畫結束）

const TZ = 'Asia/Taipei';
const DOW_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DOW_ZH = ['日', '一', '二', '三', '四', '五', '六'];

let overrideToday = null;

export function setTodayOverride(d) {
  overrideToday = isDateStr(d) ? d : null;
}

export function todayStr() {
  if (overrideToday) return overrideToday;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

export function isDateStr(d) {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
}

const toUTC = (d) => new Date(d + 'T00:00:00Z');

export function addDays(d, n) {
  const t = toUTC(d);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** a − b（天） */
export function diffDays(a, b) {
  return Math.round((toUTC(a) - toUTC(b)) / 86400000);
}

export function dateRange(from, to) {
  const out = [];
  if (!from || !to || from > to) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const dowKey = (d) => DOW_KEYS[toUTC(d).getUTCDay()];
export const dowZh = (d) => DOW_ZH[toUTC(d).getUTCDay()];

/** 每週從週一開始 */
export function weekStart(d) {
  const day = toUTC(d).getUTCDay(); // 0 = 日
  return addDays(d, day === 0 ? -6 : 1 - day);
}

/** ISO 週次，例：2026-W49 */
export function isoWeekId(d) {
  const t = toUTC(d);
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function md(d) {
  const [, m, day] = d.split('-');
  return `${Number(m)}/${Number(day)}`;
}
export const mdw = (d) => `${md(d)}（${dowZh(d)}）`;
export function longDate(d) {
  const [, m, day] = d.split('-');
  return `${Number(m)} 月 ${Number(day)} 日 星期${dowZh(d)}`;
}
export function monthLabel(d) {
  const [y, m] = d.split('-');
  return `${y} 年 ${Number(m)} 月`;
}
