// AI 服務（第 8 章）：Firebase AI Logic（Gemini）
// 流程：未登入不呼叫 → 逐一嘗試模型（每次最多 30 秒）→ 503／429／逾時／404 換下一個模型
//      → 回傳必須是 JSON → 程式檢查（不通過先自動修正，仍不行請 AI 重做一次）→ 錯誤附技術細節
// AI 只負責「把已算好的分鐘數排到日期上」與「寫成文字」；數字計算、規則檢查、寫入都由程式完成。
// 隱私：送給 AI 的只有科目名稱、章節、日期與分鐘數。

import { AI_MODELS, AI_TIMEOUT_MS, DEV_PARAMS, USE_MOCK } from './config.js';
import { auth } from './firebase.js';
import { DAY_KEYS, DAY_LABEL } from './scheduler.js';

const impl = USE_MOCK ? await import('./services/ai.mock.js') : await import('./services/ai.firebase.js');

export class AIError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'AIError';
    this.detail = detail; // { code, model, appCheck, attempts }
  }
}

const timeoutMs = () => (USE_MOCK && Number(DEV_PARAMS.get('aiTimeout'))) || AI_TIMEOUT_MS;

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => { const e = new Error(`等待超過 ${Math.round(ms / 1000)} 秒`); e.status = 'timeout'; rej(e); }, ms); }),
  ]);
}

const SYSTEM = '你是「不慌鴨」讀書計畫助手，幫大學生安排考前讀書計畫。只輸出一個 JSON 物件，不要 Markdown、不要任何其他文字。所有說明文字使用繁體中文（台灣用語），語氣溫和簡短。';

/** 從模型文字中取出 JSON（容忍前後多出的 ```json 包裝） */
function parseJSON(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  return JSON.parse(t);
}

/**
 * 依序嘗試模型。onStatus({ model, attempt, total })
 * validate(json) 回傳 { errors: string[], value }：errors 為空就採用 value（可為自動修正後的結果）
 */
async function callAI(kind, prompt, mockResult, { onStatus = () => {}, validate = (j) => ({ errors: [], value: j }) } = {}) {
  if (!auth.currentUser) throw new AIError('請先登入再使用 AI。', { code: 'unauthenticated' });
  const attempts = [];
  const fail = async (message, code, model) => new AIError(message, { code, model, appCheck: await impl.appCheckStatus(), attempts });
  for (let round = 0; round < 2; round++) {
    let formatProblem = false;
    for (let i = 0; i < AI_MODELS.length; i++) {
      const model = AI_MODELS[i];
      onStatus({ model, attempt: attempts.length + 1, total: AI_MODELS.length });
      let text;
      try {
        text = await withTimeout(impl.invoke({ model, index: i, kind, system: SYSTEM, prompt, mockResult, timeout: timeoutMs() }), timeoutMs());
      } catch (e) {
        const code = e.status ?? e.code ?? 'unknown';
        attempts.push(`${model}: ${code} ${e.message}`.slice(0, 300));
        if ([503, 429, 404, 500, 'timeout'].includes(code)) continue; // 換下一個模型
        throw await fail('AI 暫時無法使用，請稍後再試。', code, model);
      }
      let json;
      try { json = parseJSON(text); } catch {
        attempts.push(`${model}: 回傳不是 JSON`);
        formatProblem = true;
        break; // 請 AI 重做一次
      }
      const { errors, value } = validate(json);
      if (errors.length) {
        attempts.push(`${model}: 檢查未通過（${errors[0]}）`);
        formatProblem = true;
        break;
      }
      return { ...value, model };
    }
    if (!formatProblem) break;
  }
  const allBusy = attempts.length && attempts.every((a) => /: (503|429|404|500|timeout) /.test(a));
  throw await fail(allBusy ? 'AI 目前太忙了，三個模型都沒有回應，請稍後再試一次。' : 'AI 這次沒排好，再試一次。', allBusy ? 'unavailable' : 'invalid-output');
}

const J = (o) => JSON.stringify(o);

/* ---------------- FR-04 產生計畫 ---------------- */
/**
 * payload：{ today, startDate, mode, subjects:[{id,name,examDate}], tasks:[{i,subjectId,title,minutes,type}], dailyCapMinutes }
 * proposal：程式算好的排程（模擬模式下當作模型回答）
 * validate：由呼叫端提供（planner.js 做 5 條檢查與自動修正）
 * 回傳 { tasks, note, model }
 */
export function generatePlan(payload, proposal, opts) {
  const prompt = `請把下面每一個讀書任務排到一個日期。

資料：
${J(payload)}

規則（全部都要遵守）：
1. 日期格式 YYYY-MM-DD，必須介於 startDate 與「該科 examDate 的前一天」之間（含）。
2. 每天所有任務的 minutes 總和不可超過 dailyCapMinutes[該日期]；沒列在 dailyCapMinutes 的日期上限是 0，不能排。
3. mode 為 interleave：同一天最多 3 個科目；mode 為 focus：同一天只能有 1 個科目。
4. type 為 review 的「總複習」必須排在該科 examDate 的前一天。
5. 同一科的 study 任務依 i 由小到大的順序排（章節先後）。
6. 越接近考試的科目，每天比重越高；盡量平均分散到每一天，不要把前幾天塞滿。
7. 每個任務都要排到，不可新增、刪除或修改 minutes。

只輸出：{"assignments":[{"i":0,"date":"YYYY-MM-DD"}],"note":"用一兩句話說明安排方式（60 字內）"}`;
  return callAI('plan', prompt, () => ({
    assignments: proposal.map((t, i) => ({ i, date: t.date })),
    note: '我先把吃力的科目排在前面，越接近考試的科目每天比重越高；每科考前一天都留給總複習，每天也保留 20% 緩衝時間。',
  }), opts);
}

/* ---------------- FR-09／FR-06 重排 ---------------- */
/**
 * payload：{ today, kind, exams, tasks（要移動的任務：id、科目、標題、分鐘、原日期）, proposal（程式依規則算好的新日期）, dailyCapMinutes }
 * AI 檢查並可在規則內微調，為每項變動寫原因；檢查不通過就改用程式方案
 * 回傳 { changes:[{taskId,newDate,reason}], note, model }
 */
export function reschedule(payload, proposal, opts) {
  const prompt = `${payload.kind === 'overdue' ? '使用者有沒完成的過期任務，需要重排。' : '使用者修改了科目、考試日或可讀時數，需要重排剩下的任務。'}
下面的 proposal 是程式依規則算好的新日期。請檢查，必要時在規則內微調，並為每一項寫一句原因。

資料：
${J(payload)}

規則：
1. 只能移動 tasks 裡列出的任務，每一項都要給新日期（taskId 必須相同）。
2. 新日期介於 today 與該科考試日前一天之間；type 為 review 的總複習必須在考試前一天。
3. 新日期當天的分鐘總和不可超過 dailyCapMinutes[日期]（已扣掉當天其他任務）。
4. 優先使用最近幾天的空檔與 20% 緩衝時間。

只輸出：{"changes":[{"taskId":"…","newDate":"YYYY-MM-DD","reason":"20 字內"}],"note":"一兩句說明（60 字內）"}`;
  return callAI('reschedule', prompt, () => ({
    changes: proposal.map((c) => ({ taskId: c.task.id, newDate: c.to, reason: c.reason })),
    note: proposal.length ? '我優先把沒完成的任務放進最近幾天的緩衝時間，已完成的任務和總複習都沒有動。' : '目前不需要調整。',
  }), opts);
}

/* ---------------- FR-12 週報 ---------------- */
/** stats 由程式算好，AI 只寫文字與建議 */
export function weeklyReport(stats, settings, opts) {
  const weeklyHours = Object.fromEntries(DAY_KEYS.map((k) => [k, Number(settings?.weeklyHours?.[k] ?? 2)]));
  const prompt = `請根據上週讀書統計寫一份簡短週報。

統計（程式算好，數字請照用，不要自己算新的數字）：
${J({ ...stats, subjects: stats.subjects.map((s) => ({ name: s.name, completion: s.completion })) })}

目前每天可讀時數（小時）：${J(weeklyHours)}

要求：
1. text：80～150 字，先肯定，再指出一個可以改進的地方，最後鼓勵。
2. suggestions：0～2 個「每週可讀時數」的調整建議。day 是 mon～sun；from 必須等於目前該天時數；to 介於 0～12，以 0.5 為單位，且不等於 from；reason 20 字內。

只輸出：{"text":"…","suggestions":[{"type":"weeklyHours","day":"mon","from":3,"to":2,"reason":"…"}]}`;
  const validate = (j) => {
    if (typeof j.text !== 'string' || !j.text.trim()) return { errors: ['缺少週報文字'] };
    const suggestions = (Array.isArray(j.suggestions) ? j.suggestions : []).filter((s) => s && DAY_KEYS.includes(s.day)
      && Number(s.from) === weeklyHours[s.day] && Number(s.to) >= 0 && Number(s.to) <= 12 && Number(s.to) * 2 === Math.round(Number(s.to) * 2) && Number(s.to) !== Number(s.from))
      .slice(0, 2).map((s) => ({ type: 'weeklyHours', day: s.day, from: Number(s.from), to: Number(s.to), reason: String(s.reason || '').slice(0, 40) }));
    return { errors: [], value: { text: j.text.trim().slice(0, 2000), suggestions } };
  };
  return callAI('report', prompt, () => mockReport(stats, settings), { ...opts, validate });
}

/* ---------------- FR-13 拆章節 ---------------- */
export function splitChapters(text, opts) {
  const prompt = `下面是老師公告的考試範圍，請拆成章節清單。
- 每項一個章節或單元，保留原本的名稱與編號（例如「第 3 章 抽樣分配」），每項 40 字內，最多 20 項。
- 不要包含考試時間、地點、注意事項。

公告：
${String(text).slice(0, 2000)}

只輸出：{"chapters":["…"]}`;
  const validate = (j) => {
    const list = (Array.isArray(j.chapters) ? j.chapters : []).map((c) => String(c).trim().slice(0, 40)).filter(Boolean);
    return list.length ? { errors: [], value: { chapters: [...new Set(list)].slice(0, 20) } } : { errors: ['沒有找到章節'] };
  };
  return callAI('chapters', prompt, () => ({ chapters: mockSplit(text) }), { ...opts, validate });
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
