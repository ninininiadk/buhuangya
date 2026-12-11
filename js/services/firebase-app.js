// Firebase 初始化與 App Check（第 7 章）
import { FIREBASE_CONFIG, FIREBASE_VERSION, APP_CHECK_SITE_KEY } from '../config.js';

export const FB = (name) => `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-${name}.js`;

const appMod = await import(FB('app'));
export const app = appMod.initializeApp(FIREBASE_CONFIG);

// App Check 要在其他服務之前初始化
const appCheck = { status: '未啟用（尚未設定網站金鑰）', instance: null, api: null };
if (APP_CHECK_SITE_KEY) {
  try {
    appCheck.api = await import(FB('app-check'));
    appCheck.instance = appCheck.api.initializeAppCheck(app, {
      provider: new appCheck.api.ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
    appCheck.status = '已啟用';
  } catch (e) {
    appCheck.status = `初始化失敗：${e.message}`;
  }
}

/** 錯誤訊息用：App Check 權杖狀態 */
export async function appCheckStatus() {
  if (!appCheck.instance) return appCheck.status;
  try {
    const t = await appCheck.api.getToken(appCheck.instance, false);
    return `已取得，長度 ${t.token.length}`;
  } catch (e) {
    return `取得失敗：${e.code || e.message}`;
  }
}
