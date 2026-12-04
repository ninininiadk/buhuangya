// 建立計畫（FR-03／FR-13）：計畫名稱、科目卡、排程規則說明、「幫我排計畫」
import { h, icon, modal, toast } from '../ui.js';
import { todayStr, addDays, isDateStr } from '../clock.js';
import { FEEL_LABEL, FEEL_WEIGHT, SUBJECT_COLORS } from '../scheduler.js';
import { cache, settings } from '../store.js';
import { runWithWaiting } from '../components.js';
import { generateDraft, saveDraft } from '../planner.js';
import * as ai from '../ai.js';

let sid = 0;
export const newSubjectId = () => `s${Date.now().toString(36)}${(sid++).toString(36)}`;

export function blankSubject(index, used = []) {
  const color = SUBJECT_COLORS.find((c) => !used.includes(c)) || SUBJECT_COLORS[index % SUBJECT_COLORS.length];
  return { id: newSubjectId(), name: '', examDate: '', chapters: [], feel: 'normal', minutesPerChapter: 60, color };
}

/** 檢查單一科目，回傳 { field: 錯誤訊息 } */
export function subjectErrors(s, today = todayStr()) {
  const e = {};
  if (!s.name.trim()) e.name = '請輸入科目名稱';
  else if (s.name.trim().length > 20) e.name = '科目名稱最多 20 字';
  if (!isDateStr(s.examDate)) e.examDate = '請選擇考試日期';
  else if (s.examDate <= today) e.examDate = '考試日期要在今天之後';
  if (!s.chapters.length) e.chapters = '至少要有 1 個章節';
  else if (s.chapters.length > 20) e.chapters = '章節最多 20 項';
  const m = Number(s.minutesPerChapter);
  if (!Number.isInteger(m) || m < 15 || m > 240) e.minutes = '每章分鐘要介於 15～240';
  return e;
}

/**
 * 科目卡編輯元件（建立計畫與計畫詳情共用）
 * opts: { subject, index, onChange, onRemove, canRemove, lockExamBefore }
 */
export function subjectEditor(opts) {
  const s = opts.subject;
  const touched = new Set();
  const ids = (k) => `${s.id}-${k}`;
  const errs = {};
  const errEl = (k) => (errs[k] = h('p', { class: 'err', id: ids(`${k}-err`) }));

  const nameIn = h('input', { class: 'input', id: ids('name'), value: s.name, maxlength: '20', placeholder: '例：統計學', 'aria-describedby': ids('name-err'),
    onInput: (e) => { s.name = e.target.value; changed(); }, onBlur: () => { touched.add('name'); paint(); } });
  const dateIn = h('input', { class: 'input', id: ids('date'), type: 'date', value: s.examDate, min: addDays(todayStr(), 1), 'aria-describedby': ids('examDate-err'),
    onInput: (e) => { s.examDate = e.target.value; touched.add('examDate'); changed(); }, onBlur: () => { touched.add('examDate'); paint(); } });
  const minIn = h('input', { class: 'input', id: ids('min'), type: 'number', min: '15', max: '240', step: '5', value: s.minutesPerChapter, inputmode: 'numeric', 'aria-describedby': ids('minutes-err'),
    onInput: (e) => { s.minutesPerChapter = Number(e.target.value); touched.add('minutes'); changed(); } });
  const chips = h('div', { class: 'chips', 'aria-live': 'polite' });
  const chIn = h('input', { class: 'input grow', id: ids('ch'), maxlength: '40', placeholder: '輸入章節名稱後按 Enter（例：第 1 章 敘述統計）', 'aria-describedby': ids('chapters-err'),
    onKeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addChapter(); } } });
  const feelSeg = h('div', { class: 'seg', role: 'group', 'aria-label': '個人評估' });
  const perLabel = h('span', { class: 'hint' });
  const totalLabel = h('span', { class: 'hint' });

  function addChapter(text = chIn.value) {
    const parts = String(text).split(/\n/).map((x) => x.trim()).filter(Boolean);
    for (const p of parts) {
      if (s.chapters.length >= 20) { toast('每科最多 20 個章節', 'err'); break; }
      s.chapters.push(p.slice(0, 40));
    }
    chIn.value = '';
    touched.add('chapters');
    renderChips();
    changed();
  }
  function renderChips() {
    chips.replaceChildren(...s.chapters.map((c, i) => h('span', { class: 'chip' }, h('span', null, c),
      h('button', { type: 'button', 'aria-label': `刪除章節「${c}」`, onClick: () => { s.chapters.splice(i, 1); renderChips(); changed(); } }, icon('x', 14)))));
  }
  function renderFeel() {
    feelSeg.replaceChildren(...['easy', 'normal', 'hard'].map((f) => h('button', {
      type: 'button', 'aria-pressed': String(s.feel === f), 'data-feel': f,
      onClick: () => { s.feel = f; renderFeel(); changed(); },
    }, `${FEEL_LABEL[f]} ×${FEEL_WEIGHT[f]}`)));
  }
  function paint() {
    const e = subjectErrors(s);
    for (const [k, el] of Object.entries(errs)) {
      const show = touched.has(k) || opts.showAll?.();
      el.textContent = show && e[k] ? e[k] : '';
    }
    const inv = (el, k) => el.setAttribute('aria-invalid', String(!!((touched.has(k) || opts.showAll?.()) && e[k])));
    inv(nameIn, 'name'); inv(dateIn, 'examDate'); inv(minIn, 'minutes'); inv(chIn, 'chapters');
    const per = Math.max(5, Math.round((s.minutesPerChapter * (FEEL_WEIGHT[s.feel] || 1)) / 5) * 5);
    perLabel.textContent = Number.isFinite(per) ? `實際每章約 ${per} 分鐘` : '';
    totalLabel.textContent = s.chapters.length && Number.isFinite(per) ? `共 ${s.chapters.length} 章，約 ${Math.round((per * s.chapters.length) / 6) / 10} 小時（另加總複習）` : '';
  }
  function changed() { paint(); opts.onChange?.(); }

  async function pasteNotice() {
    const ta = h('textarea', { class: 'textarea', id: 'notice-ta', maxlength: '2000', placeholder: '例：期末考範圍：第 1 章 敘述統計、第 2 章 機率、第 3 章 抽樣分配…', style: { minHeight: '140px' } });
    const resultBox = h('div', { class: 'col' });
    let found = [];
    const draw = () => resultBox.replaceChildren(
      found.length ? h('div', { class: 'row' }, h('span', { class: 'tag-ai' }, 'AI 建議'), h('span', { class: 'small muted' }, `找到 ${found.length} 個章節，可刪除或修改後加入`)) : null,
      h('div', { class: 'col', style: { gap: '8px' } }, found.map((c, i) => h('div', { class: 'row' },
        h('input', { class: 'input grow', value: c, maxlength: '40', 'aria-label': `章節 ${i + 1}`, onInput: (e) => { found[i] = e.target.value; } }),
        h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': '刪除', onClick: () => { found.splice(i, 1); draw(); } }, icon('trash', 18))))));
    const split = h('button', { class: 'btn btn-dark btn-sm', type: 'button', onClick: async () => {
      if (!ta.value.trim()) { toast('請先貼上公告文字', 'err'); return; }
      const r = await runWithWaiting('AI 正在拆章節', (onStatus) => ai.splitChapters(ta.value, { onStatus }));
      if (r) { found = r.chapters; draw(); }
    } }, icon('wand', 18), '幫我拆章節');
    const v = await modal({
      title: '貼上考試公告', wide: true,
      body: h('div', { class: 'col' }, h('label', { for: 'notice-ta', class: 'small' }, '把老師公告的考試範圍貼在這裡（最多 2000 字），AI 會拆成章節清單。'), ta, h('div', null, split), resultBox),
      actions: [{ label: '取消', value: null, kind: 'btn-ghost' }, { label: '加入章節', value: 'add', kind: 'btn-primary', onClick: () => { if (!found.filter((x) => x.trim()).length) { toast('還沒有章節可以加入', 'err'); return false; } return true; } }],
    });
    if (v === 'add') addChapter(found.filter((x) => x.trim()).join('\n'));
  }

  renderChips(); renderFeel(); paint();
  const el = h('section', { class: 'subject-card', 'data-subject-card': s.id, 'aria-label': `科目 ${opts.index + 1}` },
    h('span', { class: 'colorbar', style: { background: s.color } }),
    h('div', { class: 'row between' }, h('h3', null, `科目 ${opts.index + 1}`),
      opts.canRemove ? h('button', { class: 'btn btn-text btn-sm', type: 'button', onClick: opts.onRemove }, icon('trash', 16), '移除這科') : null),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', { for: ids('name') }, '科目名稱 *'), nameIn, errEl('name')),
      h('div', { class: 'field' }, h('label', { for: ids('date') }, '考試日期 *'), dateIn, errEl('examDate'))),
    h('div', { class: 'field' }, h('label', { for: ids('ch') }, `章節 *（${s.chapters.length}/20）`),
      h('div', { class: 'row wrap' }, chIn, h('button', { class: 'btn btn-soft btn-sm', type: 'button', onClick: () => addChapter() }, icon('plus', 16), '加入'),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onClick: pasteNotice }, icon('wand', 16), '貼上公告')),
      chips, errEl('chapters')),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('span', { class: 'label' }, '個人評估'), feelSeg, perLabel),
      h('div', { class: 'field' }, h('label', { for: ids('min') }, '每章基準分鐘'), minIn, errEl('minutes'), totalLabel)));
  // 章節數量標籤即時更新
  const lbl = el.querySelector(`label[for="${ids('ch')}"]`);
  const obs = new MutationObserver(() => { lbl.textContent = `章節 *（${s.chapters.length}/20）`; });
  obs.observe(chips, { childList: true });
  return { el, paint, touchAll: () => { ['name', 'examDate', 'chapters', 'minutes'].forEach((k) => touched.add(k)); paint(); } };
}

/* ---------------- 頁面 ---------------- */

function loadForm() {
  const d = cache.get('createForm');
  if (d) return d;
  return { name: '', subjects: [blankSubject(0)] };
}

export default {
  title: '新增考試計畫',
  nav: 'plans',
  render(ctx) {
    const form = loadForm();
    let showAll = false;
    const save = () => cache.set('createForm', form);
    const nameErr = h('p', { class: 'err', id: 'pn-err' });
    const nameIn = h('input', { class: 'input', id: 'plan-name', value: form.name, maxlength: '30', placeholder: '例：期末考計畫', 'aria-describedby': 'pn-err',
      onInput: (e) => { form.name = e.target.value; update(); } });
    const list = h('div', { class: 'col', style: { gap: '16px' } });
    const submit = h('button', { class: 'btn btn-primary', id: 'btn-generate', onClick: onSubmit }, icon('sparkle', 18), '幫我排計畫');
    const missing = h('p', { class: 'err', id: 'missing', 'aria-live': 'polite' });
    const addBtn = h('button', { class: 'dashed-btn', id: 'btn-add-subject', type: 'button', onClick: () => {
      if (form.subjects.length >= 6) return;
      form.subjects.push(blankSubject(form.subjects.length, form.subjects.map((x) => x.color)));
      drawSubjects();
      update();
      list.lastChild.querySelector('input')?.focus();
    } }, icon('plus', 18), '新增科目');
    let editors = [];

    function drawSubjects() {
      editors = form.subjects.map((s, i) => subjectEditor({
        subject: s, index: i, canRemove: form.subjects.length > 1, showAll: () => showAll,
        onChange: update,
        onRemove: () => { form.subjects.splice(i, 1); drawSubjects(); update(); },
      }));
      list.replaceChildren(...editors.map((e) => e.el));
    }
    function problems() {
      const out = [];
      if (!form.name.trim()) out.push('計畫名稱');
      form.subjects.forEach((s, i) => {
        const e = subjectErrors(s);
        const label = s.name.trim() || `科目 ${i + 1}`;
        if (e.name) out.push(`科目 ${i + 1} 的名稱`);
        if (e.examDate) out.push(`${label}的考試日期`);
        if (e.chapters) out.push(`${label}的章節`);
        if (e.minutes) out.push(`${label}的每章分鐘`);
      });
      return out;
    }
    function update() {
      save();
      const p = problems();
      submit.disabled = p.length > 0;
      submit.setAttribute('aria-disabled', String(p.length > 0));
      missing.textContent = p.length ? `還差：${p.slice(0, 4).join('、')}${p.length > 4 ? ` 等 ${p.length} 項` : ''}` : '';
      nameErr.textContent = (showAll || form.name) && !form.name.trim() ? '請輸入計畫名稱' : '';
      nameIn.setAttribute('aria-invalid', String(!!nameErr.textContent));
      addBtn.disabled = form.subjects.length >= 6;
      addBtn.lastChild.textContent = form.subjects.length >= 6 ? '最多 6 科' : '新增科目';
    }
    async function onSubmit() {
      showAll = true;
      editors.forEach((e) => e.touchAll());
      update();
      if (problems().length) return;
      const cleanForm = { name: form.name.trim(), subjects: form.subjects.map((s) => ({ ...s, name: s.name.trim(), minutesPerChapter: Number(s.minutesPerChapter) })) };
      const draft = await runWithWaiting('不慌鴨正在幫你排計畫', (onStatus) => generateDraft(cleanForm, { onStatus }));
      if (!draft) return;
      saveDraft(draft);
      ctx.go('#/preview');
    }
    drawSubjects();
    update();

    const s = settings();
    return h('div', { class: 'page' },
      h('header', { class: 'page-head' },
        h('div', { class: 'row' }, h('a', { class: 'btn btn-icon', href: '#/plans', 'aria-label': '返回計畫列表' }, icon('back')),
          h('div', { class: 'title' }, h('h1', null, '新增考試計畫'), h('span', { class: 'muted small' }, '填好科目後，AI 會幫你排到每一天')))),
      h('div', { class: 'grid-cal' },
        h('div', { class: 'col', style: { gap: '20px' } },
          h('section', { class: 'card' }, h('div', { class: 'field' }, h('label', { for: 'plan-name' }, '計畫名稱 *（最多 30 字）'), nameIn, nameErr)),
          list, addBtn),
        h('aside', { class: 'side-panel' },
          h('section', { class: 'card sand col' },
            h('h2', null, '排程規則'),
            h('ul', { class: 'small', style: { margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('li', null, '科目需求時間 = 章數 × 每章分鐘 × 評估權重（輕鬆 0.7／普通 1.0／吃力 1.5）'),
              h('li', null, '每天只排可讀時數的 80%，保留 20% 緩衝給落後時使用'),
              h('li', null, '每科考前一天排總複習；考試當天之後不排該科'),
              h('li', null, s.mode === 'focus' ? '目前偏好：一次專心讀一科（同一天只排一科）' : '目前偏好：交錯讀（每天最多 3 科，越接近考試比重越高）'),
              h('li', null, '時間不夠時不會硬塞，會提供調整建議')),
            h('a', { href: '#/settings', class: 'small' }, '修改每天可讀時數與偏好')),
          h('div', { class: 'col' }, submit, missing))));
  },
};
