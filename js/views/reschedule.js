// 重排對照（FR-09／FR-06）：調整前後表格、受影響日子時數長條、採用重排／保持原樣／手動處理
import { h, icon, duck, toast, fmtHr } from '../ui.js';
import { mdw } from '../clock.js';
import { getProposal, clearProposal, clearNeedsReplan } from '../planner.js';
import { applyReplan, refreshStreak } from '../store.js';
import { showError } from '../components.js';

export default {
  title: '重排對照',
  nav: 'home',
  render(ctx) {
    const p = getProposal();
    if (!p) {
      return h('div', { class: 'page' }, h('section', { class: 'card empty' }, duck('normal', 80), h('p', null, '目前沒有待確認的重排。'), h('a', { class: 'btn btn-primary', href: '#/home' }, '回首頁')));
    }
    const isOverdue = p.kind === 'overdue';
    const total = p.changes.length + p.adds.length + p.deletes.length;
    const planIds = [...new Set([...p.changes.map((c) => c.task.planId), ...p.adds.map((a) => a.planId), ...p.deletes.map((d) => d.planId), ...p.unplaced.map((u) => u.planId)])];

    const done = (msg) => { clearProposal(); if (msg) toast(msg, 'ok'); ctx.go('#/home'); };
    const adopt = async (btn) => {
      btn.disabled = true;
      try {
        await applyReplan(p);
        planIds.forEach(clearNeedsReplan);
        refreshStreak();
        done(`已套用重排，${total} 項任務更新完成`);
      } catch (e) { btn.disabled = false; showError(e, '套用失敗'); }
    };
    const keep = () => { planIds.forEach(clearNeedsReplan); done('保持原樣，沒有變動任何任務'); };
    const manual = () => { clearProposal(); ctx.go(planIds[0] ? `#/plan/${planIds[0]}` : '#/plans'); };

    const rows = [
      ...p.changes.map((c) => h('tr', { 'data-change': c.task.id },
        h('td', { 'data-label': '任務' }, h('span', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'dot', style: { background: c.subject?.color } }), h('b', null, `${c.subject?.name || ''}・${c.task.title}`))),
        h('td', { 'data-label': '調整前' }, h('span', { class: 'strike' }, `${mdw(c.from)} ${c.task.minutes} 分`)),
        h('td', { 'data-label': '調整後' }, h('span', { class: 'hl' }, `${mdw(c.to)} ${c.task.minutes} 分`)),
        h('td', { 'data-label': '原因', class: 'small' }, c.reason))),
      ...p.adds.map((a) => h('tr', null,
        h('td', { 'data-label': '任務' }, h('span', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'dot', style: { background: a.subject?.color } }), h('b', null, `${a.subject?.name || ''}・${a.title}`))),
        h('td', { 'data-label': '調整前' }, h('span', { class: 'muted' }, '（新增）')),
        h('td', { 'data-label': '調整後' }, h('span', { class: 'hl' }, `${mdw(a.date)} ${a.minutes} 分`)),
        h('td', { 'data-label': '原因', class: 'small' }, a.type === 'review' ? '補上考前一天的總複習' : '新的科目或章節'))),
      ...p.deletes.map((d) => h('tr', null,
        h('td', { 'data-label': '任務' }, h('b', null, d.title)),
        h('td', { 'data-label': '調整前' }, h('span', { class: 'strike' }, `${mdw(d.date)} ${d.minutes} 分`)),
        h('td', { 'data-label': '調整後' }, h('span', { class: 'muted' }, '（刪除）')),
        h('td', { 'data-label': '原因', class: 'small' }, '章節或科目已移除'))),
    ];

    const maxMin = Math.max(60, ...p.days.map((d) => Math.max(d.before, d.after, d.cap)));
    const overCap = p.days.filter((d) => d.after > d.cap);

    return h('div', { class: 'page' },
      h('header', { class: 'page-head' }, h('div', { class: 'row' },
        h('button', { class: 'btn btn-icon', 'aria-label': '返回', onClick: keep }, icon('back')),
        h('h1', null, isOverdue ? '幫我重排' : '重新排程剩下的任務'))),
      h('section', { class: `duck-card ${isOverdue ? 'behind' : ''}` },
        h('div', { class: 'duck' }, duck(isOverdue ? 'behind' : 'normal', 110)),
        h('div', { class: 'col grow', style: { gap: '8px', minWidth: '220px' } },
          h('p', { class: 'say' }, isOverdue ? `有點慌…有 ${p.overdueCount} 項沒完成` : '依新的安排重排剩下的任務'),
          h('p', { class: 'muted' }, h('span', { class: 'tag-ai', style: { marginRight: '8px' } }, 'AI 建議'), p.note, ' 確認後才會套用，你也可以保持原樣或自己調整。'))),
      p.unplaced.length ? h('div', { class: 'banner', style: { background: 'var(--late-bg)' }, role: 'alert', id: 'unplaced' }, icon('alert'),
        h('div', { class: 'grow' }, h('b', null, `有 ${p.unplaced.length} 項任務排不進去，照目前時間會來不及。`),
          h('div', { class: 'small' }, p.unplaced.slice(0, 4).map((u) => `${u.subject?.name || ''}・${u.title}`).join('、'), p.unplaced.length > 4 ? ' 等' : '', '。建議延長每日可讀時數，或手動刪減章節。')),
        h('a', { class: 'btn btn-sm btn-dark', href: '#/settings', onClick: () => clearProposal() }, '延長每日時數')) : null,
      h('div', { class: 'grid-2' },
        h('section', { class: 'card', 'aria-labelledby': 'cmp-h' },
          h('div', { class: 'card-head' }, h('h2', { id: 'cmp-h' }, '調整前 → 調整後'), h('span', { class: 'muted small' }, `${total} 項變動・其餘 ${Math.max(0, p.untouched)} 項不變`)),
          total ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, '任務'), h('th', null, '調整前'), h('th', null, '調整後'), h('th', null, '原因'))), h('tbody', null, rows))
            : h('div', { class: 'empty muted' }, '目前不需要調整任何任務。')),
        h('section', { class: 'card', 'aria-labelledby': 'days-h' },
          h('div', { class: 'card-head' }, h('h2', { id: 'days-h' }, '受影響的日子')),
          p.days.length ? h('div', { class: 'col', style: { gap: '18px' } }, p.days.map((d) => h('div', { class: 'col', style: { gap: '6px' } },
            h('div', { class: 'row between small' }, h('b', null, mdw(d.date)), h('span', null, `${fmtHr(d.before)} → `, h('b', null, `${fmtHr(d.after)} 小時`), h('span', { class: 'muted' }, `（上限 ${fmtHr(d.cap)}）`))),
            h('div', { class: 'hbar', role: 'img', 'aria-label': `${mdw(d.date)} 從 ${fmtHr(d.before)} 小時變成 ${fmtHr(d.after)} 小時，上限 ${fmtHr(d.cap)} 小時` },
              h('i', { style: { width: `${(Math.max(d.after, d.before) / maxMin) * 100}%`, background: d.after >= d.before ? 'var(--yellow)' : 'var(--sand)' } }),
              h('i', { style: { width: `${(Math.min(d.after, d.before) / maxMin) * 100}%`, background: 'var(--navy)' } }),
              d.cap ? h('span', { class: 'cap', style: { left: `${(d.cap / maxMin) * 100}%` } }) : null)))) : h('p', { class: 'muted small' }, '沒有受影響的日子。'),
          h('div', { class: 'legend', style: { marginTop: '14px' } }, h('span', null, h('i', { class: 'dot', style: { background: 'var(--navy)' } }), '原本'), h('span', null, h('i', { class: 'dot', style: { background: 'var(--yellow)' } }), '重排後增加'), h('span', null, h('i', { style: { width: '3px', height: '12px', background: 'var(--late)', display: 'inline-block' } }), '每日上限')),
          p.days.length ? h('p', { class: overCap.length ? 'err' : 'small', style: { marginTop: '10px', color: overCap.length ? null : 'var(--ok)', fontWeight: 700 } },
            overCap.length ? `有 ${overCap.length} 天超過每日上限` : [icon('check', 16, 'style="vertical-align:-3px;margin-right:4px"'), '都在每日上限內，考前總複習不受影響']) : null)),
      h('div', { class: 'row wrap', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn btn-ghost', id: 'btn-manual', onClick: manual }, '手動處理'),
        h('button', { class: 'btn btn-ghost', id: 'btn-keep', onClick: keep }, '保持原樣'),
        h('button', { class: 'btn btn-primary', id: 'btn-apply', disabled: total ? null : true, onClick: (e) => adopt(e.currentTarget) }, '採用重排')));
  },
};
