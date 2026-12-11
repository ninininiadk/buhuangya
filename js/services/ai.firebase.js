// Firebase AI Logic（Gemini Developer API）
// 第一次用到 AI 時才載入模組；App Check 已在 firebase-app.js 初始化
import { app, FB, appCheckStatus } from './firebase-app.js';

let mod = null;
async function load() {
  if (!mod) {
    const AI = await import(FB('ai'));
    mod = { AI, inst: AI.getAI(app, { backend: new AI.GoogleAIBackend() }) };
  }
  return mod;
}

/** 回傳模型文字；失敗時 err.status 為 HTTP 狀態碼（503／429／404…） */
export async function invoke({ model, system, prompt, timeout }) {
  const { AI, inst } = await load();
  const m = AI.getGenerativeModel(inst, {
    model,
    systemInstruction: system,
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  }, { timeout });
  try {
    const r = await m.generateContent(prompt);
    return r.response.text();
  } catch (e) {
    const status = e.customErrorData?.status ?? Number((/\b(4\d\d|5\d\d)\b/.exec(e.message) || [])[1]);
    const err = new Error(e.message || 'AI 呼叫失敗');
    err.status = status || e.code || 'unknown';
    throw err;
  }
}

export { appCheckStatus };
