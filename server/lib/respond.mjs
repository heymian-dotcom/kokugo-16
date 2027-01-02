import { Fail, fail } from './errors.mjs';
import { upstreamFail } from './openai.mjs';
import { TIER, textCost, textGuess } from './prices.mjs';
import { isObj } from './util.mjs';

export const TEXT_MODEL = /^gpt-\d+(\.\d+)?(-(astra|sol|terra|luna|pro|mini))?$/;
// 不在這裏的欄位一律不送：store、background、previous_response_id、conversation、safety_identifier 等由後端決定
const KEEP = ['model', 'input', 'instructions', 'reasoning', 'text', 'tools', 'tool_choice', 'parallel_tool_calls', 'max_output_tokens', 'max_tool_calls',
  'temperature', 'top_p', 'include', 'truncation', 'prompt_cache_options', 'prompt_cache_key', 'service_tier', 'metadata', 'context_management', 'stream_options', 'image'];
const TOOLS = new Set(['function', 'web_search']);
/** 工具白名單；即時語音的後端模型也用同一套 */
export function checkTools(tools, param = 'tools') {
  if (tools === undefined || tools === null) return;
  if (!Array.isArray(tools) || tools.length > 64 || tools.some(t => !isObj(t) || !TOOLS.has(t.type))) fail('bad_request', 'only function and web_search tools are allowed', { param });
}
const checkReasoning = (r, param) => { if (r?.experimental) fail('bad_request', 'persistent reasoning is not allowed', { param }); };
// 後兩種可以在對話中途改設定，所以和最外層用同一套規則。其餘（mcp_*、tool_search_output、shell_call…）都帶着白名單以外的工具，不收
const ITEMS = new Set(['message', 'reasoning', 'function_call', 'function_call_output', 'web_search_call', 'compaction', 'additional_tools', 'configuration_update']);
function checkInput(input) {
  for (const x of input) {
    if (!isObj(x) || !ITEMS.has(x.type ?? 'message')) fail('bad_request', 'this kind of input item is not allowed', { param: 'input' });
    checkTools(x.tools, 'input'); checkReasoning(x.reasoning, 'input');
  }
}
export function cleanRespond(b) {
  if (typeof b.model !== 'string' || !TEXT_MODEL.test(b.model)) fail('bad_request', 'this model is not allowed', { param: 'model' });
  if (typeof b.input === 'string' ? !b.input : !Array.isArray(b.input) || !b.input.length) fail('bad_request', 'input is required', { param: 'input' });
  if (b.service_tier !== undefined && b.service_tier !== null && (typeof b.service_tier !== 'string' || !Object.hasOwn(TIER, b.service_tier))) fail('bad_request', 'unsupported service_tier', { param: 'service_tier' });
  checkTools(b.tools); checkReasoning(b.reasoning, 'reasoning.experimental'); if (Array.isArray(b.input)) checkInput(b.input);
  const out = {}; for (const k of KEEP) if (b[k] !== undefined) out[k] = b[k];
  return { stream_options: { include_obfuscation: false }, ...out, store: false, stream: true };
}

/** 粗略估算輸入 token：中日文約每字 1.1，英文約每四字 1；圖、聲音、檔案按大小 */
export function guessInput(x, depth = 0) {
  if (typeof x === 'string') { let wide = 0; for (let i = 0; i < x.length; i++) if (x.charCodeAt(i) > 0x2e7f) wide++; return wide * 1.1 + (x.length - wide) / 4; }
  if (!x || typeof x !== 'object' || depth > 40) return 1;
  if (x.type === 'input_image') return x.detail === 'low' ? 400 : x.detail === 'high' ? 3000 : Math.min(15000, 3000 + (x.image_url?.length || 0) / 200);
  if (x.type === 'input_audio') return Math.min(24000, 200 + (x.audio_url?.length || 0) / (/wav|pcm/.test(String(x.audio_url).slice(0, 30)) ? 2100 : 300));
  if (x.type === 'input_file') return Math.min(200000, 2000 + (x.file_data?.length || 0) / 60);
  let n = 4; for (const v of Object.values(x)) n += guessInput(v, depth + 1); return n;
}

const DONE = new Set(['response.completed', 'response.incomplete', 'response.failed', 'error']);
/** 邊轉發邊看：找出終結事件和已經輸出了多少字 */
export function watchSSE() {
  const dec = new TextDecoder(); let buf = '', skip = false;
  const seen = { end: null, response: null, chars: 0, clean: true };
  return {
    seen,
    push(chunk) {
      buf = (buf + dec.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const block = buf.slice(0, i); buf = buf.slice(i + 2); if (!skip) look(block); skip = false; }
      if (buf.length > 32e6) { buf = ''; skip = true; } // 不可能有這麼大的事件，免得佔滿記憶體
      seen.clean = !buf;
    },
  };
  function look(block) {
    const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n'); if (!data) return;
    let e; try { e = JSON.parse(data); } catch { return; }
    if (typeof e?.delta === 'string') seen.chars += e.delta.length;
    if (DONE.has(e?.type)) { seen.end = e.type; seen.response = e.response ?? null; }
  }
}

const UPSTREAM_IDLE = 10 * 60000;
export function createRespond({ up, budget, pingMs = 15000 }) {
  return async function respond(c) {
    const b = await c.json(32 * 1024 * 1024), task = b.task === undefined ? 'other' : b.task;
    if (typeof task !== 'string' || !/^[a-z0-9-]{1,24}$/.test(task)) fail('bad_request', 'malformed task', { param: 'task' });
    const body = { ...cleanRespond(b), safety_identifier: up.safetyId }, model = body.model;
    const inTok = guessInput([body.input, body.instructions, body.tools, body.text]), outMax = Number.isFinite(body.max_output_tokens) ? Math.min(128000, Math.max(16, Math.round(body.max_output_tokens))) : 25000;
    if (body.max_output_tokens !== undefined) body.max_output_tokens = outMax;
    Object.assign(c.note, { task, model });
    const hold = await budget.reserve(textGuess(model, inTok, outMax, body.service_tier), 60 * 60000);
    let usd = 0;
    try {
      // 模型想得久時，上游會先回標頭再慢慢送事件，所以等標頭只需要兩分鐘
      const r = await up.open('/v1/responses', { json: body, signal: c.signal });
      if (r.statusCode !== 200) throw upstreamFail(r.statusCode, (await up.read(r, 1e6, 10000)).toString('utf8'), r.headers, model);
      const w = watchSSE(), { res } = c;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' }); res.flushHeaders();
      // 深思時可以幾分鐘沒有輸出。每 15 秒在事件之間插一行註解，免得中途的網絡設備當作斷線；但上游太久完全沒訊號就主動中斷
      let idle = false, lastAt = Date.now();
      const beat = setInterval(() => {
        if (Date.now() - lastAt > UPSTREAM_IDLE) { r.destroy(new Error('upstream idle timeout')); return; }
        if (idle && w.seen.clean && !res.destroyed && !res.writableEnded) res.write(': ping\n\n');
        idle = true;
      }, pingMs);
      let broke = false;
      try {
        for await (const chunk of r) { idle = false; lastAt = Date.now(); w.push(chunk); if (!res.write(chunk) && !c.signal.aborted) await new Promise(ok => { const go = () => { res.off('drain', go); c.signal.removeEventListener('abort', go); ok(); }; res.on('drain', go); c.signal.addEventListener('abort', go); }); }
      } catch { broke = true; } finally { clearInterval(beat); }
      const { end, response, chars } = w.seen;
      // 沒有 usage 的情形（客戶端取消、上游中斷、失敗）：輸入照估算，輸出按已經見到的字；被長度截斷的按上限計
      const cut = end === 'response.incomplete' && response?.incomplete_details?.reason === 'max_output_tokens';
      usd = textCost(response?.model && TEXT_MODEL.test(response.model) ? response.model : model, response) ?? textGuess(model, inTok, cut ? outMax : chars * 1.1 + (end ? 0 : 500), body.service_tier);
      Object.assign(c.note, { in: response?.usage?.input_tokens, out: response?.usage?.output_tokens, end: end ?? (c.signal.aborted ? 'aborted' : 'cut') });
      await finish();
      if (!res.writableEnded && !res.destroyed) {
        if (!end && !c.signal.aborted) res.write(`${w.seen.clean ? '' : '\n\n'}event: error\ndata: ${JSON.stringify({ type: 'error', code: 'stream_cut', message: 'the stream from OpenAI ended early', param: null })}\n\n`);
        res.end();
      }
      if (broke && !r.destroyed) r.destroy();
    } catch (e) { await finish(); if (e.gone || !c.res.headersSent) throw e; c.res.destroy(); throw e instanceof Fail ? e : new Error('stream failed'); }
    async function finish() { if (finish.done) return; finish.done = true; c.note.usd = usd; await budget.settle(hold, { usd, task, model }).catch(() => { c.note.booked = false; }); }
  };
}
