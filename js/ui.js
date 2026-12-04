// 畫面共用元件：h()、圖示（線條 SVG）、不慌鴨插圖、對話框、提示訊息
import { PACE_LABEL } from './scheduler.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 建立元素：h('div', { class:'x', onClick }, ...children) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const frag = (...children) => { const f = document.createDocumentFragment(); append(f, children); return f; };

function svg(markup, size, attrs = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg xmlns="${SVG_NS}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${attrs}>${markup}</svg>`;
  return t.content.firstChild;
}

const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-3 2-4 2-6 1 1 1 2 2 2 0-2 0-4 1-6z"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  refresh: '<path d="M20 11a8 8 0 10-2 5.3M20 5v6h-6"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  book: '<path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z"/><path d="M4 19V5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  wand: '<path d="M4 20L16 8M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 11l.6 1.4L21 13l-1.4.6L19 15l-.6-1.4L17 13l1.4-.6z"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  drag: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  google: '<circle cx="12" cy="12" r="9"/><path d="M12 12h6a6 6 0 11-1.8-4.3"/>',
};
export const icon = (name, size = 20, attrs = '') => svg(ICONS[name] || '', size, attrs);

/** 不慌鴨插圖：state = normal | behind | ahead | swim */
export function duck(state = 'normal', size = 120) {
  const eyes = state === 'ahead'
    ? '<rect x="22" y="20" width="28" height="9" rx="4.5" fill="#1F2A44"/><path d="M28 22h4" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>'
    : '<circle cx="30" cy="25" r="5.5" fill="#fff" stroke="#1F2A44" stroke-width="2"/><circle cx="42" cy="25" r="5.5" fill="#fff" stroke="#1F2A44" stroke-width="2"/><path d="M35.5 25h1" stroke="#1F2A44" stroke-width="2"/><circle cx="30" cy="25.5" r="2" fill="#1F2A44"/><circle cx="42" cy="25.5" r="2" fill="#1F2A44"/>';
  const mouth = state === 'behind'
    ? '<ellipse cx="36" cy="36" rx="6.5" ry="3" fill="#F28C28"/>'
    : '<path d="M28.5 34.5q7.5 5 15 0" fill="#F28C28" stroke="#F28C28" stroke-width="2.5" stroke-linejoin="round"/>';
  const sweat = state === 'behind' ? '<path d="M53 13c2 3 3 4.5 3 6a3 3 0 01-6 0c0-1.5 1-3 3-6z" fill="#5BA8E0"/>' : '';
  const body = state === 'swim'
    ? '<ellipse cx="36" cy="50" rx="25" ry="15" fill="#F6C343"/>'
    : '<ellipse cx="36" cy="50" rx="25" ry="18" fill="#F6C343"/><rect x="21" y="48" width="30" height="16" rx="3" fill="#1F2A44"/><path d="M36 48v16" stroke="#F6C343" stroke-width="1.5"/>';
  const water = state === 'swim'
    ? '<g class="wave"><path d="M-10 58q6-4 12 0t12 0 12 0 12 0 12 0 12 0 12 0 12 0" stroke="#5BA8E0" stroke-width="3" fill="none"/><path d="M-10 64q6-4 12 0t12 0 12 0 12 0 12 0 12 0 12 0 12 0" stroke="#9CCBEB" stroke-width="3" fill="none"/></g>'
    : '';
  const t = document.createElement('template');
  t.innerHTML = `<svg xmlns="${SVG_NS}" width="${size}" height="${size}" viewBox="0 0 72 72" role="img" aria-label="不慌鴨（${{ normal: '微笑', behind: '冒汗', ahead: '戴墨鏡', swim: '游水' }[state]}）"><g class="duck-bob">${body}<circle cx="36" cy="27" r="17" fill="#F6C343"/>${mouth}${eyes}${sweat}</g>${water}</svg>`;
  return t.content.firstChild;
}

export const brandDuck = (size = 40) => duck('normal', size);

/* ---------- 格式 ---------- */
export function fmtMin(m) {
  if (m < 60) return `${m} 分鐘`;
  const hr = Math.round((m / 60) * 10) / 10;
  return `${hr} 小時`;
}
export const fmtHr = (m) => `${Math.round((m / 60) * 10) / 10}`;
export const pct = (x) => `${Math.round(x * 100)}%`;
export function paceTag(level) {
  if (!level) return null;
  return h('span', { class: `pace pace-${level}` }, PACE_LABEL[level]);
}
export const initial = (name) => (name || '？').trim().slice(-2, -1) || (name || '？').trim().slice(0, 1);

/* ---------- 提示訊息 ---------- */
let toastsEl = null;
export function toast(msg, kind = '') {
  if (!toastsEl) { toastsEl = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toastsEl); }
  const t = h('div', { class: `toast ${kind}` }, msg);
  toastsEl.append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3200);
}

/* ---------- 對話框 ---------- */
/**
 * modal({ title, body, actions:[{label, kind, value, onClick?}], wide })
 * 回傳 Promise：resolve 被按下按鈕的 value（按 Esc／遮罩 → null）
 * onClick 回傳 false 可阻止關閉（例如表單驗證失敗）
 */
export function modal({ title, body, actions = [], wide = false, dismissible = true, labelledBy }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const titleId = labelledBy || `m-${Math.random().toString(36).slice(2)}`;
    const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.(); resolve(v); };
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissible) close(null);
      if (e.key === 'Tab') {
        const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    const box = h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      title ? h('div', { class: 'row between' }, h('h2', { id: titleId }, title),
        dismissible ? h('button', { class: 'btn-icon btn', 'aria-label': '關閉', onClick: () => close(null) }, icon('x')) : null) : null,
      body,
      actions.length ? h('div', { class: 'actions' }, actions.map((a) => h('button', {
        class: `btn ${a.kind || 'btn-ghost'}`, type: 'button', 'data-action': String(a.value),
        onClick: async () => { if (a.onClick) { const r = await a.onClick(); if (r === false) return; } close(a.value); },
      }, a.label))) : null);
    const overlay = h('div', { class: 'overlay', onMousedown: (e) => { if (e.target === overlay && dismissible) close(null); } }, box);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    setTimeout(() => (box.querySelector('input, select, textarea') || box.querySelector('.actions .btn:last-child') || box).focus(), 30);
    box._close = close;
  });
}

export function confirmDialog(title, text, { ok = '確定', cancel = '取消', danger = false } = {}) {
  return modal({
    title,
    body: h('p', { class: 'muted' }, text),
    actions: [{ label: cancel, value: false, kind: 'btn-ghost' }, { label: ok, value: true, kind: danger ? 'btn-danger' : 'btn-primary' }],
  }).then((v) => v === true);
}

export function errorDetail(e) {
  const d = e?.detail || {};
  const lines = [];
  if (d.code) lines.push(`錯誤代碼：${d.code}`);
  if (d.model) lines.push(`模型：${d.model}`);
  if (d.appCheck) lines.push(`App Check 權杖：${d.appCheck}`);
  if (d.attempts?.length) lines.push('嘗試紀錄：', ...d.attempts.map((a) => `・${a}`));
  if (!lines.length && e?.code) lines.push(`錯誤代碼：${e.code}`);
  return lines.join('\n');
}
