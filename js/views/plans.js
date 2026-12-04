// 計畫列表（FR-11）：進行中／已結束分頁、科目數、完成率；已結束唯讀、可刪除
import { h, icon, pct, duck, toast, confirmDialog } from '../ui.js';
import { md } from '../clock.js';
import { state, tasksOf, planCompletion, deletePlan } from '../store.js';
import { showError } from '../components.js';

let tab = 'active';

export default {
  title: '我的計畫',
  nav: 'plans',
  live: true,
  render(ctx) {
    const plans = state.plans || [];
    const shown = plans.filter((p) => p.status === tab);
    const count = (s) => plans.filter((p) => p.status === s).length;
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '計畫狀態' },
      [['active', '進行中'], ['done', '已結束']].map(([v, l]) => h('button', {
        role: 'tab', 'aria-selected': String(tab === v), id: `tab-${v}`, 'aria-controls': 'plan-panel',
        onClick: () => { tab = v; ctx.rerender(); },
      }, `${l}（${count(v)}）`)));

    const card = (p) => {
      const c = planCompletion(p.id);
      const dates = p.subjects.map((s) => s.examDate).sort();
      return h('div', { class: 'card plan-card', 'data-plan': p.id },
        h('a', { href: `#/plan/${p.id}`, style: { textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', gap: '12px' } },
          h('div', { class: 'row between' }, h('h2', null, p.name), icon('right', 18)),
          h('div', { class: 'row wrap', style: { gap: '6px' } }, p.subjects.map((s) => h('span', { class: 'tag', style: { background: 'var(--cream)' } }, h('span', { class: 'dot', style: { background: s.color } }), s.name))),
          h('div', { class: 'progress', role: 'progressbar', 'aria-label': '整體完成率', 'aria-valuenow': Math.round(c * 100), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i', { style: { width: pct(c), background: 'var(--navy)' } })),
          h('div', { class: 'row between small' }, h('span', null, `${p.subjects.length} 科・完成 `, h('b', null, pct(c))),
            h('span', { class: 'muted' }, dates.length ? `${md(dates[0])} – ${md(dates[dates.length - 1])} 考試` : ''))),
        p.status === 'done' ? h('div', { class: 'row between' }, h('span', { class: 'pace pace-tight' }, '已結束・唯讀'),
          h('button', { class: 'btn btn-text btn-sm', onClick: async () => {
            if (!(await confirmDialog('刪除計畫', `確定要刪除「${p.name}」嗎？${tasksOf(p.id).length} 項任務會一起刪除。`, { ok: '繼續', danger: true }))) return;
            if (!(await confirmDialog('再確認一次', '刪除後無法復原，真的要刪除嗎？', { ok: '刪除計畫', danger: true }))) return;
            try { await deletePlan(p.id); toast('已刪除計畫'); } catch (e) { showError(e, '刪除失敗'); }
          } }, icon('trash', 16), '刪除')) : null);
    };

    return h('div', { class: 'page' },
      h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', null, '我的計畫'), h('span', { class: 'muted small' }, '所有考試計畫都在這裡')),
        h('a', { class: 'btn btn-dark', href: '#/create' }, icon('plus', 18), '新增考試計畫')),
      tabs,
      h('div', { id: 'plan-panel', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` },
        shown.length ? h('div', { class: 'plan-grid' }, shown.map(card))
          : h('section', { class: 'card empty' }, duck('normal', 80),
            h('p', null, tab === 'active' ? '目前沒有進行中的計畫' : '還沒有已結束的計畫'),
            tab === 'active' ? h('a', { class: 'btn btn-primary', href: '#/create' }, icon('plus', 18), '新增考試計畫') : h('p', { class: 'muted small' }, '計畫內所有考試日都過去後，會自動移到這裡。'))));
  },
};
