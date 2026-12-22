import { api, onCloud, CloudError } from './cloud.js';
// AI 核心：選模型、串流、工具往返、聲音、圖像、錄音、影相。約定見 server/DESIGN.md 第 3 節。
// 模型輸出一律是不可信文字，要經 html`` 或 textContent 才可以放上畫面。

/** 每個角色的模型，按次序後備。ear：能直接聽聲音的只有一個，沒有後備 */
export const MODELS = {
  best: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'],
  main: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.3-astra'],
  fast: ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-sol'],
  tiny: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
  ear: ['gpt-6.3-astra'],
};
const NO_KEY = 'kokugo16.nomodel', DAY = 86400000;
let have = null, asked = null, no = {};
try { no = JSON.parse(localStorage.getItem(NO_KEY) || '{}'); } catch { /* 當作沒有 */ }
const denied = m => (no[m] || 0) > Date.now();
/** 對照帳戶可用的模型；問不到就照預設次序試 */
export const models = () => asked ||= api('/v1/models', { wait: 20000 }).then(L => { have = Array.isArray(L) && L.length ? new Set(L) : null; return have ? [...have] : []; }).catch(() => { asked = null; return []; });
const choices = role => { const L = MODELS[role] || [role]; const ok = L.filter(m => (!have || have.has(m)) && !denied(m)); return [...ok, ...L.filter(m => !ok.includes(m))]; };
/** 這個角色現在會用哪個模型 */
export const modelFor = role => choices(role)[0];
onCloud(() => { have = asked = null; for (const u of urls.values()) u.then(URL.revokeObjectURL, () => {}); urls.clear(); said.clear(); });

// —— 錯誤 ——
const MSG = {
  offline: '連不上後端，檢查網絡後再試。', cancelled: '', login_required: '登入已過期，請重新登入。', bad_request: '這個要求後端不接受，可能是內容格式不對。', not_found: '找不到這份資料。', conflict: '另一個分頁或裝置正在做同一件事，稍後再試。', forbidden: '後端拒絕了這個要求。',
  too_large: '內容太大，縮短或分開幾次再試。', budget: '本月用量已到你設定的上限。可以在「登入與安全」調高。', rate_limited: '問得太頻密，過一會再試。', reauth_required: '這一步要再確認一次是你本人。',
  upstream_key: 'OpenAI 金鑰無效或已撤銷。重新執行部署程式，選「更換 OpenAI 金鑰」。', upstream_quota: 'OpenAI 帳戶的餘額用完，或到了帳單上限，請到 OpenAI 的帳單頁處理。', upstream_region: 'OpenAI 表示後端所在的地區不受支援。', upstream_model: '你的 OpenAI 帳戶沒有使用這個模型的權限。', upstream_verify: '要先在 OpenAI 後台核實機構身分，才可以用這項功能。',
  upstream_refused: 'AI 老師沒有回答這個內容，換個寫法試試。', refused: 'AI 老師沒有回答這個內容，換個寫法試試。', upstream_busy: 'OpenAI 那邊太忙，過一會再試。', upstream_error: 'OpenAI 那邊出了問題，稍後再試。',
  incomplete: '回答太長，未寫完就停了，縮短內容再試。', interrupted: '連線中途斷了，回答未完成，再試一次。', bad_json: '這次的回覆格式亂了，再試一次。', empty: 'AI 老師沒有寫出內容，再試一次。', timeout: '等了很久仍未有回覆，再試一次。', too_many_steps: '老師查資料查得太久，換個問法再試。',
  mic_denied: '沒有使用咪高峰的權限，請在瀏覽器設定允許這個網站使用咪高峰。', mic_missing: '這部裝置找不到咪高峰。', mic_failed: '咪高峰開不到，可能有其他程式正在使用。', bad_audio: '這段錄音解不開，再錄一次。', bad_image: '這張相片打不開，換一張 JPEG 或 PNG 再試。', gesture: '瀏覽器擋住了自動播放，再按一次。', bad_media: '聲音播放不到，再試一次。',
};
/** 錯誤 → 給使用者看的中文；cancelled 是空字串（自己按了取消，不用說） */
export function aiMessage(e) {
  if (e?.code === 'rate_limited' && e.retry > 0) return `問得太頻密，${e.retry < 90 ? Math.ceil(e.retry) + ' 秒' : Math.ceil(e.retry / 60) + ' 分鐘'}後再試。`;
  if (e?.code === 'upstream_model' && e.model) return `你的 OpenAI 帳戶沒有使用 ${e.model} 的權限。`;
  return MSG[e?.code] ?? '出了問題，稍後再試。';
}
/** 串流開始後的上游錯誤碼 → 本站的錯誤碼 */
function upstream(err = {}) {
  const c = String(err.code || err.type || ''), code = /^(upstream_|budget)/.test(c) ? c : c === 'stream_cut' ? 'interrupted' : /rate_limit|slow_down|overloaded/.test(c) ? 'upstream_busy' : /credit|billing|spend_limit|usage_limit|quota/.test(c) ? 'upstream_quota' : /policy|invalid_prompt|moderation/.test(c) ? 'upstream_refused' : /model_not_found/.test(c) ? 'upstream_model' : /image/.test(c) ? 'bad_image' : /audio/.test(c) ? 'bad_audio' : 'upstream_error';
  return new CloudError(code, { message: c, model: err.model });
}

// —— Responses ——
/** 把 SSE 逐個事件交出來。字節可能在一個漢字、一行或 CRLF 的中間被切開 */
export async function* events(body, onByte) {
  const rd = body.getReader(), dec = new TextDecoder(); let buf = '';
  const read = b => { const d = b.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n'); if (!d || d === '[DONE]') return null; try { return JSON.parse(d); } catch { return null; } };
  try {
    for (;;) {
      const { done, value } = await rd.read(); onByte?.(); buf += done ? dec.decode() : dec.decode(value, { stream: true });
      let cut = buf.endsWith('\r') && !done ? buf.length - 1 : buf.length; const tail = buf.slice(cut); buf = buf.slice(0, cut).replace(/\r\n?/g, '\n');
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const ev = read(buf.slice(0, i)); buf = buf.slice(i + 2); if (ev) yield ev; }
      buf += tail; if (done) { const ev = read(buf); if (ev) yield ev; return; }
    }
  } finally { rd.cancel().catch(() => {}); }
}
/** strict schema 要求每個物件列齊 required 並禁止額外欄位；在這裏補上，寫功能時只要寫 properties */
export function tight(s) {
  if (Array.isArray(s)) return s.map(tight); if (!s || typeof s !== 'object') return s;
  const o = {}; for (const [k, v] of Object.entries(s)) o[k] = ['properties', '$defs'].includes(k) ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, tight(x)])) : ['items', 'anyOf'].includes(k) ? tight(v) : v;
  if (o.properties) { o.required = Object.keys(o.properties); o.additionalProperties = false; } return o;
}
const wait = (ms, signal) => new Promise((ok, bad) => { const stop = () => { clearTimeout(t); bad(new CloudError('cancelled')); }, t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms); if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true }); });
const QUIET = 150000; // 模型深思時可以幾分鐘沒有一個字，但後端每 15 秒會送一行註解；連註解也沒有就是斷了

/** 送一次，讀到終結事件為止 */
async function once(req, { signal, onText, onStep }) {
  const ac = new AbortController(), stop = () => ac.abort(); let quiet, late = false; signal?.addEventListener('abort', stop, { once: true }); if (signal?.aborted) throw new CloudError('cancelled');
  const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => { late = true; ac.abort(); }, QUIET); };
  try {
    alive(); const r = await api('/v1/respond', { body: req, raw: true, signal: ac.signal });
    const items = [], side = new Set(), parts = new Map(); let end = null, refusal = '';
    for await (const e of events(r.body, alive)) {
      const t = e.type;
      if (t === 'response.output_item.added') { if (e.item?.phase === 'commentary') side.add(e.output_index); if (e.item?.type === 'web_search_call') onStep?.({ kind: 'search' }); }
      else if (t === 'response.output_text.delta') { if (side.has(e.output_index)) continue; const k = e.output_index + ':' + e.content_index; parts.set(k, (parts.get(k) || '') + e.delta); onText?.({ text: [...parts.values()].join('\n'), delta: e.delta }); }
      else if (t === 'response.refusal.delta') refusal += e.delta; else if (t === 'response.refusal.done') refusal = e.refusal || refusal;
      else if (t === 'response.output_item.done') items[e.output_index] = e.item;
      else if (t === 'response.completed' || t === 'response.incomplete' || t === 'response.failed') { end = e.response || {}; end.how = t.slice(9); break; }
      else if (t === 'error') throw upstream(e.error || e);
    }
    const shown = [...parts.values()].join('\n');
    if (!end) throw Object.assign(new CloudError('interrupted'), { text: shown });
    if (end.how === 'failed') throw Object.assign(upstream(end.error || {}), { text: shown });
    const output = end.output?.length ? end.output : items.filter(Boolean), msgs = output.filter(x => x.type === 'message'), final = msgs.some(m => m.phase === 'final_answer') ? msgs.filter(m => m.phase === 'final_answer') : msgs, body = final.flatMap(m => m.content || []);
    refusal ||= body.filter(c => c.type === 'refusal').map(c => c.refusal).join('');
    const why = end.how === 'incomplete' ? end.incomplete_details?.reason || 'max_output_tokens' : '';
    if (refusal || why === 'content_filter') throw new CloudError('refused', { message: refusal });
    const texts = body.filter(c => c.type === 'output_text');
    return { output, why, text: texts.map(c => c.text).join('\n') || shown, marks: texts.flatMap(c => c.annotations || []), calls: output.filter(x => x.type === 'function_call'), usage: end.usage || {} };
  } catch (e) { if (late) throw new CloudError('timeout'); if (signal?.aborted || e?.code === 'cancelled') throw new CloudError('cancelled'); if (e instanceof CloudError) throw e; throw new CloudError('interrupted'); }
  finally { clearTimeout(quiet); signal?.removeEventListener('abort', stop); }
}

/**
 * 問一次 AI。
 * model：MODELS 的角色名（或完整模型名）；effort：none／low／medium／high／xhigh／max。
 * system：固定的人設與準則（放最前，夠長就設快取斷點）；context：今次才有的背景（日期、學生近況）；input：字串，或 Responses 格式的陣列。
 * schema：JSON schema（自動補成 strict），結果在 json；tools：function 工具（只要 name、description、parameters）或 {type:'web_search'}。
 * onText({text, delta})：文字逐步出現；onStep({kind:'search'|'tool', name})：正在做甚麼；onTool(name, args)：執行工具，傳回字串或物件。
 * 傳回 {text, json, cites:[{url,title}], usage, model, history, cut}。history 可直接接上下一輪 input；cut：純文字未寫完就到了長度上限。
 */
export async function respond({ task = 'chat', model = 'main', effort = 'medium', system, context, input, schema, name = 'answer', tools, choice, verbosity, onText, onStep, onTool, signal, max = 32000, steps = 8 }) {
  const dev = (text, mark) => ({ role: 'developer', content: [{ type: 'input_text', text, ...(mark ? { prompt_cache_breakpoint: { mode: 'explicit' } } : {}) }] });
  const head = []; if (system) head.push(dev(system, system.length > 1200)); if (context) head.push(dev(context)); // 前綴少於 1,024 tokens 不能快取
  const talk = typeof input === 'string' ? [{ role: 'user', content: input }] : [...input], usage = { input_tokens: 0, output_tokens: 0 };
  const kit = tools?.map(t => t.type && t.type !== 'function' ? t : { type: 'function', strict: true, ...t, parameters: tight(t.parameters || { type: 'object', properties: {} }) });
  const long = !!kit || talk.length > 2; let use = null; if (!have) models(); // 不等它：第一次先照預設，沒有權限時會自動換
  for (let step = 0; ; step++) {
    const last = kit && step >= steps, call = m => once({
      task, model: m, input: [...head, ...talk], reasoning: { effort: effort === 'none' && /astra|sol/.test(m) ? 'low' : effort }, max_output_tokens: max, prompt_cache_options: { mode: long ? 'implicit' : 'explicit' },
      text: { ...(verbosity ? { verbosity } : {}), format: schema ? { type: 'json_schema', name, strict: true, schema: tight(schema) } : { type: 'text' } },
      ...(kit ? { tools: kit, tool_choice: last ? 'none' : choice && !step ? choice : 'auto', ...(kit.some(t => t.type === 'web_search') ? { include: ['web_search_call.action.sources'] } : {}) } : {}),
    }, { signal, onText, onStep });
    let r = null, fail = null;
    for (const m of use ? [use] : choices(model)) { // 對話中途不換模型：推理記錄只有同一個模型讀得到
      for (let n = 0; ; n++) {
        try { r = await call(m); use = m; break; }
        catch (e) { fail = e; if (n < 2 && e.status && (e.code === 'upstream_busy' || e.code === 'rate_limited' && e.retry <= 10)) { await wait(Math.max(e.retry || 0, 2 ** n) * 1000 + Math.random() * 500, signal); continue; } break; } // 只在串流未開始時重試
      }
      if (r) break; if (fail.code !== 'upstream_model') throw fail; no[m] = Date.now() + DAY; try { localStorage.setItem(NO_KEY, JSON.stringify(no)); } catch { /* 只記在這次打開 */ }
    }
    if (!r) throw fail;
    for (const k of Object.keys(usage)) usage[k] += r.usage[k] || 0; talk.push(...r.output);
    if (r.calls.length && !last) {
      if (r.why) throw new CloudError('incomplete');
      const outs = await Promise.all(r.calls.map(async c => { let v; onStep?.({ kind: 'tool', name: c.name }); try { v = await onTool(c.name, JSON.parse(c.arguments || '{}')); } catch (e) { v = { error: String(e?.message || e?.code || 'failed').slice(0, 200) }; } return { type: 'function_call_output', call_id: c.call_id, output: typeof v === 'string' ? v : JSON.stringify(v ?? null) }; }));
      if (signal?.aborted) throw new CloudError('cancelled'); talk.push(...outs); continue;
    }
    let json; if (schema) { if (r.why) throw new CloudError('incomplete'); try { json = JSON.parse(r.text); } catch { throw new CloudError(r.text ? 'bad_json' : 'empty'); } }
    if (!r.text.trim()) throw new CloudError(r.why ? 'incomplete' : 'empty');
    const seen = new Set(), cites = r.marks.filter(a => a.type === 'url_citation' && /^https?:\/\//i.test(a.url) && !seen.has(a.url) && seen.add(a.url)).map(a => ({ url: a.url, title: String(a.title || a.url), start: a.start_index, end: a.end_index }));
    return { text: r.text, json, cites, usage, model: use, history: talk, cut: !!r.why };
  }
}

// —— 聲音與圖像 ——
const urls = new Map(), said = new Map();
/** 媒體 id → blob URL。最多留 80 個，舊的釋放 */
export function mediaURL(id) {
  let u = urls.get(id); if (u) { urls.delete(id); urls.set(id, u); return u; }
  u = api('/v1/media/' + id, { raw: true }).then(r => r.blob()).then(b => URL.createObjectURL(b)).catch(e => { urls.delete(id); throw e instanceof CloudError ? e : new CloudError('offline'); }); urls.set(id, u);
  if (urls.size > 80) { const [k, old] = urls.entries().next().value; urls.delete(k); old.then(URL.revokeObjectURL, () => {}); } return u;
}
/** 合成一句（最多 600 字）→ {id, ms, said}；said 是模型回報自己讀了甚麼，可以用來核對 */
export function voiceOf(text, { voice, style, engine, model, fresh, signal } = {}) {
  const key = JSON.stringify([text, voice, style, engine, model]); if (!fresh && said.has(key)) return said.get(key);
  const p = api('/v1/speak', { body: { text, voice, style, engine, model, fresh }, signal }).catch(e => { said.delete(key); throw e; }); said.set(key, p); if (said.size > 400) said.delete(said.keys().next().value); return p;
}
/** 合成一句 → 可播放的 blob URL */
export const speak = (text, opt) => voiceOf(text, opt).then(v => mediaURL(v.id));
/** 錄音 → 文字。要檢查讀音時不可以給課文作 prompt 或 keywords，否則讀錯也會被寫成對的 */
export async function transcribe(blob, { prompt, keywords, lang = 'ja', signal } = {}) {
  const q = new URLSearchParams({ lang }); if (prompt) q.set('prompt', prompt); if (keywords?.length) q.set('keywords', keywords.join(','));
  const go = b => api('/v1/transcribe?' + q, { body: b, type: (b.type || 'audio/webm').split(';')[0], signal }).then(v => String(v.text || ''));
  try { return await go(blob); }
  catch (e) { if (!['bad_request', 'upstream_error'].includes(e.code) || /wav/.test(blob.type)) throw e; return go(await toWav(blob)); } // 個別瀏覽器的錄音格式上游解不開
}
/** 生成圖像 → media id */
export const image = ({ signal, ...opt }) => api('/v1/image', { body: opt, signal }).then(v => v.id);
/** 上傳相片 → media id */
export const putMedia = (blob, signal) => api('/v1/media', { method: 'PUT', body: blob, signal }).then(v => v.id);
export const dropMedia = id => { urls.get(id)?.then(URL.revokeObjectURL, () => {}); urls.delete(id); return api('/v1/media/' + id, { method: 'DELETE' }); };
/** Blob → data URL，用於 input_image／input_audio。去掉 codecs 參數，上游只認容器格式 */
export const dataURL = blob => new Promise((ok, bad) => { const f = new FileReader(); f.onload = () => ok(f.result.replace(/^data:([^;,]+)[^,]*,/, 'data:$1;base64,')); f.onerror = () => bad(new CloudError('bad_media')); f.readAsDataURL(blob); });

// —— 錄音 ——
const Ctx = () => self.AudioContext || self.webkitAudioContext;
const FORMATS = () => { const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || /^((?!chrome|android|crios|edg).)*safari/i.test(navigator.userAgent), L = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']; return apple ? ['audio/mp4', ...L] : L; };
export class Recorder {
  /** max：最長秒數，到時自動停；onTick({ms, level})：每 0.1 秒，level 0–1；onEnd(原因)：不是由 stop() 造成的停止 */
  constructor({ max = 600, onTick, onEnd } = {}) { Object.assign(this, { max, onTick, onEnd, state: 'idle', chunks: [], level: 0 }); }
  static get ok() { return !!(navigator.mediaDevices?.getUserMedia && self.MediaRecorder); }
  get ms() { return this.t0 ? (this.t1 || Date.now()) - this.t0 : 0; }
  /** 要在使用者按鈕的處理函數內直接呼叫 */
  async start() {
    if (this.state !== 'idle') return; this.state = 'opening'; const C = Ctx(); try { this.ctx = C && new C(); this.ctx?.resume?.().catch(() => {}); } catch { this.ctx = null; }
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { this.close(); this.state = 'idle'; throw new CloudError({ NotAllowedError: 'mic_denied', SecurityError: 'mic_denied', NotFoundError: 'mic_missing' }[e?.name] || 'mic_failed'); }
    if (this.state !== 'opening') { this.close(); throw new CloudError('cancelled'); } // 等權限期間已取消
    try {
      const type = FORMATS().find(t => MediaRecorder.isTypeSupported?.(t)); this.rec = new MediaRecorder(this.stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64000 });
      this.rec.ondataavailable = e => { if (e.data?.size) this.chunks.push(e.data); }; this.done = new Promise(ok => { this.rec.onstop = ok; this.rec.onerror = ok; }); this.rec.start();
    } catch { this.close(); this.state = 'idle'; throw new CloudError('mic_failed'); }
    this.t0 = Date.now(); this.state = 'on'; this.stream.getAudioTracks()[0].onended = () => this.halt('lost'); // 來電、拔耳機
    try { const an = this.ctx.createAnalyser(), buf = new Uint8Array(an.fftSize = 1024); this.ctx.createMediaStreamSource(this.stream).connect(an); this.meter = () => { an.getByteTimeDomainData(buf); let s = 0; for (const x of buf) s += ((x - 128) / 128) ** 2; return Math.min(1, Math.sqrt(s / buf.length) * 4); }; } catch { this.meter = () => 0; }
    this.timer = setInterval(() => { this.level = this.meter(); this.onTick?.({ ms: this.ms, level: this.level }); if (this.ms >= this.max * 1000) this.halt('max'); }, 100);
  }
  halt(why) { if (this.state !== 'on') return; this.state = 'ended'; this.finish(); this.onEnd?.(why); }
  finish() { this.t1 = Date.now(); clearInterval(this.timer); try { if (this.rec.state !== 'inactive') this.rec.stop(); } catch { /* 已經停了 */ } }
  /** → {blob, type, ms} */
  async stop() {
    if (this.state === 'opening') { this.cancel(); throw new CloudError('cancelled'); } if (!['on', 'ended'].includes(this.state)) throw new CloudError('cancelled');
    if (this.state === 'on') this.finish(); this.state = 'closing'; await this.done; this.close(); this.state = 'closed';
    const type = (this.rec.mimeType || this.chunks[0]?.type || 'audio/webm').split(';')[0], blob = new Blob(this.chunks, { type }); this.chunks = []; if (!blob.size) throw new CloudError('bad_audio'); return { blob, type, ms: this.ms };
  }
  cancel() { clearInterval(this.timer); try { this.rec?.stop(); } catch { /* 未開始 */ } this.close(); this.chunks = []; this.state = 'closed'; }
  /** 一定要關掉軌道，否則手機狀態列一直顯示錄音中，聲音也留在聽筒模式 */
  close() { clearInterval(this.timer); this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); this.stream = null; this.ctx?.close?.().catch(() => {}); this.ctx = null; }
}
/** 任何錄音 → 16kHz 單聲道 WAV：上游解不開原本格式時的後備 */
export async function toWav(blob, rate = 16000) {
  const C = Ctx(); if (!C) throw new CloudError('bad_audio'); const ctx = new C(); let a;
  try { const buf = await blob.arrayBuffer(); a = await new Promise((ok, bad) => { const p = ctx.decodeAudioData(buf, ok, bad); p?.then?.(ok, bad); }); } catch { throw new CloudError('bad_audio'); } finally { ctx.close?.().catch?.(() => {}); }
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(a.duration * rate)), rate), src = off.createBufferSource(); src.buffer = a; src.connect(off.destination); src.start(); const pcm = (await off.startRendering()).getChannelData(0);
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2)), put = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true); }
  return new Blob([v.buffer], { type: 'audio/wav' });
}

// —— 相片 ——
let picking = null;
/** 選相（camera：直接開鏡頭）→ {blob, w, h}；取消傳回 null。要在按鈕的處理函數內直接呼叫 */
export function pickPhoto({ camera = false, side = 2048 } = {}) {
  picking?.(null); const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp'; if (camera) i.capture = 'environment'; // 不列 HEIC，iPhone 會自動交 JPEG
  return new Promise((ok, bad) => { const end = v => { if (picking === end) picking = null; i.remove(); ok(v); }; picking = end; i.hidden = true; document.body.append(i); i.oncancel = () => end(null); i.onchange = () => { const f = i.files?.[0]; f ? shrink(f, { side }).then(end, e => { end(null); bad(e); }) : end(null); }; i.click(); });
}
/** 重畫成 JPEG：轉正方向、縮到長邊 side、去除 EXIF（拍攝地點）。crop：{x,y,w,h}，0–1；turn：順時針 90 度的次數 */
export async function shrink(file, { side = 2048, crop, turn = 0, quality = 0.88 } = {}) {
  const url = URL.createObjectURL(file); let src, W, H;
  try {
    try { src = await new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = url; }); W = src.naturalWidth; H = src.naturalHeight; } // <img> 會按 EXIF 轉正，createImageBitmap 在舊 Safari 不會
    catch { src = await createImageBitmap(file); W = src.width; H = src.height; }
    const c = crop || { x: 0, y: 0, w: 1, h: 1 }, sw = c.w * W, sh = c.h * H, k = Math.min(1, side / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k)), odd = turn % 2 !== 0;
    const cv = document.createElement('canvas'); cv.width = odd ? h : w; cv.height = odd ? w : h; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.translate(cv.width / 2, cv.height / 2); g.rotate(turn * Math.PI / 2); g.imageSmoothingQuality = 'high'; g.drawImage(src, c.x * W, c.y * H, sw, sh, -w / 2, -h / 2, w, h);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', quality)); if (!blob) throw 0; return { blob, w: cv.width, h: cv.height };
  } catch { throw new CloudError('bad_image'); } finally { URL.revokeObjectURL(url); src?.close?.(); }
}

// —— 給 cloudUse 的樣子 ——
export function asSample() {
  const turn = input => typeof input === 'string' ? input : input.map(m => ({ role: m.role, content: m.content }));
  const f = (input, { onText, signal } = {}) => respond({ task: 'sample', model: 'main', input: turn(input), onText, signal });
  f.json = async (input, { signal } = {}) => { const { text } = await respond({ task: 'sample', model: 'main', input: turn(input), signal }); try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new CloudError('invalid_json'); } };
  return f;
}
/** 錄完整段才轉文字，所以沒有 onPartial；停止時先出 onFinal，再完成 stop() */
export function asDictation() {
  if (!Recorder.ok) return null; const on = { final: new Set(), state: new Set(), tick: new Set() }, add = k => f => { on[k].add(f); return () => on[k].delete(f); }, fire = (k, v) => [...on[k]].forEach(f => f(v)); let rec = null, lang = 'ja';
  const read = async () => { const r = rec; if (!r) return; const { blob } = await r.stop(); if (rec === r) rec = null; const text = await transcribe(blob, { lang }); if (text) fire('final', { text }); };
  return {
    slow: true, // 告訴 recite.js：停止後還要等老師聽
    onFinal: add('final'), onPartial: () => () => {}, onState: add('state'), onTick: add('tick'),
    async start({ language = 'ja' } = {}) { rec?.cancel(); lang = language; const r = rec = new Recorder({ max: 900, onTick: v => fire('tick', v), onEnd: () => fire('state', { state: 'idle' }) }); try { await r.start(); } catch (e) { if (rec === r) rec = null; throw e; } fire('state', { state: 'listening' }); },
    stop: read, cancel() { rec?.cancel(); rec = null; },
  };
}
