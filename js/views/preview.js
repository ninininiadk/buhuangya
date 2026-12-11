// 計畫預覽（FR-05）：摘要卡、清單／月曆、當日側欄（編輯／刪除／新增）、重新產生、採用計畫
import { h, icon, toast, confirmDialog, duck } from '../ui.js';
import { todayStr, addDays } from '../clock.js';
import { summaryCard, calendar, taskList, dayPanel, taskDialog, runWithWaiting, showError } from '../components.js';
import { loadDraft, saveDraft, clearDraft, generateDraft, resummarize } from '../planner.js';
import { createPlan, saveProfile, settings, state, cache } from '../store.js';

let view = 'calendar';
let selected = null;
let skipGuard = false;

export default {
  title: '計畫預覽',
  nav: 'plans',
  canLeave: async () => {
    const d = loadDraft();
    if (skipGuard || !d || d.adopted) { skipGuard = false; return true; }
    const ok = await confirmDialog('還沒採用這份計畫', '離開後這份 AI 排程不會儲存。確定要離開嗎？（填好的科目資料會保留）', { ok: '離開', cancel: '留下來' });
    if (ok) clearDraft();
    return ok;
  },
  blockUnload: () => { const d = loadDraft(); return !!d && !d.adopted; },
  render(ctx) {
    skipGuard = false;
    const root = h('div', { class: 'page' });
    const draw = () => {
      const draft = loadDraft();
      if (!draft) {
        root.replaceChildren(h('section', { class: 'card empty' }, duck('normal', 80), h('p', null, '目前沒有待預覽的計畫'), h('a', { class: 'btn btn-primary', href: '#/create' }, '新增考試計畫')));
        return;
      }
      root.replaceChildren(...content(draft, ctx, draw));
    };
    draw();
    return root;
  },
};

function content(draft, ctx, draw) {
  const subjects = Object.fromEntries(draft.form.subjects.map((s) => [s.id, s]));
  const today = todayStr();
  const start = addDays(today, 1);
  const lastExam = draft.form.subjects.reduce((m, s) => (s.examDate > m ? s.examDate : m), start);
  const st = { ...settings(), weeklyHours: draft.weeklyHours || settings().weeklyHours };
  if (!selected || selected < start || selected > lastExam) selected = draft.tasks[0]?.date || start;

  const persist = () => { draft.summary = resummarize(draft); saveDraft(draft); draw(); };
  const maxFor = (sid) => addDays(subjects[sid]?.examDate || lastExam, -1);
  const onMove = (t, d) => {
    if (d < start || d > maxFor(t.subjectId)) { toast(`「${t.title}」要排在 ${start.slice(5)}～考前一天之間`, 'err'); return; }
    draft.tasks.find((x) => x.id === t.id).date = d;
    selected = d;
    persist();
  };
  const onEdit = async (t) => {
    const r = await taskDialog({ task: t, subjects, minDate: start, maxDate: maxFor(t.subjectId) });
    if (!r) return;
    if (r.action === 'delete') draft.tasks = draft.tasks.filter((x) => x.id !== t.id);
    else Object.assign(draft.tasks.find((x) => x.id === t.id), { title: r.data.title, date: r.data.date, minutes: r.data.minutes });
    persist();
  };
  const onAdd = async (date) => {
    const r = await taskDialog({ task: null, subjects, date, minDate: start, maxDate: addDays(lastExam, -1) });
    if (!r) return;
    if (r.data.date > maxFor(r.data.subjectId)) { toast('日期要在該科考試日之前', 'err'); return; }
    draft.tasks.push({ id: `tmp-m${Date.now()}`, ...r.data, type: 'study', optional: false, source: 'manual' });
    draft.tasks.sort((a, b) => a.date.localeCompare(b.date));
    selected = r.data.date;
    persist();
  };

  const regenerate = async (opts = {}) => {
    const form = opts.form || draft.form;
    const next = await runWithWaiting('不慌鴨重新排一次', (onStatus) => generateDraft(form, {
      onStatus, optionalMap: opts.optionalMap ?? draft.optionalMap, weeklyHours: opts.weeklyHours ?? draft.weeklyHours,
    }));
    if (!next) return;
    saveDraft(next);
    if (next.feasible) toast(opts.fromSuggestion ? '重算完成，這次排得下了！' : '已重新產生', 'ok');
    draw();
  };
  const applySuggestion = (sg) => {
    if (sg.type === 'moreTime') return regenerate({ weeklyHours: sg.weeklyHours, fromSuggestion: true });
    if (sg.type === 'optional') return regenerate({ optionalMap: sg.optionalMap, fromSuggestion: true });
    if (sg.type === 'lowerWeight') {
      const form = { ...draft.form, subjects: draft.form.subjects.map((s) => (s.id === sg.subjectId ? { ...s, feel: sg.feel } : s)) };
      // 同步寫回新增計畫表單，按「回去修改」時看到的是調整後的評估
      const cf = cache.get('createForm');
      if (cf?.subjects) cache.set('createForm', { ...cf, subjects: cf.subjects.map((s) => (s.id === sg.subjectId ? { ...s, feel: sg.feel } : s)) });
      return regenerate({ form, fromSuggestion: true });
    }
    return null;
  };
  const adopt = async (btn) => {
    btn.disabled = true;
    try {
      await createPlan({ name: draft.form.name, subjects: draft.form.subjects }, draft.tasks);
      if (draft.weeklyHours) await saveProfile({ weeklyHours: draft.weeklyHours });
      draft.adopted = true;
      clearDraft();
      cache.del('createForm');
      toast('計畫已採用！今天開始不慌呀～', 'ok');
      skipGuard = true;
      ctx.go('#/home');
    } catch (e) { btn.disabled = false; showError(e, '採用失敗'); }
  };

  const adoptBtn = h('button', { class: 'btn btn-primary', id: 'btn-adopt', disabled: draft.feasible ? null : true, onClick: (e) => adopt(e.currentTarget) }, '採用計畫');
  const head = h('header', { class: 'page-head' },
    h('div', { class: 'title' }, h('span', null, h('span', { class: 'tag-ai' }, 'AI 建議・確認後才會儲存')), h('h1', null, draft.form.name)),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn btn-text', href: '#/create', onClick: () => { skipGuard = true; } }, icon('back', 16), '回去修改'),
      draft.feasible ? h('button', { class: 'btn btn-ghost', id: 'btn-regen', onClick: () => regenerate() }, icon('refresh', 18), '重新產生') : null,
      adoptBtn));

  const parts = [head, summaryCard(draft.summary)];

  if (!draft.feasible) {
    parts.push(h('section', { class: 'card', id: 'suggestions', 'aria-labelledby': 'sg-h', style: { borderLeft: '6px solid var(--late)' } },
      h('div', { class: 'row wrap', style: { marginBottom: '12px' } }, duck('behind', 64), h('div', { class: 'col grow', style: { gap: '4px' } },
        h('h2', { id: 'sg-h' }, '時間不夠排，來不及讀完全部'),
        h('p', { class: 'muted small' }, `照目前的可讀時間，還差約 ${Math.round(draft.summary.shortfall / 6) / 10} 小時。不慌鴨不會硬塞，選一個調整方式後重新計算：`))),
      draft.suggestions.length ? h('div', { class: 'col' }, draft.suggestions.map((sg) => h('div', { class: 'side-task', 'data-suggestion': sg.type },
        h('div', { class: 'grow col', style: { gap: '2px' } }, h('b', null, sg.label), h('span', { class: 'small muted' }, sg.detail),
          h('span', { class: `pace ${sg.feasible ? 'pace-ok' : 'pace-tight'}`, style: { alignSelf: 'flex-start' } }, sg.feasible ? '選這個就排得下' : '可改善，但仍不夠')),
        h('button', { class: 'btn btn-dark btn-sm', onClick: () => applySuggestion(sg) }, '選這個並重算'))))
        : h('p', { class: 'small' }, '找不到單一調整就能排下的方式，建議延後部分科目或回去減少章節。'),
      h('p', { class: 'hint', style: { marginTop: '10px' } }, '也可以「回去修改」直接調整章節或每章分鐘。下方是目前排得下的部分。')));
  } else if (draft.note) {
    parts.push(h('div', { class: 'banner' }, h('span', { class: 'tag-ai' }, 'AI 建議'), h('span', { class: 'grow small' }, draft.note), draft.model ? h('span', { class: 'xs muted' }, draft.model) : null));
  }

  const toggle = h('div', { class: 'seg', role: 'group', 'aria-label': '檢視方式' },
    [['list', '清單'], ['calendar', '月曆']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(view === v), onClick: () => { view = v; draw(); } }, l)));
  const body = view === 'calendar'
    ? calendar({ tasks: draft.tasks, subjects, from: start, to: lastExam, selected, onSelect: (d) => { selected = d; draw(); }, onMove, exceptions: state.exceptions, today })
    : taskList({ tasks: draft.tasks, subjects, onEdit });
  parts.push(h('div', { class: 'grid-cal' },
    h('section', { class: 'card sand col' }, h('div', { class: 'row between wrap' }, toggle, h('span', { class: 'small muted' }, `${draft.tasks.length} 項任務`)), body),
    dayPanel({ date: selected, tasks: draft.tasks, subjects, settings: st, exceptions: state.exceptions, onEdit, onAdd })));
  return parts;
}
