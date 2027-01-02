import Anthropic from '@anthropic-ai/sdk';
import { Fail, fail } from './errors.mjs';
import { claudeCost, claudeGuess } from './prices.mjs';
import { guessInput } from './respond.mjs';
import { isObj } from './util.mjs';
// 第二位老師：Claude。經官方 SDK 呼叫 Messages API，再把事件寫成和 /v1/respond 一樣的形狀，網頁只需要一套讀法。
// 沒有設定 ANTHROPIC_API_KEY 時，/v1/models 不會列出它，網頁就全部交給 OpenAI。

export const CLAUDE = 'claude-opus-5-6';
const EFFORT = new Set(['low', 'medium', 'high', 'xhigh', 'max']), MAX_OUT = 128000;
const BLOCKS = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'server_tool_use', 'web_search_tool_result', 'fallback']);
const SKIP = new Set(['reasoning', 'web_search_call', 'compaction']); // 另一家模型的思考記錄，這裏讀不到
const bad = (message, param) => fail('bad_request', message, { param, by: 'claude' });

/** Claude 的結構化輸出不收數量和大小的限制：拿走，改寫在說明裏。網頁收到之後會再按原本的 schema 收窄 */
export function plainSchema(s, depth = 0) {
  if (depth > 32) bad('schema is nested too deeply', 'schema');
  if (Array.isArray(s)) return s.map(x => plainSchema(x, depth + 1)); if (!isObj(s)) return s;
  const { minimum: lo, maximum: hi, minLength, maxLength, minItems, maxItems, pattern, exclusiveMinimum, exclusiveMaximum, multipleOf, uniqueItems, ...o } = s, say = [];
  if (lo !== undefined || hi !== undefined) say.push(`數值 ${lo ?? ''} 至 ${hi ?? ''}`); if (minItems !== undefined) say.push(`最少 ${minItems} 項`); if (maxItems !== undefined) say.push(`最多 ${maxItems} 項`);
  if (minLength !== undefined) say.push(`最少 ${minLength} 字`); if (maxLength !== undefined) say.push(`最多 ${maxLength} 字`); if (pattern !== undefined) say.push(`格式 ${pattern}`);
  if (say.length) o.description = [o.description, say.join('，')].filter(Boolean).join('；');
  for (const k of ['properties', '$defs']) if (isObj(o[k])) o[k] = Object.fromEntries(Object.entries(o[k]).map(([n, x]) => [n, plainSchema(x, depth + 1)]));
  for (const k of ['items', 'anyOf', 'allOf']) if (o[k]) o[k] = plainSchema(o[k], depth + 1);
  if (o.properties) { o.required = Object.keys(o.properties); o.additionalProperties = false; } return o;
}

function piece(p) {
  if (typeof p === 'string') return p ? [{ type: 'text', text: p }] : [];
  if (['input_text', 'output_text', 'text'].includes(p?.type)) return p.text ? [{ type: 'text', text: String(p.text) }] : [];
  if (p?.type === 'input_image') { const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(p.image_url ?? ''); if (!m) bad('images must be base64 data URLs', 'input'); return [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }]; }
  return bad('this kind of content is not supported', 'input');
}
/** 網頁的對話（Responses 的形狀）→ Messages 的 messages。type:'claude' 是上一輪原封不動的內容，一個字都不可以改，否則思考記錄會失效 */
export function toMessages(input) {
  if (typeof input === 'string') input = [{ role: 'user', content: input }]; if (!Array.isArray(input) || !input.length) bad('input is required', 'input');
  const out = [], add = (role, blocks) => { if (!blocks.length) return; const l = out.at(-1); l?.role === role ? l.content.push(...blocks) : out.push({ role, content: [...blocks] }); };
  for (const x of input) {
    if (!isObj(x)) bad('malformed input', 'input'); if (x.from === 'claude' || SKIP.has(x.type)) continue; // from：同一輪的另一種寫法，內容已在 type:'claude' 裏
    if (x.type === 'claude') { if (!Array.isArray(x.content) || x.content.some(b => !isObj(b) || !BLOCKS.has(b.type))) bad('malformed turn', 'input'); add('assistant', x.content); }
    else if (x.type === 'function_call') { let v = {}; try { v = JSON.parse(x.arguments || '{}'); } catch { /* 當作沒有參數 */ } add('assistant', [{ type: 'tool_use', id: String(x.call_id), name: String(x.name), input: isObj(v) ? v : {} }]); }
    else if (x.type === 'function_call_output') add('user', [{ type: 'tool_result', tool_use_id: String(x.call_id), content: String(x.output ?? '') }]);
    else if ((x.type ?? 'message') === 'message' && ['user', 'assistant'].includes(x.role)) add(x.role, (Array.isArray(x.content) ? x.content : [x.content]).flatMap(piece));
    else bad('this kind of input item is not allowed', 'input');
  }
  if (out[0]?.role !== 'user') bad('the conversation must start with the user', 'input'); if (out.at(-1).role !== 'user') bad('the conversation must end with the user', 'input'); return out;
}
function toTools(tools) {
  if (tools === undefined || tools === null) return undefined; if (!Array.isArray(tools) || tools.length > 32) bad('malformed tools', 'tools');
  return tools.map(t => t?.type === 'web_search' ? { type: 'web_search_20260318', name: 'web_search', max_uses: 12, allowed_callers: ['direct'] } // direct：結果不經程式執行，不用記住容器
    : t?.type === 'function' && typeof t.name === 'string' ? { name: t.name, description: String(t.description ?? ''), input_schema: plainSchema(t.parameters ?? { type: 'object', properties: {} }), strict: true } : bad('only function and web_search tools are allowed', 'tools'));
}
/** 請求內容。思考一定開着，深淺由 effort 決定；不設溫度，不預填回答，這個模型都不收 */
export function buildRequest(b) {
  const effort = b.effort ?? 'max'; if (!EFFORT.has(effort)) bad('unknown effort', 'effort'); const tools = toTools(b.tools), text = k => { if (b[k] === undefined || b[k] === null || b[k] === '') return []; if (typeof b[k] !== 'string') bad('must be text', k); return [{ type: 'text', text: b[k] }]; };
  const system = [...text('system').map(x => ({ ...x, cache_control: { type: 'ephemeral' } })), ...text('context')]; if (b.schema !== undefined && !isObj(b.schema)) bad('malformed schema', 'schema');
  return {
    model: CLAUDE, max_tokens: Number.isFinite(b.max) ? Math.min(MAX_OUT, Math.max(1024, Math.round(b.max))) : MAX_OUT, thinking: { type: 'adaptive' }, ...(system.length && { system }), messages: toMessages(b.input),
    output_config: { effort, ...(b.schema && { format: { type: 'json_schema', schema: plainSchema(b.schema) } }) },
    ...(tools?.length && { tools, tool_choice: { type: b.last === true ? 'none' : 'auto' }, cache_control: { type: 'ephemeral' } }), // 有工具就會來回多次，連對話一起快取
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', // 安全檢查誤擋文學內容時，由 Anthropic 換另一個 Claude 回答
  };
}

const wordy = e => String(e?.error?.error?.message ?? e?.message ?? '');
/** SDK 的錯誤 → 我們的錯誤碼。訊息的原文只用來判斷，不會送出去 */
export function claudeFail(e) {
  if (e instanceof Fail) return e; const type = /^\w{1,60}$/.test(e?.type ?? '') ? e.type : undefined, out = (code, message, more) => new Fail(code, message, { by: 'claude', ...(type && { upstream: type }), ...more }), msg = wordy(e), st = e?.status;
  if (st === 402 || type === 'billing_error' || /credit balance|billing|spend(ing)? limit|usage limit/i.test(msg)) return out('upstream_quota', 'the Anthropic account has no credit left or reached its spending limit');
  if (/country|region|territor/i.test(msg) && (st === 403 || st === 400)) return out('upstream_region', 'Anthropic does not serve this region');
  if (/data retention/i.test(msg)) return out('upstream_model', 'this model needs 30-day data retention', { model: CLAUDE, upstream: 'data_retention' });
  if (e instanceof Anthropic.AuthenticationError) return out('upstream_key', 'Anthropic rejected the API key');
  if (e instanceof Anthropic.NotFoundError || (e instanceof Anthropic.PermissionDeniedError && /model/i.test(msg))) return out('upstream_model', 'this key cannot use the model', { model: CLAUDE });
  if (e instanceof Anthropic.PermissionDeniedError) return out('upstream_key', 'this Anthropic key lacks permission');
  if (st === 429 || st === 529 || st === 503 || ['rate_limit_error', 'overloaded_error'].includes(type)) { const s = Number(e.headers?.get?.('retry-after')); return out('upstream_busy', 'Anthropic is busy, try again shortly', { retry: s > 0 ? Math.min(300, Math.ceil(s)) : 5 }); }
  if (st === 413) return out('too_large', 'the request is too large');
  if (st >= 400 && st < 500) return out('bad_request', 'Anthropic rejected the request parameters');
  return out('upstream_error', e instanceof Anthropic.APIConnectionError ? 'could not reach Anthropic' : 'Anthropic returned an error');
}

/** 一輪回答 → 網頁讀得懂的 output。第一項是原文，下一輪要照樣送回來；其餘標 from，只供網頁讀 */
export function toOutput(content, { json, refused }) {
  let text = '', notes = []; const out = [{ type: 'claude', content }], T = content.filter(b => b.type === 'text');
  if (json) text = T.at(-1)?.text ?? '';
  else for (const b of T) { const start = text.length; text += b.text; for (const c of b.citations ?? []) if (c.type === 'web_search_result_location') notes.push({ type: 'url_citation', url: c.url, title: c.title || c.url, start_index: start, end_index: text.length }); }
  if (refused) out.push({ type: 'message', role: 'assistant', from: 'claude', content: [{ type: 'refusal', refusal: 'declined' }] });
  else if (text) out.push({ type: 'message', role: 'assistant', from: 'claude', content: [{ type: 'output_text', text, annotations: notes }] });
  for (const b of content) if (b.type === 'tool_use') out.push({ type: 'function_call', from: 'claude', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }); return out;
}

const UPSTREAM_IDLE = 10 * 60000;
export function createClaude({ cfg, budget, pingMs = 15000 }) {
  let client = null; const open = () => client ??= new Anthropic({ apiKey: cfg.claudeKey, authToken: null, baseURL: cfg.anthropic, maxRetries: 2, timeout: 55 * 60000, logLevel: 'off' });
  return async function claude(c) {
    const b = await c.json(32 * 1024 * 1024), task = b.task === undefined ? 'other' : b.task; if (typeof task !== 'string' || !/^[a-z0-9-]{1,24}$/.test(task)) bad('malformed task', 'task');
    if (!cfg.claudeKey) throw new Fail('upstream_key', 'no Anthropic API key is configured', { by: 'claude', upstream: 'none' });
    const req = buildRequest(b), json = !!req.output_config.format, inTok = guessInput([b.input, b.system, b.context, b.tools, b.schema]) * 1.2; Object.assign(c.note, { task, model: CLAUDE });
    const hold = await budget.reserve(claudeGuess(CLAUDE, inTok, req.max_tokens), 60 * 60000), { res } = c; let usd = 0, idle = false, beat = null, chars = 0, began = 0, live = false, lastAt = Date.now(), curStream = null;
    const send = (type, v) => { idle = false; if (!res.destroyed && !res.writableEnded) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`); };
    const start = () => { if (res.headersSent) return; res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' }); res.flushHeaders(); beat = setInterval(() => { if (live && Date.now() - lastAt > UPSTREAM_IDLE) { curStream?.abort?.(); return; } if (idle && !res.destroyed && !res.writableEnded) res.write(': ping\n\n'); idle = true; }, pingMs); };
    const total = { input_tokens: 0, output_tokens: 0 }; let done = [], messages = req.messages, last = null;
    try {
      for (let turn = 0, again = 0; ; ) {
        chars = 0; began = lastAt = Date.now(); live = true; const s = curStream = open().beta.messages.stream({ ...req, messages }, { signal: c.signal });
        for await (const e of s) {
          lastAt = Date.now(); start(); if (e.type === 'content_block_start' && e.content_block.type === 'server_tool_use') send('response.output_item.added', { output_index: 0, item: { type: 'web_search_call' } });
          else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { chars += e.delta.text.length; send('response.output_text.delta', { output_index: 0, content_index: 0, delta: e.delta.text }); }
        }
        last = await s.finalMessage(); live = false; curStream = null; start(); usd += claudeCost(last); const u = last.usage; total.input_tokens += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); total.output_tokens += u.output_tokens;
        if (last.stop_reason === 'schema_enforcement_failed' && again++ < 1) continue; // 格式對不上的一份要整份丟掉，重做一次
        done = [...done, ...last.content]; if (last.stop_reason !== 'pause_turn' || ++turn > 6) break;
        messages = [...req.messages, { role: 'assistant', content: done }]; // 上網查得久會停一停，照樣送回去就會接着做
      }
      const why = last.stop_reason; Object.assign(c.note, { in: total.input_tokens, out: total.output_tokens, end: why }); await finish();
      if (why === 'schema_enforcement_failed') send('error', { code: 'bad_output', message: 'the answer did not match the schema', by: 'claude' });
      else { const cut = !['end_turn', 'stop_sequence', 'tool_use', 'refusal'].includes(why), type = cut ? 'response.incomplete' : 'response.completed'; send(type, { response: { model: last.model, output: toOutput(done, { json, refused: why === 'refusal' }), usage: total, ...(cut && { incomplete_details: { reason: 'max_output_tokens' } }) } }); }
      if (!res.destroyed && !res.writableEnded) res.end();
    } catch (e) {
      // 中途停了的一輪沒有用量：思考不會送出來，所以連時間也計算在內，寧可高估
      if (live && res.headersSent) usd += claudeGuess(CLAUDE, inTok, Math.max(chars * 1.2, (Date.now() - began) / 1000 * 60)); await finish();
      if (c.signal.aborted) throw Object.assign(new Error('client gone'), { gone: true }); const f = claudeFail(e); if (!res.headersSent) throw f;
      Object.assign(c.note, { err: f.code, up: f.extra.upstream }); send('error', { code: f.code, message: f.message, by: 'claude', ...(f.extra.model && { model: f.extra.model }), ...(f.extra.retry && { retry: f.extra.retry }), ...(f.extra.upstream && { upstream: f.extra.upstream }) }); if (!res.destroyed && !res.writableEnded) res.end();
    } finally { clearInterval(beat); curStream = null; }
    async function finish() { if (finish.done) return; finish.done = true; c.note.usd = usd; await budget.settle(hold, { usd, task, model: CLAUDE }).catch(() => { c.note.booked = false; }); }
  };
}
