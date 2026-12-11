// 進入點：路由、版面（電腦左側選單／手機底部導覽）、狀態變化時重新繪製
import { USE_MOCK, DEV_PARAMS } from './config.js';
import { setTodayOverride } from './clock.js';
import { auth } from './firebase.js';
import { data } from './data.js';
import { state, subscribe, startSession, stopSession, isLoaded, runDailyChecks } from './store.js';
import { h, icon, brandDuck, initial, duck, toast } from './ui.js';
import { buildSeed } from './mock/seed.js';
import { todayStr } from './clock.js';

import landing from './views/landing.js';
import onboarding from './views/onboarding.js';
import home from './views/home.js';
import plans from './views/plans.js';
import plan from './views/plan.js';
import create from './views/create.js';
import preview from './views/preview.js';
import reschedule from './views/reschedule.js';
import settings from './views/settings.js';
import report from './views/report.js';

if (USE_MOCK && DEV_PARAMS.get('today')) setTodayOverride(DEV_PARAMS.get('today'));

const ROUTES = { home, plans, plan, create, preview, reschedule, settings, report };
const NAV = [
  { id: 'home', label: '首頁', icon: 'home', href: '#/home' },
  { id: 'plans', label: '我的計畫', short: '計畫', icon: 'calendar', href: '#/plans' },
  { id: 'report', label: '週報', icon: 'chart', href: '#/report' },
  { id: 'settings', label: '設定', icon: 'gear', href: '#/settings' },
];

const root = document.getElementById('app');
let current = { key: null, view: null, el: null };

export function parseRoute() {
  const [, name = 'home', param = null] = (location.hash || '#/home').match(/^#\/([^/]+)\/?(.*)$/) || [];
  return { name: ROUTES[name] ? name : 'home', param: param ? decodeURIComponent(param) : null };
}
export const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(true); };

function shell(navId, content) {
  const name = state.user?.displayName || '';
  return h('div', { class: 'app' },
    h('aside', { class: 'sidebar' },
      h('a', { class: 'brand', href: '#/home', 'aria-label': '不慌鴨 首頁' }, brandDuck(40), h('div', null, h('b', null, '不慌鴨'), h('span', null, '考試來了？不慌呀～'))),
      h('nav', { class: 'nav', 'aria-label': '主選單' }, NAV.map((n) => h('a', { href: n.href, 'aria-current': n.id === navId ? 'page' : null }, icon(n.icon), n.label))),
      h('div', { class: 'me' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(name)),
        h('span', { class: 'col', style: { gap: '0' } }, h('b', { class: 'small' }, name), h('span', { class: 'xs muted' }, 'Google 帳號')))),
    h('main', { class: 'main', id: 'main', tabindex: '-1' }, content),
    h('nav', { class: 'bottomnav', 'aria-label': '底部導覽' }, NAV.map((n) => h('a', { href: n.href, 'aria-current': n.id === navId ? 'page' : null }, icon(n.icon, 22), n.short || n.label))));
}

function loadingScreen() {
  return h('div', { style: { minHeight: '100vh', display: 'grid', placeItems: 'center' } },
    h('div', { class: 'col', style: { alignItems: 'center' } }, duck('normal', 96), h('p', { class: 'muted' }, '不慌鴨準備中…')));
}

function ctx() { return { state, route: parseRoute(), go, rerender: () => render(true) }; }

function render(force = false) {
  const route = parseRoute();
  let key;
  let view;
  if (!auth.ready) { key = 'auth'; view = null; } else if (!state.user) { key = 'landing'; view = landing; } else if (!isLoaded()) { key = 'loading'; view = null; } else if (!state.profile?.onboarded) { key = 'onboarding'; view = onboarding; } else { key = `${route.name}/${route.param || ''}`; view = ROUTES[route.name]; }

  const same = current.key === key;
  if (same && !force && view && !view.live) { view.update?.(ctx()); return; }
  const scroll = same ? window.scrollY : 0;
  if (!same) current.view?.destroy?.();

  let el;
  if (!view) el = loadingScreen();
  else if (key === 'landing' || key === 'onboarding') el = view.render(ctx());
  else el = shell(view.nav, view.render(ctx()));
  root.replaceChildren(el);
  document.title = view?.title ? `${typeof view.title === 'function' ? view.title(ctx()) : view.title}｜不慌鴨` : '不慌鴨｜考試來了？不慌呀～';
  current = { key, view, el };
  if (same) window.scrollTo(0, scroll);
  else { window.scrollTo(0, 0); document.getElementById('main')?.focus({ preventScroll: true }); }
  if (state.user && isLoaded() && state.profile?.onboarded) runDailyChecks();
}

// 離開頁面前的確認（例：預覽未採用）
let lastHash = location.hash;
window.addEventListener('hashchange', async () => {
  const leaving = current.view;
  if (leaving?.canLeave && !(await leaving.canLeave())) {
    history.replaceState(null, '', lastHash);
    return;
  }
  lastHash = location.hash;
  render();
});
window.addEventListener('beforeunload', (e) => {
  if (current.view?.blockUnload?.()) { e.preventDefault(); e.returnValue = ''; }
});

subscribe(() => render());

// 資料同步錯誤（例如權限不足、網路中斷）
window.addEventListener('bhy:data-error', (e) => toast(e.detail?.message || '資料同步失敗', 'err'));

auth.onChange(async (user) => {
  if (!user) { stopSession(); render(true); return; }
  if (state.user?.uid === user.uid) return;
  // 模擬模式：示範帳號第一次登入時寫入範例資料
  if (USE_MOCK && user.seed && data.isEmpty(user.uid)) data.importMock(user.uid, buildSeed(user, todayStr()));
  startSession(user);
  if (!location.hash) location.hash = '#/home';
  render(true);
});

if (!location.hash) history.replaceState(null, '', '#/home');
render(true);
