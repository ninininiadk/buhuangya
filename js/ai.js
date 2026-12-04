// AI 服務（第 8 章）
// 目前為「模擬 AI」：不連外部 API，以程式演算法的結果模擬模型回傳的 JSON，
// 但保留真實流程：未登入不呼叫、App Check 狀態、逐一嘗試模型、每次最多等 30 秒、
// 503／429／逾時換下一個模型、JSON 解析失敗重試一次、錯誤訊息附技術細節。
// 串接時只要把 invokeModel() 換成 Firebase AI Logic（getGenerativeModel + generateContent）。

import { AI_MODELS, AI_TIMEOUT_MS, DEV_PARAMS, USE_MOCK } from './config.js';
import { auth } from './firebase.js';
import { DAY_LABEL } from './scheduler.js';

export class AIError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'AIError';
    this.detail = detail; // { code, model, appCheck, attempts }
  }
}

const mockMode = () => (USE_MOCK ? DEV_PARAMS.get('ai') || 'ok' : 'ok');
const timeoutMs = () => Number(DEV_PARAMS.get('aiTimeout')) || AI_TIMEOUT_MS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 模擬一次模型呼叫：回傳文字（應為 JSON） */
async function invokeModel(model, index, kind, payload, mockResult) {
  const mode = mockMode();
  if (mode === 'slow' && index === 0) await sleep(timeoutMs() + 5000);
  await sleep(900 + Math.random() * 900);
  if (mode === '503' && index === 0) { const e = new Error('Service Unavailable: Deadline expired'); e.status = 503; throw e; }
  if (mode === 'fail') { const e = new Error('Service Unavailable'); e.status = 503; throw e; }
  if (mode === 'badjson') return '抱歉，我無法排出計畫。';
  return JSON.stringify(mockResult(payload));
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => { const e = new Error(`等待超過 ${Math.round(ms / 1000)} 秒`); e.status = 'timeout'; rej(e); }, ms); }),
  ]);
}

/**
 * 依序嘗試模型。onStatus({ model, attempt, total })
 * validate(json) 回傳錯誤字串陣列；不通過就重做一次
 */
async function callAI(kind, payload, mockResult, { onStatus = () => {}, validate = () => [] } = {}) {
  if (!auth.currentUser) throw new AIError('請先登入再使用 AI。', { code: 'unauthenticated' });
  const appCheck = USE_MOCK ? '模擬模式（未啟用）' : '已取得';
  const attempts = [];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < AI_MODELS.length; i++) {
      const model = AI_MODELS[i];
      onStatus({ model, attempt: attempts.length + 1, total: AI_MODELS.length });
      try {
        const text = await withTimeout(invokeModel(model, i, kind, payload, mockResult), timeoutMs());
        let json;
        try { json = JSON.parse(text); } catch {
          attempts.push(`${model}: 回傳不是 JSON`);
          break; // 換下一輪（重做一次）
        }
        const errs = validate(json);
        if (errs.length) { attempts.push(`${model}: 檢查未通過（${errs[0]}）`); break; }
        return { ...json, model };
      } catch (e) {
        const code = e.status ?? e.code ?? 'unknown';
        attempts.push(`${model}: ${code} ${e.message}`);
        if (code === 503 || code === 429 || code === 'timeout' || code === 404) continue; // 換下一個模型
        throw new AIError('AI 暫時無法使用，請稍後再試。', { code, model, appCheck, attempts });
      }
    }
    const lastIsFormat = attempts.length && /JSON|檢查未通過/.test(attempts[attempts.length - 1]);
    if (!lastIsFormat) break;
  }
  const allBusy = attempts.every((a) => /503|429|timeout|404/.test(a));
  throw new AIError(allBusy ? 'AI 目前太忙了，三個模型都沒有回應，請稍後再試一次。' : 'AI 這次沒排好，再試一次。', {
    code: allBusy ? 'unavailable' : 'invalid-output', appCheck, attempts,
  });
}

/* ---------------- 各項 AI 應用 ---------------- */

/**
 * FR-04 產生計畫
 * payload（送給 AI 的內容）：今天、各科 id／名稱／考試日／章節／需求分鐘、每日上限分鐘表、模式
 * proposal：程式算好的排程（模擬模式下作為模型回答）
 * 回傳 { tasks:[{subjectId,title,date,minutes,type}], note, model }
 */
export function generatePlan(payload, proposal, opts) {
  return callAI('plan', payload, () => ({
    tasks: proposal.map((t) => ({ subjectId: t.subjectId, title: t.title, date: t.date, minutes: t.minutes, type: t.type })),
    note: '我先把吃力的科目排在前面，越接近考試的科目每天比重越高；每科考前一天都留給總複習，每天也保留 20% 緩衝時間。',
  }), opts);
}

/**
 * FR-09／FR-06 重排
 * 回傳 { changes:[{taskId,newDate}], note, model }
 */
export function reschedule(payload, proposal, opts) {
  return callAI('reschedule', payload, () => ({
    changes: proposal.map((c) => ({ taskId: c.task.id, newDate: c.to })),
    note: proposal.length ? '我優先把沒完成的任務放進最近幾天的緩衝時間，已完成的任務和總複習都沒有動。' : '目前不需要調整。',
  }), opts);
}

/** FR-12 週報：stats 由程式算好，AI 只寫文字與建議 */
export function weeklyReport(stats, settings, opts) {
  return callAI('report', { stats }, () => mockReport(stats, settings), opts);
}

/** FR-13 拆章節 */
export function splitChapters(text, opts) {
  return callAI('chapters', { text: String(text).slice(0, 2000) }, () => ({ chapters: mockSplit(text) }), opts);
}

/* ---------------- 模擬回答 ---------------- */

export function mockReport(stats, settings) {
  const rate = stats.rate;
  const best = [...stats.subjects].sort((a, b) => b.completion - a.completion)[0];
  const lines = [];
  if (rate >= 85) lines.push(`上週完成了 ${stats.done}／${stats.planned} 項任務（${rate}%），節奏很穩，繼續保持！`);
  else if (rate >= 60) lines.push(`上週完成了 ${stats.done}／${stats.planned} 項任務（${rate}%），大致跟上進度，還有一點空間可以調整。`);
  else lines.push(`上週完成了 ${stats.done}／${stats.planned} 項任務（${rate}%），有點落後，不過別慌，我們一起調整。`);
  lines.push(`總共讀了 ${Math.round((stats.minutes / 60) * 10) / 10} 小時${stats.rescheduled ? `，有 ${stats.rescheduled} 項任務被重排過` : ''}。`);
  if (best) lines.push(`進度最好的是「${best.name}」（${best.completion}%）。`);

  const suggestions = [];
  const keys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  stats.daily.forEach((d, i) => {
    const k = keys[i];
    const h = Number(settings?.weeklyHours?.[k] ?? 2);
    if (d.planned >= 2 && d.done / d.planned < 0.5 && h >= 1 && suggestions.length < 2) {
      suggestions.push({ type: 'weeklyHours', day: k, from: h, to: Math.max(0, h - 1), reason: `${DAY_LABEL[k]}只完成 ${d.done}／${d.planned} 項，可能排太滿了` });
    }
  });
  if (!suggestions.length && rate >= 90) {
    const h = Number(settings?.weeklyHours?.sat ?? 2);
    if (h < 12) suggestions.push({ type: 'weeklyHours', day: 'sat', from: h, to: Math.min(12, h + 0.5), reason: '完成率很高，週六可以多排一點，讓考前更從容' });
  }
  return { text: lines.join(''), suggestions };
}

export function mockSplit(text) {
  const raw = String(text || '')
    .split(/[\n\r；;。]+|、|，|,/)
    .filter((s) => !/^\s*(考試(時間|日期|地點)|日期|時間|地點|注意)/.test(s))
    .map((s) => s.replace(/^.*[:：]/, '').replace(/^\s*\d+[.)、]\s*/, '').replace(/^[\s.)(（）\-•*]+/, '').trim())
    .filter((s) => s.length >= 2 && !/^(考試|期末考|期中考|日期|時間|地點|注意)/.test(s));
  return [...new Set(raw)].slice(0, 20).map((s) => s.slice(0, 40));
}
