// 跨頁面共用的較大型元件：月曆、清單、當日側欄、任務對話框、摘要卡、AI 等待畫面
import { h, icon, duck, modal, fmtMin, fmtHr, errorDetail, toast } from './ui.js';
import { addDays, dateRange, md, mdw, weekStart, todayStr, isDateStr, monthLabel } from './clock.js';
import { FEEL_LABEL, hoursOn, REVIEW_TITLE } from './scheduler.js';

const shortName = (s) => (s?.name || '').slice(0, 2);

/* ---------------- 摘要卡（FR-05） ---------------- */
export function summaryCard(sum, { adopted = false } = {}) {
  const total = sum.perSubject.reduce((a, p) => a + p.minutes, 0) || 1;
  return h('section', { class: 'card navy pad-lg', 'aria-label': '計畫摘要' },
    h('div', { class: 'summary' },
      h('span', { class: `ok-pill ${sum.feasible ? '' : 'bad'}` }, icon(sum.feasible ? 'check' : 'alert', 18), sum.feasible ? '排得下' : '排不下'),
      stat('科目', sum.subjectCount, '科'),
      stat('任務', sum.taskCount, '個'),
      stat(adopted ? '平均' : '平均（已留 20% 緩衝）', sum.avgHours, '小時／天'),
      stat(`${md(sum.from)} – ${md(sum.to)}`, sum.days, '天'),
      h('div', { class: 'col grow', style: { minWidth: '240px', gap: '10px' } },
        h('div', { class: 'stackbar', role: 'img', 'aria-label': '各科分配時數' },
          sum.perSubject.map((p) => h('i', { style: { flex: `${p.minutes / total}`, background: p.color } }))),
        h('div', { class: 'small', style: { color: '#E4E8F0' } },
          sum.perSubject.map((p, i) => [i ? '・' : '', h('span', { class: 'dot', style: { background: p.color, marginRight: '4px', verticalAlign: 'middle' } }), `${p.name} ${fmtHr(p.minutes)}h（${FEEL_LABEL[p.feel]}）`])))));
}
const stat = (k, v, unit) => h('div', { class: 'stat' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v, h('small', null, ` ${unit}`)));

/* ---------------- 月曆（FR-05/06/08/14） ---------------- */
/**
 * opts: { tasks, subjects(map id→subject), from, to, selected, onSelect, onMove(task, date), readOnly, exceptions, today }
 */
export function calendar(opts) {
  const { tasks, subjects, selected, onSelect, onMove, readOnly, exceptions = {} } = opts;
  const today = opts.today || todayStr();
  const from = weekStart(opts.from);
  let to = opts.to;
  const endDow = new Date(to + 'T00:00:00Z').getUTCDay();
  to = addDays(to, endDow === 0 ? 0 : 7 - endDow);
  const byDate = {};
  for (const t of tasks) (byDate[t.date] ||= []).push(t);
  const exams = {};
  for (const s of Object.values(subjects)) (exams[s.examDate] ||= []).push(s);

  const grid = h('div', { class: 'cal', role: 'grid', 'aria-label': '任務月曆' },
    ['一', '二', '三', '四', '五', '六', '日'].map((d) => h('div', { class: 'dow', role: 'columnheader' }, d)));
  for (const d of dateRange(from, to)) {
    const inRange = d >= opts.from && d <= opts.to;
    const list = byDate[d] || [];
    const isEx = exceptions[d] != null;
    const label = d.endsWith('-01') || d === from ? md(d) : String(Number(d.slice(8)));
    if (!inRange) {
      grid.append(h('div', { class: 'cell out', 'aria-hidden': 'true' }, h('div', { class: 'num' }, label)));
      continue;
    }
    const cell = h('button', {
      type: 'button', class: `cell ${d === today ? 'today' : ''} ${isEx ? 'ex' : ''}`, 'aria-pressed': String(selected === d), 'data-date': d,
      'aria-label': `${mdw(d)}，${list.length} 項任務${exams[d] ? `，${exams[d].map((s) => s.name).join('、')}考試` : ''}${isEx ? `，例外 ${exceptions[d]} 小時` : ''}`,
      onClick: () => onSelect?.(d),
    },
    h('div', { class: 'num' }, h('span', null, label), list.length ? h('span', { class: 'cnt' }, `${list.length} 項`) : null),
    (exams[d] || []).map((s) => h('div', { class: 'ev exam' }, `${s.name}考試`)),
    list.slice(0, 3).map((t) => {
      const s = subjects[t.subjectId];
      const canDrag = !readOnly && !t.done;
      return h('div', {
        class: `ev ${t.done ? 'done' : ''}`, style: { borderLeftColor: s?.color || '#999', background: tint(s?.color) },
        draggable: canDrag ? 'true' : null, 'data-task': t.id, title: `${s?.name || ''}・${t.title}（${t.minutes} 分鐘）`,
        onDragstart: canDrag ? (e) => { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } : null,
      }, `${shortName(s)} ${t.title.replace(/\s+/g, '')}`);
    }),
    list.length > 3 ? h('div', { class: 'more' }, `+${list.length - 3} 項`) : null);
    if (!readOnly && onMove) {
      cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drop'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('drop'));
      cell.addEventListener('drop', (e) => {
        e.preventDefault(); cell.classList.remove('drop');
        const id = e.dataTransfer.getData('text/plain');
        const t = tasks.find((x) => x.id === id);
        if (t && t.date !== d) onMove(t, d);
      });
    }
    grid.append(cell);
  }
  const title = opts.from.slice(0, 7) === opts.to.slice(0, 7) ? monthLabel(opts.from) : `${monthLabel(opts.from)} – ${Number(opts.to.slice(5, 7))} 月`;
  return h('div', { class: 'cal-wrap' }, h('div', { class: 'row between' }, h('h3', null, title),
    readOnly ? null : h('span', { class: 'hint' }, '拖曳任務可改日期（手機請點日期後按鉛筆）')), grid);
}

function tint(hex) {
  if (!hex || hex.length !== 7) return '#F3F5FA';
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * 0.88);
  return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

/* ---------------- 清單 ---------------- */
/** opts: { tasks, subjects, onToggle?, onEdit?, readOnly, settings, exceptions } */
export function taskList(opts) {
  const { tasks, subjects } = opts;
  if (!tasks.length) return h('div', { class: 'empty muted' }, '目前沒有任務');
  const byDate = {};
  for (const t of tasks) (byDate[t.date] ||= []).push(t);
  return h('div', null, Object.keys(byDate).sort().map((d) => {
    const list = byDate[d];
    const m = list.reduce((a, t) => a + t.minutes, 0);
    return h('div', { class: 'day-group' },
      h('h3', null, h('span', null, mdw(d), d === todayStr() ? '・今天' : ''), h('span', { class: 'muted small' }, fmtMin(m))),
      list.map((t) => taskRow(t, subjects[t.subjectId], opts)));
  }));
}

export function taskRow(t, s, { onToggle, onEdit, readOnly, sub } = {}) {
  const id = `chk-${t.id}`;
  return h('div', { class: `task ${t.done ? 'done' : ''}`, 'data-task': t.id },
    onToggle ? h('label', { class: 'check', for: id },
      h('input', { type: 'checkbox', id, checked: t.done, disabled: readOnly ? true : null, 'aria-label': `完成「${s?.name || ''}・${t.title}」`, onChange: (e) => onToggle(t, e.target.checked) }),
      h('span', { class: 'box', 'aria-hidden': 'true' })) : null,
    h('span', { class: 'bar', style: { background: s?.color || '#999' } }),
    h('div', { class: 'info' },
      h('b', null, `${s?.name || '（已刪除科目）'}・${t.title}`, t.type === 'review' ? h('span', { class: 'badge-review', 'aria-hidden': t.title.includes(REVIEW_TITLE) ? 'true' : null }, '總複習') : null, t.optional ? h('span', { class: 'badge-opt' }, '選讀') : null),
      h('span', { class: 'sub' }, sub ?? (t.source === 'manual' ? '手動新增' : ''))),
    h('span', { class: 'mins' }, `${t.minutes} 分鐘`),
    onEdit && !readOnly ? h('button', { class: 'btn btn-icon', 'aria-label': `編輯「${t.title}」`, onClick: () => onEdit(t) }, icon('edit', 18)) : null);
}

/* ---------------- 當日側欄 ---------------- */
/** opts: { date, tasks, subjects, settings, exceptions, onEdit, onAdd, onToggle, readOnly, extra } */
export function dayPanel(opts) {
  const { date, subjects, settings, exceptions = {} } = opts;
  const list = opts.tasks.filter((t) => t.date === date);
  const used = list.reduce((a, t) => a + t.minutes, 0);
  const avail = hoursOn(date, settings, exceptions);
  return h('aside', { class: 'card side-panel', 'aria-label': `${mdw(date)} 的任務` },
    h('div', { class: 'row between' }, h('h2', null, mdw(date)), h('span', { class: 'muted small' }, `${fmtHr(used)}／${avail} 小時`)),
    list.length ? list.map((t) => {
      const s = subjects[t.subjectId];
      const id = `side-${t.id}`;
      return h('div', { class: 'side-task' },
        opts.onToggle ? h('label', { class: 'check', for: id }, h('input', { type: 'checkbox', id, checked: t.done, disabled: opts.readOnly ? true : null, 'aria-label': `完成「${t.title}」`, onChange: (e) => opts.onToggle(t, e.target.checked) }), h('span', { class: 'box' })) : null,
        h('span', { class: 'bar', style: { background: s?.color } }),
        h('div', { class: 'grow col', style: { gap: '0' } },
          h('b', { style: { textDecoration: t.done ? 'line-through' : 'none' } }, `${s?.name || ''}・${t.title}`, t.optional ? h('span', { class: 'badge-opt' }, '選讀') : null),
          h('span', { class: 'muted small' }, `${t.minutes} 分鐘${t.type === 'review' ? '・總複習' : ''}`)),
        opts.readOnly ? null : h('button', { class: 'btn btn-icon', 'aria-label': `編輯「${t.title}」`, onClick: () => opts.onEdit(t) }, icon('edit', 18)));
    }) : h('p', { class: 'muted small' }, '這天沒有任務。'),
    opts.readOnly ? null : h('button', { class: 'dashed-btn', onClick: () => opts.onAdd(date) }, icon('plus', 18), '手動新增任務'),
    opts.extra || null,
    opts.readOnly ? null : h('p', { class: 'hint' }, '拖曳月曆上的任務可以改日期；點鉛筆可修改時長或刪除。'));
}

/* ---------------- 任務對話框 ---------------- */
/**
 * 編輯（task 有值）或新增（task 為 null）
 * 回傳 { action:'save', data } | { action:'delete' } | null
 */
export async function taskDialog({ task, subjects, date, minDate, maxDate }) {
  const isNew = !task;
  const subjList = Object.values(subjects);
  const f = {
    subjectId: task?.subjectId || subjList[0]?.id,
    title: task?.title || '',
    date: task?.date || date,
    minutes: task?.minutes || 60,
  };
  const errEl = h('p', { class: 'err', role: 'alert' });
  const subjSel = h('select', { class: 'select', id: 'td-subj', disabled: isNew ? null : true },
    subjList.map((s) => h('option', { value: s.id, selected: s.id === f.subjectId ? true : null }, s.name)));
  const titleIn = h('input', { class: 'input', id: 'td-title', value: f.title, maxlength: '80', placeholder: '例：第 3 章 練習題' });
  const dateIn = h('input', { class: 'input', id: 'td-date', type: 'date', value: f.date, min: minDate || null, max: maxDate || null });
  const minIn = h('input', { class: 'input', id: 'td-min', type: 'number', min: '5', max: '600', step: '5', value: f.minutes, inputmode: 'numeric' });
  let result = null;
  const body = h('div', { class: 'col' },
    h('div', { class: 'field' }, h('label', { for: 'td-subj' }, '科目'), subjSel),
    h('div', { class: 'field' }, h('label', { for: 'td-title' }, '任務名稱'), titleIn),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', { for: 'td-date' }, '日期'), dateIn),
      h('div', { class: 'field' }, h('label', { for: 'td-min' }, '時長（分鐘）'), minIn)),
    errEl);
  const validate = () => {
    const title = titleIn.value.trim();
    const minutes = Number(minIn.value);
    if (!title) return '請輸入任務名稱';
    if (!isDateStr(dateIn.value)) return '請選擇日期';
    if (minDate && dateIn.value < minDate) return `日期不能早於 ${md(minDate)}`;
    if (maxDate && dateIn.value > maxDate) return `日期不能晚於 ${md(maxDate)}`;
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 600) return '時長要是 5～600 的整數分鐘';
    return null;
  };
  const actions = [];
  if (!isNew) actions.push({ label: '刪除', kind: 'btn-ghost', value: 'delete', onClick: () => { result = { action: 'delete' }; } });
  actions.push({ label: '取消', kind: 'btn-soft', value: 'cancel' });
  actions.push({
    label: isNew ? '新增' : '儲存', kind: 'btn-primary', value: 'save',
    onClick: () => {
      const e = validate();
      if (e) { errEl.textContent = e; return false; }
      result = { action: 'save', data: { subjectId: subjSel.value, title: titleIn.value.trim(), date: dateIn.value, minutes: Number(minIn.value) } };
      return true;
    },
  });
  const v = await modal({ title: isNew ? '手動新增任務' : '編輯任務', body, actions });
  if (v === 'delete') return result;
  return v === 'save' ? result : null;
}

/* ---------------- AI 等待畫面 ---------------- */
/**
 * 顯示鴨子划水＋等待秒數；fn(onStatus) 失敗時顯示原因與「再試一次」
 * 回傳結果；使用者取消回傳 null
 */
export function runWithWaiting(title, fn) {
  return new Promise((resolve) => {
    const secs = h('div', { class: 'secs', 'aria-live': 'off' }, '0');
    const status = h('p', { class: 'muted small', 'aria-live': 'polite' }, '準備中…');
    const pond = h('div', { class: 'pond' }, h('div', { class: 'paddle', style: { position: 'absolute', left: '50%', top: '18px', marginLeft: '-55px' } }, duck('swim', 110)));
    const content = h('div', { class: 'waiting' }, pond, h('h2', { id: 'wait-title' }, title), secs, status,
      h('p', { class: 'hint' }, '每個模型最多等 30 秒，太久會自動換下一個模型。'));
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wait-title' }, content);
    const overlay = h('div', { class: 'overlay', 'data-waiting': '1' }, box);
    document.body.append(overlay);
    let start = Date.now();
    let timer = setInterval(() => { secs.textContent = String(Math.floor((Date.now() - start) / 1000)); }, 250);
    const attempt = async () => {
      start = Date.now();
      try {
        const r = await fn(({ model, attempt: n }) => { status.textContent = `正在請 AI 排程（${model}${n > 1 ? `，第 ${n} 次嘗試` : ''}）`; });
        clearInterval(timer); overlay.remove(); resolve(r);
      } catch (e) {
        clearInterval(timer);
        if (e.code === 'empty') {
          // 沒有資料不是錯誤：不顯示錯誤樣式與「再試一次」
          content.replaceChildren(
            duck('normal', 96),
            h('h2', { id: 'wait-title' }, '沒有資料'),
            h('p', null, e.message || '目前沒有可以分析的資料。'),
            h('div', { class: 'actions row', style: { justifyContent: 'center' } },
              h('button', { class: 'btn btn-primary', onClick: () => { overlay.remove(); resolve(null); } }, '知道了')));
          content.querySelector('.btn-primary')?.focus();
          return;
        }
        const detail = errorDetail(e);
        content.replaceChildren(
          duck('behind', 96),
          h('h2', { id: 'wait-title' }, '這次沒有成功'),
          h('p', null, e.message || '發生未知錯誤'),
          detail ? h('div', { class: 'err-box' }, h('b', null, '技術細節'), h('pre', null, detail)) : null,
          h('p', { class: 'hint' }, '你填的資料都還在；也可以先關掉，到計畫頁手動新增任務。'),
          h('div', { class: 'actions row', style: { justifyContent: 'center' } },
            h('button', { class: 'btn btn-ghost', onClick: () => { overlay.remove(); resolve(null); } }, '取消'),
            h('button', { class: 'btn btn-primary', onClick: () => { content.replaceChildren(pond, h('h2', { id: 'wait-title' }, title), secs, status); secs.textContent = '0'; timer = setInterval(() => { secs.textContent = String(Math.floor((Date.now() - start) / 1000)); }, 250); attempt(); } }, icon('refresh', 18), '再試一次')));
        content.querySelector('.btn-primary')?.focus();
      }
    };
    attempt();
  });
}

export function showError(e, prefix = '操作失敗') {
  toast(`${prefix}：${e?.message || e}`, 'err');
  console.error(e);
}

export { REVIEW_TITLE };
