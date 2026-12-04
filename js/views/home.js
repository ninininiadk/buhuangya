// 首頁（FR-07／08／09／10）：不慌鴨狀態、今日任務、考試倒數、進行中計畫
import { h, icon, duck, fmtMin, pct, paceTag, toast } from '../ui.js';
import { todayStr, longDate, md, diffDays } from '../clock.js';
import { duckState, overdueTasks, paceBySubject, completion, DUCK_TEXT } from '../scheduler.js';
import { state, activePlans, activeTasks, activeSubjects, settings, toggleTask, refreshStreak, planCompletion, cache } from '../store.js';
import { taskRow, runWithWaiting, showError } from '../components.js';
import { proposeReplan } from '../planner.js';

function greeting() {
  const hr = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return hr < 11 ? '早安' : hr < 18 ? '午安' : '晚安';
}
const shortName = (n) => (n.length >= 3 ? n.slice(1) : n);

export async function startOverdueReplan(ctx) {
  const r = await runWithWaiting('不慌鴨幫你重排中', (onStatus) => proposeReplan('overdue', { onStatus }));
  if (r) ctx.go('#/reschedule');
}

export function celebrate() {
  const close = () => el.remove();
  const el = h('div', { class: 'celebrate', role: 'dialog', 'aria-label': '今天的任務全部完成', onClick: close },
    h('div', { class: 'box' },
      h('div', { class: 'pond', style: { width: '320px', height: '180px' } }, h('div', { class: 'swim', style: { position: 'absolute', left: '50%', top: '30px', marginLeft: '-70px' } }, duck('swim', 140))),
      h('p', { style: { fontSize: '28px', fontWeight: 900 } }, '今天也划完了！'),
      h('p', { class: 'muted' }, '點一下任何地方關閉')));
  document.body.append(el);
  setTimeout(close, 4000);
}

async function onToggle(task, done) {
  const today = todayStr();
  const before = activeTasks().filter((t) => t.date === today);
  const wasAll = before.length && before.every((t) => t.done);
  try {
    await toggleTask(task, done);
  } catch (e) { showError(e, '更新失敗'); return; }
  if (!done) { refreshStreak(); return; }
  const after = activeTasks().filter((t) => t.date === today);
  if (!wasAll && after.length && after.every((t) => t.done)) celebrate();
  // 某科完成率達 100% → 顯示一次「這科讀完了！」
  const key = `${task.planId}:${task.subjectId}`;
  const mine = activeTasks().filter((t) => t.subjectKey === key);
  if (completion(mine) >= 1 && !cache.get(`done100:${key}`)) {
    cache.set(`done100:${key}`, true);
    const s = activeSubjects().find((x) => x.key === key);
    toast(`「${s?.name}」這科讀完了！`, 'ok');
  }
  refreshStreak();
}

export default {
  title: '首頁',
  nav: 'home',
  live: true,
  render(ctx) {
    const today = todayStr();
    const plans = activePlans();
    const tasks = activeTasks();
    const subjects = activeSubjects();
    const subjMap = Object.fromEntries(subjects.map((s) => [s.key, s]));
    const todays = tasks.filter((t) => t.date === today)
      .sort((a, b) => (subjMap[a.subjectKey]?.examDate || '').localeCompare(subjMap[b.subjectKey]?.examDate || ''));
    const doneCount = todays.filter((t) => t.done).length;
    const overdue = overdueTasks(tasks, today);
    const st = duckState(tasks, today);
    const pace = paceBySubject({ subjects, tasks, today, settings: settings(), exceptions: state.exceptions });
    const streak = state.profile?.streak || 0;
    const allDone = todays.length > 0 && doneCount === todays.length;
    const name = shortName(state.user.displayName || '');
    const newReport = state.newReportId || cache.get('newReport');

    const say = st === 'behind' ? `有點慌…有 ${overdue.length} 項沒完成` : allDone ? '今天也划完了！' : DUCK_TEXT[st];
    const sub = st === 'behind'
      ? '要幫你重排嗎？AI 會先用每天保留的 20% 緩衝時間，確認後才會套用。'
      : !plans.length ? '還沒有考試計畫，先建立一份吧！'
        : todays.length ? `今天要讀 ${todays.length} 項，約 ${fmtMin(todays.reduce((a, t) => a + t.minutes, 0))}。` : '今天沒有排任務。';

    const duckCard = h('section', { class: `duck-card ${st}`, 'aria-label': '不慌鴨狀態', 'data-duck': st },
      h('div', { class: 'duck' }, duck(allDone && st !== 'behind' ? 'swim' : st, 120)),
      h('div', { class: 'col grow', style: { gap: '10px', minWidth: '220px' } },
        h('p', { class: 'say', 'aria-live': 'polite' }, say),
        h('p', { class: 'muted' }, sub),
        h('div', { class: 'row wrap', style: { gap: '8px' } },
          h('span', { class: 'tag', 'data-streak': streak }, icon('flame', 16, 'style="color:#E07B39"'), `連續 ${streak} 天`),
          todays.length ? h('span', { class: 'tag' }, `今天完成 ${doneCount}／${todays.length} 項`) : null,
          st === 'behind' ? h('button', { class: 'btn btn-dark btn-sm', id: 'btn-resched', onClick: () => startOverdueReplan(ctx) }, icon('refresh', 18), '幫我重排') : null)));

    const todayCard = h('section', { class: 'card', 'aria-labelledby': 'today-h' },
      h('div', { class: 'card-head' }, h('h2', { id: 'today-h' }, '今日任務'),
        todays.length ? h('span', { class: 'muted small' }, `已完成 ${doneCount}／${todays.length}・約 ${fmtMin(todays.reduce((a, t) => a + t.minutes, 0))}`) : null),
      !plans.length
        ? h('div', { class: 'empty' }, duck('normal', 80), h('p', null, '還沒有考試計畫'), h('p', { class: 'muted small' }, '輸入考試日期、章節和難易度，AI 幫你排好每天的讀書任務。'),
          h('a', { class: 'btn btn-primary', href: '#/create' }, icon('plus', 18), '建立第一份計畫'))
        : todays.length
          ? h('div', { class: 'task-list', id: 'today-list' }, todays.map((t) => taskRow(t, subjMap[t.subjectKey], { onToggle, sub: subjMap[t.subjectKey]?.planName })))
          : h('div', { class: 'empty' }, h('p', { style: { fontSize: '18px', fontWeight: 700 } }, '今天休息一下～'), h('p', { class: 'muted small' }, '今天沒有排任務，好好放鬆。')));

    const upcoming = subjects.filter((s) => s.examDate >= today).sort((a, b) => a.examDate.localeCompare(b.examDate));
    const countdown = h('section', { class: 'card', 'aria-labelledby': 'cd-h' },
      h('div', { class: 'card-head' }, h('h2', { id: 'cd-h' }, '考試倒數')),
      upcoming.length ? h('div', null, upcoming.map((s) => {
        const mine = tasks.filter((t) => t.subjectKey === s.key);
        const c = completion(mine);
        const p = pace[s.key];
        const days = diffDays(s.examDate, today);
        return h('div', { class: 'countdown', 'data-subject': s.name },
          h('div', { class: 'row between' }, h('b', null, s.name), h('span', { class: 'small' }, `${md(s.examDate)}・`, days === 0 ? h('b', null, '今天考試') : ['還有 ', h('b', null, days), ' 天'])),
          h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': Math.round(c * 100), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': `${s.name} 完成率` },
            h('i', { style: { width: pct(c), background: s.color } })),
          h('div', { class: 'row between' }, h('span', { class: 'muted small' }, `完成 ${pct(c)}・${s.planName}`), paceTag(p?.level),
            p?.level === 'late' ? h('button', { class: 'btn btn-text btn-sm', onClick: () => startOverdueReplanOrPlan(ctx, s) }, '幫我重排') : null));
      })) : h('p', { class: 'muted small' }, '沒有即將到來的考試。'));

    const planCard = plans.length ? h('section', { class: 'card navy', 'aria-labelledby': 'ap-h' },
      h('div', { class: 'card-head' }, h('h2', { id: 'ap-h' }, '進行中的計畫'), h('a', { href: '#/plans', class: 'small', style: { color: '#E4E8F0' } }, '全部計畫')),
      h('div', { class: 'col', style: { gap: '10px' } }, plans.map((p) => h('a', { class: 'plan-item', href: `#/plan/${p.id}` },
        h('span', null, p.name), h('span', { class: 'small' }, `${p.subjects.length} 科・${pct(planCompletion(p.id))}`))))) : null;

    return h('div', { class: 'page' },
      h('header', { class: 'page-head' },
        h('div', { class: 'title' }, h('span', { class: 'muted small' }, longDate(today)), h('h1', null, `${greeting()}，${name}`)),
        h('a', { class: 'btn btn-dark', href: '#/create', id: 'btn-new-plan' }, icon('plus', 18), '新增考試計畫')),
      newReport ? h('div', { class: 'banner info', role: 'status' }, icon('chart'), h('b', { class: 'grow' }, '上週的週報出爐了！'),
        h('a', { class: 'btn btn-sm btn-dark', href: `#/report/${newReport}`, onClick: () => { cache.del('newReport'); state.newReportId = null; } }, '看週報'),
        h('button', { class: 'btn btn-icon', 'aria-label': '關閉提示', onClick: () => { cache.del('newReport'); state.newReportId = null; ctx.rerender(); } }, icon('x', 18))) : null,
      h('div', { class: 'grid-2' },
        h('div', { class: 'col', style: { gap: '24px' } }, duckCard, todayCard),
        h('div', { class: 'col', style: { gap: '24px' } }, countdown, planCard)));
  },
};

/** 來不及（紅）時的「幫我重排」：有過期任務就走落後重排，否則重排該計畫剩下的任務 */
async function startOverdueReplanOrPlan(ctx, s) {
  const today = todayStr();
  if (overdueTasks(activeTasks(), today).length) return startOverdueReplan(ctx);
  const r = await runWithWaiting('不慌鴨幫你重排中', (onStatus) => proposeReplan('replan', { planIds: [s.planId], onStatus }));
  if (r) ctx.go('#/reschedule');
}
