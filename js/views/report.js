// 週報（FR-12，加分）：一句話總結、四張數據卡、每日完成長條圖、AI 建議＋套用、各科進度、歷史週報
import { h, icon, duck, toast, confirmDialog, fmtHr, paceTag } from '../ui.js';
import { todayStr, addDays, md, isoWeekId, dowZh } from '../clock.js';
import { DAY_LABEL, lastWeekStart, paceBySubject } from '../scheduler.js';
import { state, settings, saveProfile, generateReport, activeSubjects, activeTasks, cache } from '../store.js';
import { runWithWaiting, showError } from '../components.js';
import { askReplanAfterSettings } from './settings.js';

export default {
  title: '週報',
  nav: 'report',
  live: true,
  render(ctx) {
    const reports = state.reports || [];
    const lastWs = lastWeekStart(todayStr());
    const lastId = isoWeekId(lastWs);
    const r = reports.find((x) => x.id === ctx.route.param) || reports[0];
    if (r && cache.get('newReport') === r.id) cache.del('newReport');

    const regen = async (ws) => {
      const id = await runWithWaiting('AI 正在寫週報', (onStatus) => generateReport(ws, { onStatus }));
      if (id) { toast('週報已更新', 'ok'); ctx.go(`#/report/${id}`); }
    };
    const head = h('header', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, '週報'), h('span', { class: 'muted small' }, r ? `${md(r.weekStart)}（一）– ${md(addDays(r.weekStart, 6))}（日）` : '每週一自動產生上週的回顧')),
      h('div', { class: 'row wrap' },
        r ? h('button', { class: 'btn btn-ghost', id: 'btn-regen-report', onClick: () => regen(r.weekStart) }, icon('refresh', 18), '重新產生') : null,
        !reports.some((x) => x.id === lastId) ? h('button', { class: 'btn btn-dark', id: 'btn-gen-report', onClick: () => regen(lastWs) }, icon('sparkle', 18), '產生上週週報') : null));

    if (!r) {
      return h('div', { class: 'page' }, head, h('section', { class: 'card empty' }, duck('normal', 88),
        h('p', null, '還沒有週報'), h('p', { class: 'muted small' }, '每週一第一次開啟時，會自動整理上週的完成情況；上週沒有任務就不會產生週報。')));
    }

    const s = r.stats;
    const maxPlanned = Math.max(1, ...s.daily.map((d) => d.planned));
    const pace = paceBySubject({ subjects: activeSubjects(), tasks: activeTasks(), today: todayStr(), settings: settings(), exceptions: state.exceptions });
    const paceByName = {};
    for (const sub of activeSubjects()) if (pace[sub.key]) paceByName[`${sub.planName}|${sub.name}`] = pace[sub.key].level;

    const applySuggestion = async (sg) => {
      const ok = await confirmDialog('套用建議', `要把${DAY_LABEL[sg.day]}的可讀時數從 ${sg.from} 小時改成 ${sg.to} 小時嗎？`, { ok: '套用' });
      if (!ok) return;
      try {
        const wh = { ...settings().weeklyHours, [sg.day]: sg.to };
        await saveProfile({ weeklyHours: wh });
        toast(`已把${DAY_LABEL[sg.day]}改成 ${sg.to} 小時`, 'ok');
        await askReplanAfterSettings(ctx);
      } catch (e) { showError(e, '套用失敗'); }
    };

    return h('div', { class: 'page' }, head,
      h('section', { class: 'card pad-lg', style: { background: 'var(--yellow-soft)', boxShadow: 'none' } },
        h('div', { class: 'row wrap', style: { gap: '20px', alignItems: 'flex-start' } }, duck(s.rate >= 85 ? 'ahead' : s.rate >= 60 ? 'normal' : 'behind', 96),
          h('div', { class: 'col grow', style: { gap: '8px', minWidth: '240px' } }, h('span', null, h('span', { class: 'tag-ai' }, 'AI 建議')),
            h('p', { style: { fontSize: '18px', fontWeight: 700 }, id: 'report-text' }, r.aiText)))),
      h('div', { class: 'stats4' },
        statCard('完成率', s.rate, '%'),
        statCard('完成／預定', `${s.done}／${s.planned}`, '項'),
        statCard('讀書時數', fmtHr(s.minutes), '小時'),
        statCard('重排次數', s.rescheduled, '項')),
      h('div', { class: 'grid-2' },
        h('section', { class: 'card', 'aria-labelledby': 'daily-h' },
          h('div', { class: 'card-head' }, h('h2', { id: 'daily-h' }, '每日完成'), h('div', { class: 'legend' }, h('span', null, h('i', { class: 'dot', style: { background: 'var(--navy)' } }), '完成'), h('span', null, h('i', { class: 'dot', style: { background: 'var(--sand)' } }), '預定'))),
          h('div', { class: 'vbars', role: 'img', 'aria-label': s.daily.map((d) => `週${dowZh(d.date)} 完成 ${d.done}／${d.planned}`).join('，') },
            s.daily.map((d) => h('div', { class: 'b' },
              h('span', { class: 'xs muted' }, `${d.done}/${d.planned}`),
              h('div', { class: 'stack', style: { maxHeight: `${(d.planned / maxPlanned) * 100}%`, minHeight: '6px' } }, h('i', { style: { height: d.planned ? `${(d.done / d.planned) * 100}%` : '0' } })),
              h('span', { class: 'small' }, dowZh(d.date)))))),
        h('section', { class: 'card col', 'aria-labelledby': 'sg-h' },
          h('div', { class: 'row between' }, h('h2', { id: 'sg-h' }, '調整建議'), h('span', { class: 'tag-ai' }, 'AI 建議')),
          r.suggestions?.length ? r.suggestions.map((sg) => h('div', { class: 'side-task', 'data-suggestion': sg.day },
            h('div', { class: 'grow col', style: { gap: '2px' } }, h('b', null, `${DAY_LABEL[sg.day]}：${sg.from} → ${sg.to} 小時`), h('span', { class: 'small muted' }, sg.reason)),
            h('button', { class: 'btn btn-dark btn-sm', onClick: () => applySuggestion(sg) }, '套用')))
            : h('p', { class: 'muted small' }, '這週的安排很合適，不需要調整。'))),
      h('div', { class: 'grid-2' },
        h('section', { class: 'card', 'aria-labelledby': 'subj-h' },
          h('div', { class: 'card-head' }, h('h2', { id: 'subj-h' }, '各科進度')),
          h('div', { class: 'col' }, s.subjects.map((x) => h('div', { class: 'col', style: { gap: '6px' } },
            h('div', { class: 'row between' }, h('span', null, h('b', null, x.name), h('span', { class: 'muted small' }, `・${x.planName}`)), h('span', { class: 'row', style: { gap: '8px' } }, paceTag(paceByName[`${x.planName}|${x.name}`]), h('b', null, `${x.completion}%`))),
            h('div', { class: 'progress' }, h('i', { style: { width: `${x.completion}%`, background: x.color } })))))),
        h('section', { class: 'card', 'aria-labelledby': 'hist-h' },
          h('div', { class: 'card-head' }, h('h2', { id: 'hist-h' }, '歷史週報')),
          h('div', { class: 'col', style: { gap: '8px' } }, reports.map((x) => h('a', {
            href: `#/report/${x.id}`, class: 'side-task', 'aria-current': x.id === r.id ? 'page' : null,
            style: { textDecoration: 'none', color: 'inherit', outline: x.id === r.id ? '2px solid var(--yellow)' : 'none' },
          }, h('div', { class: 'grow' }, h('b', null, `${md(x.weekStart)} – ${md(addDays(x.weekStart, 6))}`), h('div', { class: 'small muted' }, `完成率 ${x.stats.rate}%`)), icon('right', 18)))))));
  },
};

const statCard = (k, v, unit) => h('div', { class: 'stat-card' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v, h('small', null, ` ${unit}`)));
