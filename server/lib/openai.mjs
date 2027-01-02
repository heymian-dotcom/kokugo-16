import http from 'node:http';
import https from 'node:https';
import { Fail } from './errors.mjs';
import { hmac } from './util.mjs';

const QUOTA = new Set(['credit_balance_exhausted', 'billing_not_active', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded', 'insufficient_quota']);
const REFUSED = new Set(['misalignment_policy_violation', 'invalid_prompt', 'bio_policy', 'moderation_blocked', 'content_policy_violation', 'image_content_policy_violation']);
const BUSY = new Set(['rate_limit_exceeded', 'slow_down', 'server_is_overloaded', 'flex_unavailable']);
const word = x => (typeof x === 'string' && /^[\w.[\]-]{1,80}$/.test(x) ? x : undefined); // 上游的代號可以轉達，句子不可以：裏面會有金鑰片段和使用者內容

/** 上游的 HTTP 錯誤 → 我們的錯誤碼。先看 error.code，不可以見到 429 就當作忙碌 */
export function upstreamFail(status, text, headers = {}, model) {
  let e = {}; try { const v = JSON.parse(text); e = v?.error ?? v ?? {}; } catch { /* 不是 JSON，只看狀態碼 */ }
  if (typeof e !== 'object') e = {};
  const code = String(e.code ?? ''), type = String(e.type ?? ''), msg = String(e.message ?? ''), extra = {};
  if (word(code)) extra.upstream = word(code); if (word(e.param)) extra.param = word(e.param);
  const out = (c, m, x) => new Fail(c, m, { ...extra, ...x });
  if (QUOTA.has(code) || type === 'insufficient_quota') return out('upstream_quota', 'the OpenAI account has no credit left or reached its spending limit');
  if (REFUSED.has(code) || type === 'image_generation_user_error') return out('upstream_refused', 'OpenAI declined this content');
  if (/unsupported_country|region_not_supported/.test(code) || (status === 403 && /country|region|territor/i.test(msg))) return out('upstream_region', 'OpenAI does not serve this region');
  if (/verif/i.test(code) || (status < 500 && /must be verified|verify (your )?organi[sz]ation|organi[sz]ation verification/i.test(msg))) return out('upstream_verify', 'the OpenAI organization must be verified first', model ? { model } : {});
  if (/^(model_not_found|invalid_model)$/.test(code) || (status === 404 && /model/i.test(msg)) || (status === 403 && /model/i.test(msg) && !/scope|permission/i.test(msg))) return out('upstream_model', 'this key cannot use the model', model ? { model } : {});
  if (status === 401 || status === 403) return out('upstream_key', 'OpenAI rejected the API key');
  if (status === 429 || status === 503 || BUSY.has(code)) return out('upstream_busy', 'OpenAI is busy, try again shortly', { retry: retryAfter(headers) });
  if (status >= 400 && status < 500) return out('bad_request', 'OpenAI rejected the request parameters');
  return out('upstream_error', 'OpenAI returned an error');
}
function retryAfter(h) {
  const ms = Number(h['retry-after-ms']); if (ms > 0) return Math.min(300, Math.ceil(ms / 1000));
  const v = h['retry-after'], s = Number(v); if (s > 0) return Math.min(300, Math.ceil(s));
  const at = Date.parse(v ?? ''); return at > Date.now() ? Math.min(300, Math.ceil((at - Date.now()) / 1000)) : 5;
}

/** 對 OpenAI 的連線。用 node:https 而不用 fetch：fetch 有 300 秒沒有數據就中斷的內置限制，深思的請求會撞到 */
export function createUpstream(cfg) {
  const base = new URL(cfg.openai), lib = base.protocol === 'https:' ? https : http;
  const auth = () => { if (!cfg.key) throw new Fail('upstream_key', 'no OpenAI API key is configured'); return { Authorization: `Bearer ${cfg.key}` }; };
  /** 同一個人固定用同一個代號；換了會令上游丟掉之前的思考內容 */
  const safetyId = hmac(cfg.secret, 'safety identifier').toString('hex').slice(0, 40);

  /** 只等到收到標頭；body 由呼叫者讀。wait 是等標頭的上限 */
  function open(path, { method = 'POST', json, body, headers = {}, signal, wait = 120000 } = {}) {
    return new Promise((ok, no) => {
      const data = json !== undefined ? Buffer.from(JSON.stringify(json)) : body;
      const req = lib.request(new URL(path, base), { method, signal, headers: { ...auth(), ...(json !== undefined && { 'Content-Type': 'application/json' }), ...(data && { 'Content-Length': data.length }), 'User-Agent': 'node', ...headers } });
      const t = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { late: true })), wait);
      req.on('response', res => { clearTimeout(t); ok(res); });
      req.on('error', e => { clearTimeout(t); no(signal?.aborted ? Object.assign(new Error('client gone'), { gone: true }) : new Fail(e.late ? 'upstream_busy' : 'upstream_error', e.late ? 'OpenAI took too long to answer' : 'could not reach OpenAI', e.late ? { retry: 5 } : {})); });
      req.end(data);
    });
  }
  async function read(res, max = 96 * 1024 * 1024, ms = 300000, signal) {
    const box = []; let n = 0; const t = setTimeout(() => res.destroy(new Error('timeout')), ms);
    try { for await (const b of res) { n += b.length; if (n > max) { res.destroy(); throw new Error('too large'); } box.push(b); } }
    catch { if (signal?.aborted) throw Object.assign(new Error('client gone'), { gone: true }); throw new Fail('upstream_error', 'the connection to OpenAI broke'); } finally { clearTimeout(t); }
    return Buffer.concat(box);
  }
  /** 整個回應是 JSON 的端點；非 2xx 會丟出對應的錯誤 */
  async function call(path, opt = {}) {
    const start = Date.now(), res = await open(path, opt), b = await read(res, opt.max, Math.max(1000, (opt.wait ?? 120000) - (Date.now() - start)), opt.signal);
    if (res.statusCode < 200 || res.statusCode > 299) throw upstreamFail(res.statusCode, b.toString('utf8'), res.headers, opt.model);
    if (opt.raw) return { body: b, headers: res.headers };
    try { return JSON.parse(b.toString('utf8')); } catch { throw new Fail('upstream_error', 'OpenAI returned an unreadable answer'); }
  }
  /** 內置 WebSocket 可以帶標頭（undici 的擴充）；連不上時不告訴你狀態碼，要用 explain() 查 */
  const socket = (path, headers = {}) => new WebSocket(new URL(path, base).href.replace(/^http/, 'ws'), { headers: { ...auth(), ...headers } });
  /** WebSocket 連不上時，用同一條金鑰查一次模型，才分得出是金鑰、地區、權限還是忙碌 */
  async function explain(model) {
    try { await call('/v1/models/' + encodeURIComponent(model), { method: 'GET', wait: 15000, model }); } catch (e) { if (e instanceof Fail) return e; }
    return new Fail('upstream_error', 'could not open a realtime connection to OpenAI');
  }
  return { open, read, call, socket, explain, safetyId };
}
