// 設定（FR-02）：每週時數、排程偏好、帳號資訊、登出；修改後詢問是否重新排程
import { h, icon, toast, confirmDialog, initial } from '../ui.js';
import { state, settings, saveProfile, activePlans, auth } from '../store.js';
import { hoursEditor, modeEditor } from './onboarding.js';
import { runWithWaiting, showError } from '../components.js';
import { proposeReplan } from '../planner.js';

/** 時數或偏好改變後：詢問「要依新時間重新排程嗎？」 */
export async function askReplanAfterSettings(ctx) {
  if (!activePlans().length) return;
  const yes = await confirmDialog('要依新時間重新排程嗎？', '修改不會自動改動既有任務。重新排程會把未完成的任務依新的時數重排，已完成任務保留，確認後才會套用。', { ok: '重新排程', cancel: '先不要' });
  if (!yes) return;
  const r = await runWithWaiting('不慌鴨重新排程中', (onStatus) => proposeReplan('replan', { onStatus }));
  if (r) ctx.go('#/reschedule');
}

export default {
  title: '設定',
  nav: 'settings',
  render(ctx) {
    const s = settings();
    const hours = hoursEditor(s.weeklyHours);
    const mode = modeEditor(s.mode);
    const saveBtn = h('button', { class: 'btn btn-primary', id: 'btn-save-settings', onClick: async () => {
      if (hours.validate()) return;
      const wh = hours.get();
      const m = mode.get();
      const changed = JSON.stringify(wh) !== JSON.stringify(s.weeklyHours) || m !== s.mode;
      saveBtn.disabled = true;
      try {
        await saveProfile({ weeklyHours: wh, mode: m });
        toast('設定已儲存', 'ok');
        if (changed) await askReplanAfterSettings(ctx);
      } catch (e) { showError(e, '儲存失敗'); } finally { saveBtn.disabled = false; }
    } }, '儲存設定');
    const u = state.user;
    return h('div', { class: 'page', style: { maxWidth: '860px' } },
      h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', null, '設定'), h('span', { class: 'muted small' }, '排計畫時會依這裡的時間計算'))),
      h('section', { class: 'card col', 'aria-labelledby': 'hrs-h' }, h('h2', { id: 'hrs-h' }, '每天可讀時數'), hours.el),
      h('section', { class: 'card col', 'aria-labelledby': 'mode-h' }, h('h2', { id: 'mode-h' }, '排程偏好'), mode.el,
        h('p', { class: 'hint' }, '交錯讀：每天最多 3 科，越接近考試的科目比重越高；專心讀：同一天只排一科，依考試日先後排。')),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, saveBtn),
      h('section', { class: 'card col', 'aria-labelledby': 'acc-h' }, h('h2', { id: 'acc-h' }, '帳號資訊'),
        h('div', { class: 'row wrap' }, h('span', { class: 'avatar lg', 'aria-hidden': 'true' }, initial(u.displayName)),
          h('div', { class: 'col grow', style: { gap: '2px' } }, h('b', null, u.displayName), h('span', { class: 'muted small' }, u.email), h('span', { class: 'xs muted' }, auth.isMock ? 'Google 帳號（模擬登入）' : 'Google 帳號')),
          h('button', { class: 'btn btn-ghost', id: 'btn-logout', onClick: async () => {
            if (!(await confirmDialog('登出', '確定要登出嗎？這台裝置的暫存資料會被清除。', { ok: '登出' }))) return;
            await auth.signOut();
            location.hash = '#/home';
            toast('已登出');
          } }, icon('logout', 18), '登出'))));
  },
};
