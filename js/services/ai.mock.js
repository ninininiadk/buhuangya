// 模擬 AI（離線展示與自動化測試用）：以程式算好的結果當作模型回答
// 網址參數 ?ai=503|fail|badjson|slow 可模擬錯誤情境
import { DEV_PARAMS } from '../config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function invoke({ index, mockResult, timeout }) {
  const mode = DEV_PARAMS.get('ai') || 'ok';
  if (mode === 'slow' && index === 0) await sleep(timeout + 5000);
  await sleep(900 + Math.random() * 900);
  if (mode === '503' && index === 0) { const e = new Error('Service Unavailable: Deadline expired'); e.status = 503; throw e; }
  if (mode === 'fail') { const e = new Error('Service Unavailable'); e.status = 503; throw e; }
  if (mode === 'badjson') return '抱歉，我無法排出計畫。';
  return JSON.stringify(mockResult());
}

export const appCheckStatus = async () => '模擬模式（未啟用）';
