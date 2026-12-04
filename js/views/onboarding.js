// 首次設定精靈（FR-02）：週一～週日可讀時數、排程偏好；略過 = 每天 2 小時
import { h, duck, toast } from '../ui.js';
import { DAY_KEYS, DAY_LABEL, defaultWeeklyHours } from '../scheduler.js';
import { finishOnboarding, state } from '../store.js';
import { showError } from '../components.js';

/** 每週時數輸入元件；get() 取得目前值，validate() 回傳錯誤訊息或 null */
export function hoursEditor(initial) {
  const inputs = {};
  const err = h('p', { class: 'err', role: 'alert' });
  const total = h('span', { class: 'muted small' });
  const calc = () => {
    const s = DAY_KEYS.reduce((a, k) => a + (Number(inputs[k].value) || 0), 0);
    total.textContent = `每週共 ${Math.round(s * 10) / 10} 小時（實際只排 80%，約 ${Math.round(s * 0.8 * 10) / 10} 小時）`;
  };
  const grid = h('div', { class: 'hours-grid' }, DAY_KEYS.map((k) => {
    const id = `hours-${k}`;
    inputs[k] = h('input', { class: 'input', id, type: 'number', min: '0', max: '12', step: '0.5', inputmode: 'decimal', value: initial?.[k] ?? 2, onInput: calc, style: { textAlign: 'center' } });
    return h('div', { class: 'field' }, h('label', { for: id, style: { textAlign: 'center' } }, DAY_LABEL[k]), inputs[k]);
  }));
  calc();
  const validate = () => {
    for (const k of DAY_KEYS) {
      inputs[k].removeAttribute('aria-invalid');
      const v = Number(inputs[k].value);
      if (inputs[k].value === '' || Number.isNaN(v) || v < 0 || v > 12 || Math.round(v * 2) !== v * 2) {
        inputs[k].setAttribute('aria-invalid', 'true');
        err.textContent = `${DAY_LABEL[k]}的時數要介於 0～12 小時，以 0.5 小時為單位`;
        inputs[k].focus();
        return err.textContent;
      }
    }
    err.textContent = '';
    return null;
  };
  return {
    el: h('div', { class: 'col' }, grid, h('div', { class: 'row between wrap' }, total, h('span', { class: 'hint' }, '0～12 小時，0.5 小時為單位')), err),
    get: () => Object.fromEntries(DAY_KEYS.map((k) => [k, Number(inputs[k].value)])),
    validate,
  };
}

export function modeEditor(initial = 'interleave') {
  let mode = initial;
  const btns = [['interleave', '交錯讀（每天最多 3 科）'], ['focus', '一次專心讀一科']].map(([v, label]) => h('button', {
    type: 'button', 'aria-pressed': String(v === mode), 'data-mode': v,
    onClick: () => { mode = v; btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode))); },
  }, label));
  return { el: h('div', { class: 'seg', role: 'group', 'aria-label': '排程偏好' }, btns), get: () => mode };
}

export default {
  title: '首次設定',
  render() {
    const hours = hoursEditor(defaultWeeklyHours());
    const mode = modeEditor('interleave');
    const save = async (skip) => {
      if (!skip && hours.validate()) return;
      try {
        await finishOnboarding(skip ? { weeklyHours: defaultWeeklyHours(), mode: 'interleave' } : { weeklyHours: hours.get(), mode: mode.get() });
        toast(skip ? '已略過，先以每天 2 小時計算，之後可在設定修改' : '設定完成！', 'ok');
        location.hash = '#/home';
      } catch (e) { showError(e, '儲存失敗'); }
    };
    return h('div', { style: { minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px 16px' } },
      h('div', { class: 'card pad-lg', style: { width: 'min(760px, 100%)', display: 'flex', flexDirection: 'column', gap: '24px' } },
        h('div', { class: 'row wrap' }, duck('normal', 72), h('div', { class: 'col', style: { gap: '4px' } },
          h('h1', null, `嗨，${state.user.displayName}！`),
          h('p', { class: 'muted' }, '先告訴不慌鴨你每天大概能讀多久，排計畫時才不會排太滿。'))),
        h('section', { class: 'col' }, h('h2', null, '每天可讀時數'), hours.el),
        h('section', { class: 'col' }, h('h2', null, '排程偏好'), mode.el,
          h('p', { class: 'hint' }, '交錯讀：同一天讀 2～3 科，越接近考試的科目比重越高；專心讀：同一天只排一科，依考試先後排。')),
        h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'wrap' } },
          h('button', { class: 'btn btn-ghost', id: 'ob-skip', onClick: () => save(true) }, '略過'),
          h('button', { class: 'btn btn-primary', id: 'ob-done', onClick: () => save(false) }, '完成'))));
  },
};
