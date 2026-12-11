// 介紹頁（FR-01）：未登入只能看到這頁
import { h, icon, duck, modal } from '../ui.js';
import { auth, redirectError } from '../firebase.js';

let errorMsg = '';

export default {
  title: '考試來了？不慌呀～',
  render(ctx) {
    const re = redirectError();
    if (re && !errorMsg) errorMsg = `登入失敗：${re.message}（${re.code}）`;
    const err = h('p', { class: 'err', role: 'alert' }, errorMsg);
    const btn = h('button', { class: 'gbtn', id: 'login-btn', onClick: () => login(btn, err) }, icon('google', 22), '使用 Google 登入');
    return h('div', { class: 'landing' },
      h('section', { class: 'hero' },
        h('div', { class: 'row' }, duck('normal', 44), h('b', { style: { fontSize: '20px', fontWeight: 900 } }, '不慌鴨')),
        h('div', { class: 'col', style: { gap: '10px' } },
          h('h1', { class: 'tagline' }, '考試來了？', h('br'), '不慌呀～'),
          h('p', { class: 'muted', style: { fontSize: '17px' } }, 'AI 讀書計畫助手：把考試範圍拆成每天讀得完的任務，落後時一鍵重排。')),
        h('div', { class: 'col', style: { gap: '16px' } },
          feature('wand', '5 分鐘排好三科計畫', '輸入考試日、章節和難易度，AI 幫你排到每一天，並保留 20% 緩衝。'),
          feature('refresh', '落後了？一鍵重排', '昨天沒讀完也不用重新規劃，調整前後清楚對照，你決定要不要採用。'),
          feature('shield', '隨時知道來不來得及', '每科進度、考試倒數，照目前速度是否來得及，一眼就看懂。')),
        h('div', { class: 'col', style: { gap: '8px', alignItems: 'flex-start' } }, btn, err,
          auth.isMock ? h('p', { class: 'devnote' }, '開發模式：使用模擬 Google 登入與模擬資料，尚未連線 Firebase。') : null)),
      h('section', { class: 'art', 'aria-hidden': 'true' }, duck('normal', 280)));
  },
};

function feature(ic, title, text) {
  return h('div', { class: 'feature' }, h('span', { class: 'ic' }, icon(ic, 22)), h('div', null, h('h3', null, title), h('p', { class: 'muted small' }, text)));
}

async function login(btn, err) {
  err.textContent = '';
  errorMsg = '';
  let accountId;
  if (auth.isMock) {
    accountId = await modal({
      title: '選擇帳號（模擬 Google 登入）',
      body: h('div', { class: 'col' },
        h('p', { class: 'muted small' }, '開發模式下以模擬帳號代替 Google 登入，串接 Firebase 後會改成真正的 Google 登入視窗。'),
        auth.accounts.map((a) => h('button', {
          class: 'account-pick', 'data-account': a.uid,
          onClick: (e) => e.currentTarget.closest('.modal')._close(a.uid),
        }, h('span', { class: 'avatar' }, a.displayName.slice(-2, -1)), h('span', { class: 'col', style: { gap: 0 } }, h('b', null, a.displayName), h('span', { class: 'small muted' }, `${a.email}・${a.note}`))))),
    });
  }
  btn.disabled = true;
  btn.lastChild.textContent = '登入中…';
  try {
    await auth.signInWithGoogle(accountId);
  } catch (e) {
    errorMsg = `登入失敗：${e.message}（${e.code || 'unknown'}）`;
    err.textContent = errorMsg;
    btn.disabled = false;
    btn.lastChild.textContent = '使用 Google 登入';
  }
}
