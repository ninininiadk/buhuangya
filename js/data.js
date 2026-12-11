// 資料存取入口（第 6 章）：依設定載入 Cloud Firestore 或模擬資料庫
// 兩者函式名稱與參數完全相同，畫面與狀態程式不用知道資料存在哪裡
import { USE_MOCK } from './config.js';

const impl = USE_MOCK ? await import('./services/data.mock.js') : await import('./services/data.firebase.js');

export const data = impl.data;
export const newId = impl.newId;
