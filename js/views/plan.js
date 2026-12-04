// 計畫詳情（FR-06／FR-03／FR-11／FR-14）：清單與月曆、任務編輯、科目管理、重新排程剩下的任務、刪除計畫
import { h, icon, toast, confirmDialog, modal, duck, pct, paceTag } from '../ui.js';
import { todayStr, addDays, md, diffDays } from '../clock.js';
import { completion, paceBySubject, hoursOn } from '../scheduler.js';
import { calendar, taskList, dayPanel, taskDialog, runWithWaiting, showError } from '../components.js';
import {
  state, planById, tasksOf, settings, activeTasks, activeSubjects, toggleTask, updateTask, addTask, deleteTask,
  deletePlan, updatePlan, applyReplan, setException, refreshStreak,
} from '../store.js';
import { proposeReplan, markNeedsReplan, needsReplan, clearNeedsReplan } from '../planner.js';
import { subjectEditor, subjectErrors, blankSubject } from './create.js';

const ui = {}; // planId → { view, selected }

export default {
  title: (ctx) => planById(ctx.route.param)?.name || '計畫',
  nav: 'plans',
  live: true,
  render(ctx) {
    const plan = planById(ctx.route.param);
    if (!plan) return h('div', { class: 'page' }, h('section', { class: 'card empty' }, duck('behind', 80), h('p', null, '找不到這份計畫，可能已經刪除了。'), h('a', { class: 'btn btn-primary', href: '#/plans' }, '回計畫列表')));
    const u = (ui[plan.id] ||= { view: 'calendar', selected: null });
    const today = todayStr();
    const readOnly = plan.status === 'done';
    const tasks = tasksOf(plan.id).map((t) => ({ ...t, planId: plan.id }));
    const subjects = Object.fromEntries(plan.subjects.map((s) => [s.id, s]));
    const lastExam = plan.subjects.reduce((m, s) => (s.examDate > m ? s.examDate : m), today);
    const firstDate = tasks.length ? tasks[0].date : today;
    const from = readOnly ? firstDate : (firstDate < today ? firstDate : today);
    const to = readOnly ? lastExam : (lastExam > today ? lastExam : today);
    if (!u.selected || u.selected < from || u.selected > to) u.selected = readOnly ? from : (today >= from && today <= to ? today : from);
    const st = settings();
    const pace = readOnly ? {} : paceBySubject({ subjects: activeSubjects(), tasks: activeTasks(), today, settings: st, exceptions: state.exceptions });
    const rerender = ctx.rerender;

    const maxFor = (sid) => addDays(subjects[sid]?.examDate || lastExam, -1);
    const onToggle = async (t, done) => { try { await toggleTask(t, done); refreshStreak(); } catch (e) { showError(e, '更新失敗'); } };
    const onMove = async (t, d) => {
      if (d > maxFor(t.subjectId)) { toast('要排在考試日之前', 'err'); return; }
      u.selected = d;
      try { await updateTask(t, { date: d }); toast(`已移到 ${md(d)}`); } catch (e) { showError(e, '更新失敗'); }
    };
    const onEdit = async (t) => {
      const r = await taskDialog({ task: t, subjects, maxDate: maxFor(t.subjectId) });
      if (!r) return;
      try {
        if (r.action === 'delete') {
          if (!(await confirmDialog('刪除任務', `確定要刪除「${t.title}」嗎？`, { ok: '刪除', danger: true }))) return;
          await deleteTask(t); toast('已刪除任務');
        } else { await updateTask(t, { title: r.data.title, date: r.data.date, minutes: r.data.minutes }); toast('已儲存'); }
      } catch (e) { showError(e, '儲存失敗'); }
    };
    const onAdd = async (date) => {
      const r = await taskDialog({ task: null, subjects, date, minDate: today, maxDate: addDays(lastExam, -1) });
      if (!r) return;
      if (r.data.date > maxFor(r.data.subjectId)) { toast('日期要在該科考試日之前', 'err'); return; }
      try { await addTask(plan.id, { ...r.data, type: 'study' }); u.selected = r.data.date; toast('已新增任務'); } catch (e) { showError(e, '新增失敗'); }
    };
    const replan = async () => {
      const r = await runWithWaiting('不慌鴨重新排程中', (onStatus) => proposeReplan('replan', { planIds: [plan.id], onStatus }));
      if (r) ctx.go('#/reschedule');
    };
    const removePlan = async () => {
      if (!(await confirmDialog('刪除計畫', `確定要刪除「${plan.name}」嗎？計畫裡的 ${tasks.length} 項任務會一起刪除。`, { ok: '繼續', danger: true }))) return;
      if (!(await confirmDialog('再確認一次', '刪除後無法復原，真的要刪除嗎？', { ok: '刪除計畫', danger: true }))) return;
      try { await deletePlan(plan.id); clearNeedsReplan(plan.id); toast('已刪除計畫'); ctx.go('#/plans'); } catch (e) { showError(e, '刪除失敗'); }
    };

    // FR-14 特定日期例外（加分）
    const exceptionCtl = (!readOnly && u.selected >= today) ? (() => {
      const cur = state.exceptions[u.selected];
      const def = hoursOn(u.selected, st, {});
      const sel = h('select', { class: 'select', id: 'ex-hours', onChange: async (e) => {
        const v = e.target.value;
        try {
          await setException(u.selected, v === 'default' ? null : Number(v));
          markNeedsReplan(plan.id);
          toast(v === 'default' ? '已恢復預設時數' : '已設定這天的可讀時數，之後排程與來得及判斷會使用新時數');
        } catch (err) { showError(err, '設定失敗'); }
      } },
      h('option', { value: 'default', selected: cur == null ? true : null }, `預設（${def} 小時）`),
      h('option', { value: '0', selected: cur === 0 ? true : null }, '這天不讀（0 小時）'),
      Array.from({ length: 24 }, (_, i) => (i + 1) / 2).map((x) => h('option', { value: String(x), selected: cur === x ? true : null }, `${x} 小時`)));
      return h('div', { class: 'field', style: { borderTop: '1px solid var(--line)', paddingTop: '12px' } }, h('label', { for: 'ex-hours' }, '這天的可讀時數（特定日期例外）'), sel,
        h('span', { class: 'hint' }, '只影響這一天；改完可按「重新排程剩下的任務」套用。'));
    })() : null;

    const flagged = !readOnly && needsReplan(plan.id);
    const overall = completion(tasks);

    const toggle = h('div', { class: 'seg', role: 'group', 'aria-label': '檢視方式' },
      [['list', '清單'], ['calendar', '月曆']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(u.view === v), onClick: () => { u.view = v; rerender(); } }, l)));

    return h('div', { class: 'page' },
      h('header', { class: 'page-head' },
        h('div', { class: 'row' }, h('a', { class: 'btn btn-icon', href: '#/plans', 'aria-label': '返回計畫列表' }, icon('back')),
          h('div', { class: 'title' }, h('span', null, h('span', { class: `pace ${readOnly ? 'pace-tight' : 'pace-ok'}` }, readOnly ? '已結束・唯讀' : '進行中')), h('h1', null, plan.name))),
        h('div', { class: 'row wrap' },
          readOnly ? null : h('button', { class: 'btn btn-ghost', id: 'btn-subjects', onClick: () => manageSubjects(plan, tasks) }, icon('book', 18), '科目管理'),
          readOnly ? null : h('button', { class: 'btn btn-soft', id: 'btn-replan', onClick: replan }, icon('refresh', 18), '重新排程剩下的任務'),
          h('button', { class: 'btn btn-text', id: 'btn-del-plan', onClick: removePlan }, icon('trash', 16), '刪除計畫'))),
      flagged ? h('div', { class: 'banner', id: 'replan-banner', role: 'status' }, icon('info'), h('span', { class: 'grow' }, h('b', null, '計畫有變動。'), '要依新的科目、考試日或時數重新排程剩下的任務嗎？已完成的任務會保留。'),
        h('button', { class: 'btn btn-dark btn-sm', onClick: replan }, '重新排程剩下的任務'),
        h('button', { class: 'btn btn-icon', 'aria-label': '先不要', onClick: () => { clearNeedsReplan(plan.id); rerender(); } }, icon('x', 18))) : null,
      h('section', { class: 'card', 'aria-label': '各科進度' },
        h('div', { class: 'card-head' }, h('h2', null, '各科進度'), h('span', { class: 'muted small' }, `整體完成 ${pct(overall)}・${tasks.length} 項任務`)),
        h('div', { class: 'plan-grid', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '16px' } }, plan.subjects.map((s) => {
          const mine = tasks.filter((t) => t.subjectId === s.id);
          const c = completion(mine);
          const days = diffDays(s.examDate, today);
          const p = pace[`${plan.id}:${s.id}`];
          return h('div', { class: 'col', style: { gap: '8px', background: 'var(--cream)', borderRadius: '18px', padding: '14px 16px' } },
            h('div', { class: 'row between' }, h('b', null, h('span', { class: 'dot', style: { background: s.color, marginRight: '6px' } }), s.name), paceTag(p?.level)),
            h('span', { class: 'small muted' }, `${md(s.examDate)} 考試・${days > 0 ? `還有 ${days} 天` : days === 0 ? '今天考試' : '已考完'}`),
            h('div', { class: 'progress' }, h('i', { style: { width: pct(c), background: s.color } })),
            h('span', { class: 'small' }, `完成 ${pct(c)}（${mine.filter((t) => t.done).length}／${mine.length} 項）`));
        }))),
      h('div', { class: 'grid-cal' },
        h('section', { class: 'card sand col' },
          h('div', { class: 'row between wrap' }, toggle, readOnly ? h('span', { class: 'small muted' }, '已結束的計畫只能查看') : null),
          u.view === 'calendar'
            ? calendar({ tasks, subjects, from, to, selected: u.selected, onSelect: (d) => { u.selected = d; rerender(); }, onMove, readOnly, exceptions: state.exceptions, today })
            : taskList({ tasks, subjects, onEdit, readOnly })),
        dayPanel({ date: u.selected, tasks, subjects, settings: st, exceptions: state.exceptions, onEdit, onAdd, onToggle: readOnly ? null : onToggle, readOnly, extra: exceptionCtl })));
  },
};

/* ---------------- 科目管理（採用後新增科目、改考試日或章節） ---------------- */
async function manageSubjects(plan, tasks) {
  const today = todayStr();
  const working = plan.subjects.map((s) => ({ ...s, chapters: [...s.chapters] }));
  const removed = [];
  let showAll = false;
  const list = h('div', { class: 'col', style: { gap: '14px' } });
  const err = h('p', { class: 'err', role: 'alert' });
  const addBtn = h('button', { class: 'dashed-btn', type: 'button', onClick: () => {
    if (working.length >= 6) { toast('每份計畫最多 6 科', 'err'); return; }
    working.push(blankSubject(working.length, working.map((x) => x.color)));
    draw();
  } }, icon('plus', 18), '新增科目');
  function draw() {
    list.replaceChildren(...working.map((s, i) => {
      if (s.examDate <= today && plan.subjects.some((x) => x.id === s.id)) {
        return h('div', { class: 'side-task' }, h('span', { class: 'bar', style: { background: s.color } }), h('div', { class: 'grow' }, h('b', null, s.name), h('div', { class: 'small muted' }, `${md(s.examDate)} 已考完，不能再修改`)));
      }
      return subjectEditor({
        subject: s, index: i, canRemove: working.length > 1, showAll: () => showAll, onChange: () => {},
        onRemove: async () => {
          const n = tasks.filter((t) => t.subjectId === s.id).length;
          if (n && !(await confirmDialog('移除科目', `「${s.name || '這科'}」的 ${n} 項任務會一起刪除，確定嗎？`, { ok: '移除', danger: true }))) return;
          working.splice(i, 1);
          if (plan.subjects.some((x) => x.id === s.id)) removed.push(s.id);
          draw();
        },
      }).el;
    }));
    addBtn.disabled = working.length >= 6;
  }
  draw();
  const v = await modal({
    title: '科目管理', wide: true,
    body: h('div', { class: 'col' }, h('p', { class: 'muted small' }, '可以新增科目、修改考試日期或章節。儲存後可按「重新排程剩下的任務」，已完成任務會保留。'), list, addBtn, err),
    actions: [{ label: '取消', value: null, kind: 'btn-ghost' }, {
      label: '儲存', value: 'save', kind: 'btn-primary',
      onClick: () => {
        showAll = true;
        const bad = working.filter((s) => !(s.examDate <= today && plan.subjects.some((x) => x.id === s.id))).find((s) => Object.keys(subjectErrors(s)).length);
        if (bad) { draw(); err.textContent = `請完成「${bad.name || '新科目'}」的必填欄位`; return false; }
        return true;
      },
    }],
  });
  if (v !== 'save') return;
  try {
    const cleaned = working.map((s) => ({ ...s, name: s.name.trim(), minutesPerChapter: Number(s.minutesPerChapter) }));
    await updatePlan(plan.id, { subjects: cleaned });
    const delTasks = tasks.filter((t) => removed.includes(t.subjectId));
    if (delTasks.length) await applyReplan({ changes: [], adds: [], deletes: delTasks });
    const changed = JSON.stringify(cleaned.map((s) => [s.id, s.examDate, s.chapters, s.feel, s.minutesPerChapter])) !== JSON.stringify(plan.subjects.map((s) => [s.id, s.examDate, s.chapters, s.feel, s.minutesPerChapter]));
    if (changed) markNeedsReplan(plan.id);
    toast('科目已更新', 'ok');
  } catch (e) { showError(e, '儲存失敗'); }
}
