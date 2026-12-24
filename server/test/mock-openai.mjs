import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { accept } from './ws.mjs';
import { mockClaude } from './mock-claude.mjs';
/*
 * 假的 OpenAI，形狀按 2026 年 12 月的文件。只供測試。
 *
 * 在最後一則使用者文字裏寫 MOCK:<名稱> 可以觸發：
 *   串流前的錯誤  quota spend busy overload region key scope model verify blocked param error
 *   串流中的情形  refusal failed incomplete errorevent cut slow think search tool（或 tool:函數名）
 *   朗讀（寫在 text 裏）  add answer skip（只有第一次）、addalways、noaudio、voicequota
 * 另有控制端點，給另一個程序的瀏覽器測試用：
 *   POST /__mock/next  {path?,times?, status,json,headers} 下一個請求回這個錯誤；或 {text} {json} {tool:{name,args}} 指定下一次 responses 的內容；{hear:"…"} 指定下一次聽寫
 *   GET /__mock/log    最近 200 個請求；POST /__mock/reset 清空
 */
const MODELS = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-live-1.2', 'gpt-live-1.1', 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-audio-1.5', 'gpt-transcribe', 'gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'text-embedding-3-large'];
const err = (status, code, message, type = 'invalid_request_error', param = null, headers = {}) => ({ status, json: { error: { message, type, param, code } }, headers });
const ERRORS = {
  quota: err(429, 'credit_balance_exhausted', 'You have no credits. See billing for org-SECRETORG.', 'insufficient_quota'), spend: err(429, 'api_key_spend_limit_exceeded', 'Key limit reached', 'insufficient_quota'),
  busy: err(429, 'rate_limit_exceeded', 'Rate limit reached', 'requests', null, { 'retry-after-ms': '2500' }), overload: err(503, 'server_is_overloaded', 'Overloaded', 'server_error', null, { 'retry-after': '7' }),
  region: err(403, null, 'Country, region, or territory not supported'), key: err(401, 'invalid_api_key', 'Incorrect API key provided: sk-proj-abcd****wxyz.'), scope: err(403, null, 'You have insufficient permissions for this operation. Missing scopes: model.request.'),
  model: err(404, 'model_not_found', 'The model does not exist or you do not have access to it.'), verify: err(400, null, 'Your organization must be verified to generate reasoning summaries.', 'invalid_request_error', 'reasoning.summary'),
  blocked: err(400, 'invalid_prompt', 'Your prompt was flagged: <user text>'), param: err(400, 'unsupported_parameter', 'Unsupported parameter: temperature', 'invalid_request_error', 'temperature'), error: err(500, null, 'The server had an error', 'server_error'),
};
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const WEBP = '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';

// —— 按 schema 造假資料 ——
const JA = ['山路を登りながら、こう考えた。', '名前はまだ無い。', '雨が降ってきたので、傘を差した。', '先生は静かに本を閉じた。', '道に迷ったが、人に尋ねて帰れた。'];
const ZH = ['（測試）這裏的語氣比較委婉。', '（測試）留意助詞的分別。', '（測試）整體通順，論據可以再具體。', '（測試）先找出主語，再看述語。', '（測試）這個詞在書面語較常用。'];
export function fake(schema, said = '', root = schema, key = '', i = 0, deep = 0) {
  if (!schema || typeof schema !== 'object' || deep > 12) return null;
  if (schema.$ref) return fake(schema.$ref.split('/').slice(1).reduce((o, k) => o?.[k], root), said, root, key, i, deep + 1);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) { const e = schema.enum.filter(x => x !== null); return e[i % e.length] ?? null; }
  if (schema.anyOf) return fake(schema.anyOf.find(s => s.type !== 'null') ?? schema.anyOf[0], said, root, key, i, deep + 1);
  const t = [schema.type].flat().find(x => x !== 'null');
  if (t === 'object') return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, fake(s, said, root, k, i, deep + 1)]));
  if (t === 'array') { const n = Math.max(schema.minItems ?? 0, Math.min(schema.maxItems ?? 2, 2)); return Array.from({ length: n }, (_, j) => fake(schema.items, said, root, key, j, deep + 1)); }
  if (t === 'integer' || t === 'number') { const lo = schema.minimum ?? 0, hi = schema.maximum ?? lo + 10, v = lo + (hi - lo) * 0.7; return t === 'integer' ? Math.round(v) : v; }
  if (t === 'boolean') return /^(ok|right|correct|exists|good)/i.test(key);
  if (t === 'string') {
    if (schema.format === 'date') return '2026-12-22'; if (schema.format === 'date-time') return '2026-12-22T09:00:00Z';
    const parts = said.split(/(?<=[。！？\n])/).map(s => s.trim()).filter(s => s && !/MOCK:/.test(s)); // 引文欄位抄使用者說過的句子，前端核對引文時才會通過
    let s = /quote|from|orig|said|transcript|heard|src|line/i.test(key) && parts.length ? parts[i % parts.length] : /ja|jp|yomi|reading|sentence|better|to$|title|model|example/i.test(key) ? JA[i % JA.length] : ZH[(i + key.length) % ZH.length];
    if (schema.minLength) s = s.padEnd(schema.minLength, '。'); return schema.maxLength ? s.slice(0, schema.maxLength) : s;
  }
  return null;
}
/** 逐字聲調不同的「嘟」聲；每個字 0.11 秒 */
export function tone(text, ms = [...text].length * 110) {
  const n = Math.round(24 * ms), b = Buffer.alloc(n * 2); let p = 0;
  for (let i = 0; i < n; i++) { const c = text.charCodeAt(Math.floor(i / 2640) % text.length) || 60; p += 2 * Math.PI * (200 + c % 160) / 24000; b.writeInt16LE(Math.round(Math.sin(p) * 5000 * Math.min(1, (i % 2640) / 200)), i * 2); }
  return b;
}
function wav(pcm) { const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); }
/** 由 offer 造出瀏覽器肯接受的 answer；只是格式正確，不會真的接通 */
export function answer(offer) {
  const out = []; let media = false;
  for (const l of offer.split(/\r?\n/)) {
    if (!l || /^a=(candidate|end-of-candidates|ice-|setup|ssrc|msid|fingerprint|extmap-allow-mixed)/.test(l) || (!media && /^[oc]=/.test(l))) { if (/^o=/.test(l)) out.push('o=- 1 1 IN IP4 127.0.0.1'); continue; }
    if (l.startsWith('m=')) { media = true; out.push(l.replace(/^(m=\w+) \d+/, '$1 9')); continue; }
    if (/^a=(sendrecv|sendonly|recvonly)$/.test(l)) { out.push(l === 'a=sendonly' ? 'a=recvonly' : l); continue; }
    out.push(l); if (l.startsWith('c=')) out.push('a=ice-ufrag:mock', 'a=ice-pwd:mockmockmockmockmockmock', 'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'), 'a=setup:active');
  }
  return out.join('\r\n') + '\r\n';
}
const lastText = input => { if (typeof input === 'string') return input; const u = [...(input ?? [])].reverse().find(x => x?.role === 'user' || x?.type === 'function_call_output'); return !u ? '' : typeof u.content === 'string' ? u.content : (u.content ?? []).map(p => p.text ?? '').join('\n'); };
const has = (input, type) => JSON.stringify(input ?? '').includes(`"type":"${type}"`);

/** say、hear：單元測試可以換掉朗讀和聽寫的結果 */
export async function createMock({ port = 0, host = '127.0.0.1', pace = 2, say, hear, key = '' } = {}) {
  const log = [], queue = [], live = new Map(), sockets = new Set(), count = new Map(), m = { log, live, say, hear, models: [...MODELS], active: 0, aborted: 0 };
  const take = f => { const i = queue.findIndex(f); if (i < 0) return null; const q = queue[i]; if (!(--q.times > 0)) queue.splice(i, 1); return q; };
  m.next = q => { queue.push({ times: 1, ...q }); };
  const put = (res, status, v, headers = {}) => { const b = Buffer.from(JSON.stringify(v)); res.writeHead(status, { 'Content-Type': 'application/json', 'x-request-id': 'req_mock', ...headers }); res.end(b); };

  async function responses(b, res) {
    const said = lastText(b.input), hit = /MOCK:([a-z]+)(?::([\w-]+))?/.exec(said), what = hit?.[1] ?? '';
    if (ERRORS[what]) return put(res, ERRORS[what].status, ERRORS[what].json, ERRORS[what].headers);
    if (!m.models.includes(b.model)) return put(res, 404, ERRORS.model.json);
    if (b.model === 'gpt-6.3-astra' && b.reasoning?.effort === 'none') return put(res, 400, ERRORS.param.json);
    if (has(b.input, 'input_audio') && b.model !== 'gpt-6.3-astra') return put(res, 400, err(400, 'invalid_value', 'This model does not support audio input').json);
    const q = take(x => x.text !== undefined || x.tool || (x.json && !x.status)), id = 'resp_' + Math.random().toString(36).slice(2, 12), fmt = b.text?.format;
    const fns = (b.tools ?? []).filter(t => t.type === 'function'), named = q?.tool?.name ?? (what === 'tool' && hit[2]) ?? b.tool_choice?.name;
    const call = !has(b.input.at?.(-1), 'function_call_output') && fns.length && (q?.tool || what === 'tool' || b.tool_choice === 'required' || b.tool_choice?.type === 'function') ? fns.find(f => f.name === named) ?? fns[0] : null;
    const web = (b.tools ?? []).some(t => t.type === 'web_search') && (what === 'search' || !fns.length);
    let text = q?.text ?? (q?.json ? JSON.stringify(q.json) : fmt?.type === 'json_schema' ? JSON.stringify(fake(fmt.schema, said)) : `（測試回覆）你剛才寫的是「${said.replace(/\s+/g, ' ').slice(0, 40)}」。\n\n例えば、「${JA[said.length % JA.length]}」のように使います。${web ? '\n\n資料來源見下。' : ''}`);
    let n = 0; const send = (type, v) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: n++, ...v })}\n\n`);
    const shell = { id, object: 'response', created_at: 1766394000, status: 'in_progress', error: null, incomplete_details: null, model: b.model, output: [], service_tier: 'default', store: false, usage: null };
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-request-id': 'req_mock' }); let gone = false; m.active++; res.on('close', () => { m.active--; if (!res.writableFinished) { gone = true; m.aborted++; } });
    send('response.created', { response: shell }); send('response.in_progress', { response: shell }); if (what === 'think') await wait(m.think ?? 3000);
    const output = [{ id: 'rs_1', type: 'reasoning', summary: [], encrypted_content: 'gAAA' + Buffer.from(id).toString('base64') }]; send('response.output_item.added', { output_index: 0, item: output[0] }); send('response.output_item.done', { output_index: 0, item: output[0] });
    const input = Math.ceil(JSON.stringify(b.input).length / 3), done = (status, extra = {}) => ({ ...shell, status, completed_at: 1766394001, output, usage: { input_tokens: input, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: text.length + 64, output_tokens_details: { reasoning_tokens: 64 }, total_tokens: input + text.length + 64 }, tool_usage: { web_search: { num_requests: web ? 1 : 0 } }, ...extra });
    if (what === 'failed') { send('response.failed', { response: { ...shell, status: 'failed', error: { code: 'server_error', message: 'The model failed.' } } }); return res.end(); }
    if (what === 'errorevent') { send('error', { code: 'server_error', message: 'Something broke', param: null }); return res.end(); }
    if (call) {
      const item = { id: 'fc_1', type: 'function_call', status: 'completed', call_id: 'call_' + id.slice(5), name: call.name, arguments: JSON.stringify(q?.tool?.args ?? fake(call.parameters, said)) }; output.push(item);
      send('response.output_item.added', { output_index: 1, item: { ...item, arguments: '', status: 'in_progress' } }); send('response.function_call_arguments.delta', { item_id: 'fc_1', output_index: 1, delta: item.arguments }); send('response.function_call_arguments.done', { item_id: 'fc_1', output_index: 1, arguments: item.arguments }); send('response.output_item.done', { output_index: 1, item });
      send('response.completed', { response: done('completed') }); return res.end();
    }
    if (web) { const w = { id: 'ws_1', type: 'web_search_call', status: 'completed', action: { type: 'search', query: 'mock', sources: [{ type: 'url', url: 'https://www.bunka.go.jp/' }] } }; send('response.web_search_call.in_progress', { item_id: 'ws_1', output_index: 1 }); send('response.web_search_call.completed', { item_id: 'ws_1', output_index: 1 }); output.push(w); send('response.output_item.done', { output_index: 1, item: w }); }
    const at = output.length, loc = { item_id: 'msg_1', output_index: at, content_index: 0 }, refuse = what === 'refusal'; if (refuse) text = '抱歉，這個內容我不能協助。';
    send('response.output_item.added', { output_index: at, item: { id: 'msg_1', type: 'message', status: 'in_progress', role: 'assistant', phase: 'final_answer', content: [] } });
    const stop = what === 'incomplete' || what === 'cut' ? Math.ceil(text.length / 2) : text.length, chars = [...text.slice(0, stop)];
    for (let i = 0; i < chars.length && !gone; i += 5) { send(refuse ? 'response.refusal.delta' : 'response.output_text.delta', { ...loc, delta: chars.slice(i, i + 5).join(''), logprobs: [] }); await wait(what === 'slow' ? 120 : pace); }
    if (gone) return; if (what === 'cut') return res.destroy(); text = text.slice(0, stop);
    const notes = web ? [{ type: 'url_citation', start_index: Math.max(0, text.length - 5), end_index: text.length, url: 'https://www.bunka.go.jp/', title: '文化庁' }] : [];
    if (web) send('response.output_text.annotation.added', { ...loc, annotation_index: 0, annotation: notes[0] });
    send(refuse ? 'response.refusal.done' : 'response.output_text.done', { ...loc, [refuse ? 'refusal' : 'text']: text });
    const msg = { id: 'msg_1', type: 'message', status: what === 'incomplete' ? 'incomplete' : 'completed', role: 'assistant', phase: 'final_answer', content: [refuse ? { type: 'refusal', refusal: text } : { type: 'output_text', text, annotations: notes, logprobs: [] }] }; output.push(msg); send('response.output_item.done', { output_index: at, item: msg });
    what === 'incomplete' ? send('response.incomplete', { response: { ...done('incomplete'), usage: null, incomplete_details: { reason: 'max_output_tokens' } } }) : send('response.completed', { response: done('completed') }); res.end();
  }
  /** 朗讀的逐字稿：預設照讀，可以用記號或 say 令它讀錯 */
  function speech(text, engine) {
    const n = (count.get(text) ?? 0) + 1; count.set(text, n); if (m.say) return m.say(text, { engine, n });
    const w = /MOCK:([a-z]+)/.exec(text)?.[1]; if (w === 'addalways' || (w === 'add' && n === 1)) return 'はい、読みます。' + text; if (w === 'answer' && n === 1) return '三です。'; if (w === 'skip' && n === 1) return text.slice(0, Math.ceil(text.length / 2)); return text;
  }
  const spoken = said => ({ total_tokens: 0, input_tokens: 150, output_tokens: said.length * 4, input_token_details: { text_tokens: 150, audio_tokens: 0, cached_tokens: 0 }, output_token_details: { text_tokens: said.length, audio_tokens: said.length * 3 } });

  const claude = mockClaude({ m, take, fake, put, wait });
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname, box = []; for await (const c of req) box.push(c); const raw = Buffer.concat(box);
    let body = null; if (/json/.test(req.headers['content-type'] ?? '')) try { body = JSON.parse(raw); } catch { /* 留空 */ }
    if (path.startsWith('/__mock/')) { if (path.endsWith('next')) m.next(body); if (path.endsWith('reset')) { queue.length = log.length = 0; count.clear(); } return put(res, 200, path.endsWith('log') ? log : { ok: true }); }
    let form = null; if (/multipart/.test(req.headers['content-type'] ?? '')) form = await new Response(raw, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    log.push({ path, method: req.method, authorized: !!req.headers.authorization, body: body ?? (form ? Object.fromEntries([...new Set(form.keys())].map(k => [k, form.getAll(k).map(v => (typeof v === 'string' ? v : { name: v.name, type: v.type, size: v.size }))])) : null) }); if (log.length > 200) log.shift();
    if (path === '/v1/messages') return claude(req, res, body);
    if (key ? req.headers.authorization !== `Bearer ${key}` : !req.headers.authorization) return put(res, 401, ERRORS.key.json);
    const planned = take(q => q.status && (!q.path || q.path === path)); if (planned) { if (planned.delay) await wait(planned.delay); return put(res, planned.status, planned.json ?? {}, planned.headers); }
    if (path === '/v1/models') return put(res, 200, { object: 'list', data: m.models.map(id => ({ id, object: 'model', created: 1, owned_by: 'openai', shutdown_date: null })) });
    if (path.startsWith('/v1/models/')) { const id = path.slice(11); return m.models.includes(id) ? put(res, 200, { id, object: 'model' }) : put(res, 404, ERRORS.model.json); }
    if (path === '/v1/responses' && body) return responses(body, res);
    if (path === '/v1/audio/transcriptions' && form) { const f = form.get('file'), h = take(q => q.hear !== undefined); return put(res, 200, { text: h?.hear ?? m.hear?.(form) ?? '吾輩は猫である。名前はまだ無い。', languages: [{ code: 'ja' }], usage: { type: 'duration', seconds: Math.max(1, Math.round(f.size / 6000)) } }); }
    if (path === '/v1/chat/completions' && body?.audio) {
      const text = body.messages.at(-1).content, said = speech(text, 'audio'); if (/MOCK:noaudio/.test(text)) return put(res, 200, { choices: [{ message: { role: 'assistant', content: '…', audio: null } }], usage: {} });
      return put(res, 200, { id: 'chatcmpl-1', object: 'chat.completion', model: body.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null, refusal: null, audio: { id: 'audio_1', data: wav(tone(said)).toString('base64'), expires_at: 1, transcript: said } } }], usage: { prompt_tokens: 150, completion_tokens: said.length * 4, total_tokens: 0, completion_tokens_details: { audio_tokens: said.length * 3, text_tokens: said.length } } });
    }
    if (/^\/v1\/images\/(generations|edits)$/.test(path) && body) {
      const w = /MOCK:([a-z]+)/.exec(body.prompt)?.[1]; if (w === 'blocked') return put(res, 400, { error: { type: 'image_generation_user_error', code: 'moderation_blocked', message: 'Rejected: <prompt>', moderation_details: { moderation_stage: 'input', categories: ['x'] } } }); if (ERRORS[w]) return put(res, ERRORS[w].status, ERRORS[w].json, ERRORS[w].headers);
      await wait(m.draw ?? 300); return put(res, 200, { created: 1, model: body.model, size: body.size, quality: body.quality, output_format: 'webp', data: [{ b64_json: WEBP }], usage: { input_tokens: 50 + 800 * (body.images?.length ?? 0), output_tokens: 1372, total_tokens: 0, input_tokens_details: { text_tokens: 50, image_tokens: 800 * (body.images?.length ?? 0) } } });
    }
    if (path === '/v1/live/sessions' && body) { if (!m.models.includes(body.session?.model)) return put(res, 400, err(400, 'invalid_model', 'bad model').json); const id = 'live_' + Math.random().toString(36).slice(2, 12); live.set(id, { session: body.session, start: Date.now(), ears: new Set(), open: true, seconds: null }); return put(res, 201, { session: { id }, transport: { type: 'webrtc', sdp: answer(body.transport.sdp) } }); }
    put(res, 404, err(404, 'not_found', 'Unknown endpoint').json);
  });
  server.on('upgrade', (req, socket) => {
    const u = new URL(req.url, 'http://x'), refuse = s => socket.end(`HTTP/1.1 ${s} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`); log.push({ path: u.pathname + u.search, method: 'WS', authorized: !!req.headers.authorization, body: [] }); const mine = log.at(-1).body;
    if (!req.headers.authorization) return refuse(401); sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    if (u.pathname === '/v1/realtime') {
      if (!m.models.includes(u.searchParams.get('model')) || take(q => q.path === '/v1/realtime' && q.refuse)) return refuse(404);
      const ws = accept(req, socket, async t => {
        const e = JSON.parse(t); mine.push(e); if (e.type === 'session.update') return ws.send({ type: 'session.updated', session: e.session }); if (e.type !== 'response.create') return;
        const text = e.response.input[0].content[0].text; if (/MOCK:voicequota/.test(text)) return ws.send({ type: 'error', error: { type: 'insufficient_quota', code: 'credit_balance_exhausted', message: 'x', param: null } });
        const said = speech(text, 'realtime'), pcm = /MOCK:noaudio/.test(text) ? Buffer.alloc(4800) : tone(said); ws.send({ type: 'response.created', response: { id: 'resp_1' } }); await wait(m.speakDelay ?? 0);
        for (let i = 0; i < pcm.length; i += 9600) ws.send({ type: 'response.output_audio.delta', response_id: 'resp_1', delta: pcm.subarray(i, i + 9600).toString('base64') });
        ws.send({ type: 'response.output_audio.done' }); ws.send({ type: 'response.output_audio_transcript.done', transcript: said }); ws.send({ type: 'response.done', response: { object: 'realtime.response', id: 'resp_1', status: 'completed', status_details: null, usage: spoken(said) } });
      }); ws.send({ type: 'session.created', session: {} }); return;
    }
    const id = /^\/v1\/live\/sessions\/([^/]+)\/attach$/.exec(u.pathname)?.[1], s = live.get(id); if (!s?.open) return refuse(404);
    const ws = accept(req, socket, t => { const e = JSON.parse(t); mine.push(e); if (e.type === 'session.close') m.endLive(id, 'close_requested'); }, () => s.ears.delete(ws)); s.ears.add(ws);
  });
  m.emit = (id, e) => { for (const w of live.get(id).ears) w.send(e); };
  m.endLive = (id, reason) => { const s = live.get(id); if (!s.open) return; s.open = false; m.emit(id, { type: 'session.closed', event_id: 'evt_end', reason, session: { id }, usage: { seconds: s.seconds ?? Math.round((Date.now() - s.start) / 1000) } }); for (const w of s.ears) w.close(); };
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  m.port = server.address().port; m.url = `http://${host}:${m.port}`;
  m.close = () => new Promise(ok => { for (const s of sockets) s.destroy(); server.close(ok); server.closeAllConnections(); }); return m;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { const m = await createMock({ port: Number(process.env.MOCK_PORT) || 8788 }); console.log(m.url); }
