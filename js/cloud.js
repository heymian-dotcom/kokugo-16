import { CLOUD } from './cloud-config.js';
// 登入狀態、後端接口，以及「像 window.claude.use 一樣」的一層，讓 store／ai／voice／recite 不用知道後面是誰。
// 接口約定見 server/DESIGN.md。

const KEY = 'kokugo16.cloud', LATER = 'kokugo16.cloudq';
const ls = { get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* 私密瀏覽：只在這次打開有效 */ } } };
/** 在 claude.ai 內，或者被放進別人的 iframe（可能是假網站套住真登入頁），都不提供登入 */
const allowed = self === top && !window.claude?.use;
let token = allowed ? ls.get(KEY) : '', gen = 0;

export class CloudError extends Error { constructor(code, o = {}) { super(o.message || code); this.name = 'CloudError'; Object.assign(this, o, { code }); } }

const subs = new Set();
/** 登入或登出後呼叫 f；傳回取消函數 */
export const onCloud = f => { subs.add(f); return () => subs.delete(f); };
let known = null;
export const cloud = {
  allowed,
  get in() { return !!token; },
  /** 上一次是被動登出（過期、被其他裝置登出） */
  expired: false,
  /** 後端有沒有開通（已有擁有者）。問不到就丟出錯誤，不當作「未開通」 */
  ready: () => cloud.status().then(v => !!v.ready),
  /** 公開狀態：{ready, passkey, google?: Firebase 的網頁設定}。未更新的後端只有 ready */
  status: () => known ||= api('/v1/status', { wait: 20000 }).then(v => { if (!v.ready) known = null; return v; }, e => { known = null; throw e; }),
};
const paint = () => document.body?.classList.toggle('has-cloud', !!token);
function turn(t, save = true) {
  if (t === token) return; token = t; gen++; if (save) ls.set(KEY, t);
  closeDb(); prep.clear(); if (t) { known = null; cloud.expired = false; } paint(); subs.forEach(f => f());
}
// 另一個分頁登入或登出，這一頁也跟着
addEventListener('storage', e => { if (allowed && (e.key === KEY || e.key === null)) turn(ls.get(KEY), false); });

// —— 接口 ——
/**
 * 送往後端。body 可以是物件（JSON）或 Blob；raw：true 直接傳回 Response（串流），'blob' 讀完整份才傳回 Blob。
 * wait：最多等幾毫秒（連同讀完內容；串流只算到開始有回應為止），到時是 timeout。錯誤一律是 CloudError
 */
export async function api(path, { method, body, raw, signal, type, keepalive, wait } = {}) {
  const t = token, bin = body instanceof Blob, headers = {}, ac = wait || signal ? new AbortController() : null, stop = () => ac.abort(); let late = false, open = false;
  const timer = wait && setTimeout(() => { late = true; stop(); }, wait); if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  if (t) headers.Authorization = 'Bearer ' + t;
  if (body !== undefined) headers['Content-Type'] = bin ? type || (body.type || 'application/octet-stream').split(';')[0] : 'application/json';
  const lost = e => { if (e instanceof CloudError) throw e; throw new CloudError(late ? 'timeout' : signal?.aborted || e?.name === 'AbortError' ? 'cancelled' : 'offline'); };
  try {
    const go = keepalive => fetch(CLOUD + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : bin ? body : JSON.stringify(body), signal: ac?.signal, keepalive, credentials: 'omit', referrerPolicy: 'no-referrer' });
    // keepalive 有總量上限，個別瀏覽器也不准它做跨網域預檢；這時改用普通請求，否則會一直當作斷線
    const r = await go(keepalive).catch(e => keepalive && e?.name === 'TypeError' && navigator.onLine !== false ? go(false) : Promise.reject(e));
    if (r.ok) { open = raw === true; return raw === 'blob' ? await r.blob() : raw ? r : r.status === 204 ? {} : await r.json(); } // 串流未讀完：signal 之後仍然要停得到它
    const v = (await r.json().catch(() => null))?.error || {};
    const code = v.code || { 401: 'login_required', 403: 'forbidden', 404: 'not_found', 413: 'too_large', 429: 'rate_limited', 503: 'upstream_busy' }[r.status] || (r.status >= 500 ? 'upstream_error' : 'bad_request');
    if (code === 'login_required' && t && t === token) { cloud.expired = true; turn(''); }
    throw new CloudError(code, { message: v.message, status: r.status, retry: v.retry, model: v.model, param: v.param, id: v.id, upstream: v.upstream, by: v.by });
  } catch (e) { return lost(e); } finally { clearTimeout(timer); if (!open) signal?.removeEventListener('abort', stop); }
}

// —— passkey ——
// iOS 要求 navigator.credentials 在使用者按下按鈕的一刻呼叫，所以 options 要預先取好；challenge 五分鐘內有效。
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const to64 = b => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const LIFE = 4 * 60000, prep = new Map();
/** kind：login／setup／reauth／passkeys。畫面打開時先叫一次，按鈕按下時就不用等 */
export async function prepare(kind, body = {}) {
  const old = prep.get(kind); if (old && Date.now() - old.at < LIFE) return;
  const opt = await api(`/v1/${kind}/options`, { body, wait: 30000 }); prep.set(kind, { opt, at: Date.now() });
}
const PASSKEY = { NotAllowedError: 'passkey_cancelled', AbortError: 'passkey_cancelled', InvalidStateError: 'passkey_exists', SecurityError: 'passkey_domain', NotSupportedError: 'passkey_none' };
async function passkey(kind, body) {
  if (!self.PublicKeyCredential || !navigator.credentials) throw new CloudError('passkey_none');
  const p = prep.get(kind); prep.delete(kind);
  const opt = p && Date.now() - p.at < LIFE ? p.opt : await api(`/v1/${kind}/options`, { body: body || {}, wait: 30000 });
  const make = !!opt.pubKeyCredParams, ids = L => L?.map(c => ({ ...c, id: un64(c.id) }));
  const publicKey = { ...opt, challenge: un64(opt.challenge), ...(make ? { user: { ...opt.user, id: un64(opt.user.id) }, excludeCredentials: ids(opt.excludeCredentials) || [] } : { allowCredentials: ids(opt.allowCredentials) || [] }) };
  let c; try { c = await navigator.credentials[make ? 'create' : 'get']({ publicKey }); } catch (e) { throw new CloudError(PASSKEY[e?.name] || 'passkey_failed'); }
  if (!c) throw new CloudError('passkey_cancelled');
  const r = c.response, o = { clientDataJSON: to64(r.clientDataJSON) };
  if (make) Object.assign(o, { attestationObject: to64(r.attestationObject), transports: r.getTransports?.() || [] });
  else Object.assign(o, { authenticatorData: to64(r.authenticatorData), signature: to64(r.signature), userHandle: r.userHandle ? to64(r.userHandle) : undefined });
  return { id: c.id, rawId: to64(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment || undefined, clientExtensionResults: c.getClientExtensionResults?.() || {}, response: o };
}
/** 這部裝置的名字，寫在登入記錄裏方便辨認 */
export function deviceName() {
  const u = navigator.userAgent, pad = /iPad/.test(u) || /Macintosh/.test(u) && navigator.maxTouchPoints > 1;
  const os = /iPhone/.test(u) ? 'iPhone' : pad ? 'iPad' : /Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'Linux' : '裝置';
  const b = /Edg\//.test(u) ? 'Edge' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : ''; return b ? `${os}・${b}` : os;
}
/** before：登入成功、但未開始同步之前做的事 */
export async function login(password, before) { const credential = await passkey('login'), { token: t } = await api('/v1/login/finish', { body: { credential, password, device: deviceName() } }); before?.(); turn(t); }
/** token：Google 登入之後 Firebase 發的 ID token，只可以用一次 */
export async function googleLogin(token, before) { const { token: t } = await api('/v1/google/login', { body: { token, device: deviceName() }, wait: 40000 }); before?.(); turn(t); }
export const googleReauth = token => api('/v1/google/reauth', { body: { token }, wait: 40000 });
export async function reauth(password) { const credential = await passkey('reauth'); await api('/v1/reauth/finish', { body: { credential, password } }); }
export async function addPasskey(name) { const credential = await passkey('passkeys'); return api('/v1/passkeys/finish', { body: { credential, name } }); }
let made = null; // passkey 已建立但後端未收下（例如密碼被拒）時留着，改好密碼再交，不用重做一個（challenge 仍在五分鐘內有效）
export async function setup(code, password, name) {
  const again = made?.code === code && Date.now() - made.at < LIFE ? made.credential : null, credential = again || await passkey('setup', { code });
  made = { code, credential, at: again ? made.at : Date.now() };
  try { turn((await api('/v1/setup/finish', { body: { code, password, credential, device: name || deviceName() } })).token); made = null; }
  catch (e) { if (e.param !== 'password') made = null; throw e; }
}
/** 登出之前要先收尾的事（例如語音課要報告結束，登出之後就報不到）：傳回 Promise 的函數，最多等三秒 */
export const beforeOut = new Set();
/** all：登出所有裝置（要先 reauth）；clean：未送達的 AI 資料也不留。後端連不上時，本機一樣登出 */
export async function logout(all, clean) {
  await Promise.race([Promise.allSettled([...beforeOut].map(f => f())), new Promise(f => setTimeout(f, 3000))]);
  await flushDb(4000);
  try { await api('/v1/logout', { body: all ? { all: true } : {}, wait: 8000 }); } catch (e) { if (all) throw e; }
  turn(''); if (clean) { hold(false); laters().forEach(k => ls.set(k, '')); }
}

// —— 資料：整個空間在記憶體有一份快照，寫入先改快照、合併成一批送出，再用 rev 輪詢取回其他裝置的改動 ——
const docs = new Map(); // 路徑 → {rev, data}；data 是 undefined 表示已刪除
let cursor = null, pulling = null, nextPull = null, sending = null, sendT = 0, waitT = 0, fails = 0, queue = [];
const hears = new Set(), touched = new Set(); let telling = false;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// 和後端的 merge 一樣用沒有原型的物件，鍵名叫 __proto__ 也只是普通鍵
const merge = (a, b) => { if (!isObj(a) || !isObj(b)) return b; const o = Object.assign(Object.create(null), a); for (const k of Object.keys(b)) o[k] = k in o ? merge(o[k], b[k]) : b[k]; return o; };
const dirOf = p => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const apply = (cur, w) => w.op === 'delete' ? undefined : w.op === 'set' ? w.data : cur === undefined ? cur : merge(cur, w.data);
/** 快照加上未送達的改動 */
function peek(path) { let data = docs.get(path)?.data, wait = false; for (const w of sending ? [...sending, ...queue] : queue) if (w.path === path) { data = apply(data, w); wait = true; } return { data, wait }; }

function closeDb() { docs.clear(); hears.clear(); touched.clear(); cursor = pulling = nextPull = sending = null; fails = 0; clearTimeout(sendT); clearTimeout(waitT); sendT = waitT = 0; const q = queue; queue = []; q.forEach(drop); if (token) wake(); }
const drop = w => w.keep ? w.ok.forEach(f => f(false)) : w.no.forEach(f => f(new CloudError('revoked')));
/**
 * AI 功能的成果未送達時存一份在本機，重新整理或過期登出都不會不見；下次登入補交。
 * 每個分頁各有一份（LATER.編號），所以兩個分頁同時離線也不會互相蓋掉；分頁開着就握着同名的鎖。
 * 其他分頁等這把鎖：等到了就表示那一頁已經關掉，剩下的由等到的一頁接手。
 */
const MINE = LATER + '.' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), locks = navigator.locks, watching = new Set(); let unlock = null;
const laters = () => { try { return Object.keys(localStorage).filter(k => k === LATER || k.startsWith(LATER + '.')); } catch { return []; } };
/** 這個分頁仍然開着的記號 */
function hold(on) { if (!on) { unlock?.(); unlock = null; } else if (!unlock && locks) { const p = new Promise(f => { unlock = f; }); locks.request(MINE, () => p).catch(() => {}); } }
const keepLater = () => { const L = [...(sending || []), ...queue].filter(w => w.keep).map(({ op, path, data, make, at }) => ({ op, path, data, make, at })), s = L.length ? JSON.stringify(L) : ''; if (s) hold(true); if (s.length < 2e6) ls.set(MINE, s); };
/** 接手一份隊伍。同一份文件兩邊都改過時，按改動的時間排先後 */
function adopt(key) {
  const got = ls.get(key); if (!token || !got) return; let L = []; try { L = JSON.parse(got).filter(w => ['set', 'merge', 'delete'].includes(w?.op) && /^ai\//.test(w.path)); } catch { /* 壞了，丟掉 */ }
  const soft = x => x.op === 'merge' || x.make, join = x => Object.assign(x, { op: 'merge', make: false, base: undefined }); // soft：只寫一部分，不可以當作整份重寫
  for (const { op, path, data, make, at = 0 } of L) {
    const w = { op, path, data, make, at, keep: true, base: make ? 0 : undefined, ok: [], no: [] }, going = sending?.find(x => x.path === path); if (going && going.at > at && !soft(w)) continue;
    const i = queue.findIndex(x => x.path === path && (x.at || 0) > at), before = queue.slice(0, i < 0 ? queue.length : i).filter(x => x.path === path).pop(), next = queue[i]; if (next && !soft(next)) continue; // 後來已整份重寫或刪除，舊的一份不用再送
    if (w.make && before && before.op !== 'delete') join(w); if (next?.make && w.op !== 'delete') join(next); next ? queue.splice(i, 0, w) : queue.push(w);
    tell(path);
  }
  keepLater(); if (key !== MINE) ls.set(key, ''); if (queue.length) hurry(500);
}
function watch(key) { if (key === MINE || watching.has(key)) return; if (!locks) return adopt(key); watching.add(key); locks.request(key, () => { watching.delete(key); adopt(key); }).catch(() => watching.delete(key)); }
/** 登入後打開這一頁就拿着鎖：等到寫入時才拿，另一個分頁可能搶先拿到，以為這個分頁已經關掉 */
function wake() { hold(true); adopt(MINE); laters().forEach(watch); if (queue.length) hurry(500); }
addEventListener('storage', e => { if (token && locks && e.newValue && e.key?.startsWith(LATER)) watch(e.key); });

const tell = p => { touched.add(dirOf(p)); if (telling) return; telling = true; Promise.resolve().then(() => { telling = false; const t = new Set(touched); touched.clear(); if (cursor !== null) for (const h of [...hears]) if (t.has(h.dir)) shout(h); }); };
function shout(h) {
  const at = h.dir && h.dir + '/', paths = new Set([...docs.keys(), ...queue.map(w => w.path), ...(sending || []).map(w => w.path)]), L = []; let wait = false;
  for (const p of paths) if (p.startsWith(at) && !p.slice(at.length).includes('/')) { const v = peek(p); wait ||= v.wait; if (v.data !== undefined) L.push({ id: decode(p.slice(at.length)), exists: true, data: () => v.data, metadata: { hasPendingWrites: v.wait, fromCache: false } }); }
  h.cb({ docs: L, size: L.length, empty: !L.length, metadata: { fromCache: false, hasPendingWrites: wait } });
}
/** 傳回的 Promise 保證包含「呼叫之後」才讀的內容 */
function pull() {
  if (pulling) return nextPull ||= pulling.catch(() => {}).then(() => { nextPull = null; return pull(); });
  const g = gen, me = pulling = (async () => {
    const all = cursor === null, r = await api('/v1/data' + (all ? '' : '?after=' + cursor), { wait: 45000 }); if (g !== gen) throw new CloudError('revoked');
    if (!all && r.rev < cursor) { docs.clear(); cursor = null; pulling = null; return pull(); } // 後端資料重建過
    const seen = new Set();
    for (const [p, v] of Object.entries(r.docs || {})) { seen.add(p); const m = docs.get(p); if (m && v.rev < m.rev) continue; if (JSON.stringify(m?.data) !== JSON.stringify(v.data)) tell(p); docs.set(p, { rev: v.rev, data: v.data }); }
    for (const p of [...(r.gone || []), ...(all ? [...docs.keys()].filter(p => !seen.has(p)) : [])]) { const m = docs.get(p); if (m && m.data !== undefined && m.rev <= r.rev) { docs.set(p, { rev: r.rev }); tell(p); } }
    cursor = Math.max(cursor || 0, r.rev || 0); // 只由讀取推進：寫入傳回的 rev 之前，可能有別的裝置寫過而未取回
    for (const h of [...hears]) if (!h.first) { h.first = true; shout(h); }
  })().finally(() => { if (pulling === me) pulling = null; });
  return me;
}
const settled = () => cursor === null ? pulling || pull() : Promise.resolve();
setInterval(() => { if (token && hears.size && cursor !== null && !document.hidden) pull().catch(() => {}); }, 20000);
const back = () => { if (!token || document.hidden) return; if (cursor !== null) pull().catch(() => {}); if (queue.length) { fails = 0; hurry(0); } };
document.addEventListener('visibilitychange', back); addEventListener('online', back); addEventListener('pageshow', e => { if (e.persisted) back(); });

/** base：這裏見過的版本。後端那一份若比它新就不寫，先取回來合併（見 clash）。只有 store.js 的資料用；AI 功能的文件是整份以後寫的為準。make：mergeDoc 以為文件未有，建立它；原來已經有就改為合併 */
function write(op, path, data, keep, base, make) {
  if (!token) return Promise.reject(new CloudError('revoked'));
  if (data !== undefined && JSON.stringify(data).length > 880000) return Promise.reject(new CloudError('too_large'));
  return new Promise((ok, no) => {
    const w = { op, path, data: data === undefined ? undefined : JSON.parse(JSON.stringify(data)), keep, base, make, at: Date.now(), ok: [ok], no: [no] }, i = queue.map(x => x.path).lastIndexOf(path), going = sending?.find(x => x.path === path);
    if (base !== undefined && going) w.base = going.base; // 前一次還在途中，寫的時候並未見過更新的版本
    // 同一份文件排隊中的改動合成一個，少走一程
    if (i >= 0 && (op !== 'merge' || queue[i].op !== 'delete')) { const q = queue[i]; Object.assign(q, op === 'merge' ? { data: merge(q.data, w.data) } : { op, data: w.data }); q.keep ||= keep; q.at = w.at; if (keep && op !== 'merge') { q.base = base; q.make = make; } q.ok.push(ok); q.no.push(no); }
    else queue.push(w);
    if (keep) keepLater(); tell(path); document.hidden ? Promise.resolve().then(send) : hurry(40); // 頁面正在離開：計時器未必再有機會執行
  });
}
// 離開或收起頁面：等計時器就來不及。store.js 的 pagehide 先執行，已把改動放進隊伍
const bye = () => { if (queue.length) send(); }; addEventListener('pagehide', bye); document.addEventListener('visibilitychange', () => { if (document.hidden) bye(); });
const hurry = ms => { clearTimeout(sendT); sendT = setTimeout(send, ms); };
const done = (w, rev) => { const cur = docs.get(w.path); docs.set(w.path, { rev: Math.max(rev, cur?.rev || 0), data: apply(cur?.data, w) }); w.ok.forEach(f => f()); };
async function send() { // 同一份文件的兩個改動分兩批：後端按文件判斷有沒有過時，不分開就會兩個一起作廢
  if (sending || !queue.length || !token) return; clearTimeout(sendT);
  const g = gen, batch = []; let size = 0;
  while (queue.length && batch.length < 50) { const n = queue[0].data === undefined ? 0 : JSON.stringify(queue[0].data).length; if (batch.length && (size + n > 2e6 || queue[0].solo || batch[0].solo || batch.some(w => w.path === queue[0].path))) break; size += n; batch.push(queue.shift()); }
  sending = batch; const small = size < 15000; // keepalive：送到一半離開頁面也會送完。上限 64KB，中文每字三個位元組
  try {
    const { rev, stale = [] } = await api('/v1/data', { body: { ops: batch.map(({ op, path, data, base }) => ({ op, path, data, base })) }, wait: 60000, keepalive: small }); if (g !== gen) { batch.forEach(drop); return; }
    sending = null; fails = 0; const late = batch.filter(w => stale.includes(w.path) && !w.make);
    for (const w of batch.filter(w => w.make && stale.includes(w.path))) queue.unshift({ ...w, op: 'merge', make: false, base: undefined }); // 以為未有，原來別的裝置已經建立：改為合併
    for (const w of batch) if (!stale.includes(w.path)) { done(w, rev || 0); for (const q of queue) if (q.path === w.path && q.base !== undefined && !q.make) q.base = rev; tell(w.path); }
    if (late.length) clash(late);
  } catch (e) {
    if (g !== gen) { batch.forEach(drop); return; } sending = null; const wrong = ['not_found', 'bad_request', 'too_large', 'conflict', 'forbidden'].includes(e.code);
    if (wrong && batch.length > 1) { batch.forEach(w => { w.solo = true; }); queue.unshift(...batch); } // 整批不做：逐個再送，找出錯的一個
    else if (wrong) batch.forEach(w => { tell(w.path); w.no.forEach(f => f(e)); });
    else { // 斷線：要保留的排回去，其他交還呼叫者（store.js 自己會重試）
      fails++; const stay = batch.filter(w => w.keep); batch.filter(w => !w.keep).forEach(w => { tell(w.path); w.no.forEach(f => f(e)); });
      queue.unshift(...stay); stay.forEach(w => { w.ok.forEach(f => f(false)); w.ok = []; w.no = []; });
      if (queue.length) { keepLater(); clearTimeout(waitT); waitT = setTimeout(send, Math.min(60000, 3000 * 2 ** fails)); } return;
    }
  }
  if (batch.some(w => w.keep)) keepLater(); if (queue.length) send();
}
/** 別的裝置寫過而這裏未見過：先取回那一版，等 store.js 合併好，再叫它重寫 */
let mending = 0;
async function clash(late) {
  mending++; const g = gen, e = await pull().then(() => new CloudError('conflict'), e => e); mending--; if (g !== gen) { late.forEach(drop); return; }
  late.forEach(w => tell(w.path)); await null; late.forEach(w => w.no.forEach(f => f(e))); // tell 在同一輪稍早排了隊，所以到這裏畫面和 store.js 已經收到新的一版
}
/** AI 功能的文件有幾份未送達，包括其他分頁的 */
export const unsentDocs = () => { const S = new Set([...(sending || []), ...queue].filter(w => w.keep).map(w => w.path)); for (const k of laters()) if (k !== MINE) try { for (const w of JSON.parse(ls.get(k) || '[]')) S.add(w.path); } catch { /* 壞了的不算 */ } return S.size; };
/** 登出前盡量送完 */
async function flushDb(ms) { const end = Date.now() + ms; fails = 0; if (queue.length) hurry(0); while ((queue.length || sending || mending) && !fails && Date.now() < end) await new Promise(f => setTimeout(f, 50)); }

/** AI 功能自己的資料，路徑 `ai/…`。先寫本機快照；斷線時傳回 false，之後自動補交 */
export const setDoc = async (path, data) => (await write('set', path, data, true)) !== false;
export const mergeDoc = async (path, data) => { await settled().catch(() => {}); const make = peek(path).data === undefined; return (await write(make ? 'set' : 'merge', path, data, true, make ? 0 : undefined, make)) !== false; };
export const dropDoc = async path => (await write('delete', path, undefined, true)) !== false;
export async function getDoc(path) { await settled(); const v = peek(path).data; return v === undefined ? null : structuredClone(v); }
/** 先向後端取最新的，再讀：要知道別的裝置現在做到哪裏時用，平日二十秒才取一次 */
export const freshDoc = path => pull().catch(() => {}).then(() => getDoc(path));
/** 路徑以 prefix 開頭的全部文件：[{path, data}]，例如 listDocs('ai/live-') */
export async function listDocs(prefix) { await settled(); return [...new Set([...docs.keys(), ...queue.map(w => w.path), ...(sending || []).map(w => w.path)])].filter(p => p.startsWith(prefix)).map(path => ({ path, data: peek(path).data })).filter(x => x.data !== undefined).map(x => structuredClone(x)); }

// —— window.claude.use 的樣子 ——
// 文件名可能有斜線、空白（詞條、書名），後端路徑不容許，所以只轉這幾種字
const encode = s => s.replace(/[%/\s]/g, encodeURIComponent), decode = s => { try { return s.includes('%') ? decodeURIComponent(s) : s; } catch { return s; } };
const CODE = { conflict: 'conflict', login_required: 'revoked', revoked: 'revoked', forbidden: 'not_granted', bad_request: 'invalid_argument', too_large: 'invalid_argument', not_found: 'invalid_argument' };
const same = e => { throw { code: CODE[e?.code] || 'unavailable', message: e?.message }; };
/** store.js 的 data/users/owner/lists/own/x → 後端的 lists/own/x */
const strip = p => p.replace(/^data\/users\/owner\/?/, '');
const db = {
  wide: 40, // 容許 store.js 同時交這麼多份，這邊會合成一批
  collection(path) {
    const dir = strip(path);
    return { doc: id => db.doc(`${path}/${id}`), onSnapshot(cb, err) {
      const h = { dir, cb, first: false }; hears.add(h);
      if (cursor !== null) Promise.resolve().then(() => { if (hears.has(h) && !h.first) { h.first = true; shout(h); } });
      else settled().catch(e => { if (hears.delete(h)) err?.({ code: CODE[e?.code] || 'unavailable' }); });
      return () => hears.delete(h);
    } };
  },
  doc(path) {
    const p = strip(path), dir = p.match(/^lists\/[a-z]+/)?.[0] ?? dirOf(p), id = p.slice(dir && dir.length + 1), at = (dir && dir + '/') + encode(id), seen = () => docs.get(at)?.rev || 0;
    return { id, path,
      get: () => pull().then(() => { const { data, wait } = peek(at); return { id, exists: data !== undefined, data: () => data, metadata: { fromCache: false, hasPendingWrites: wait } }; }, same),
      set: d => write('set', at, d, false, seen()).catch(same),
      update: d => cursor !== null && peek(at).data === undefined ? Promise.reject({ code: 'invalid_argument' }) : write('merge', at, d, false, seen()).catch(same),
      delete: () => write('delete', at, undefined, false, seen()).catch(same),
    };
  },
};
/** 未登入或沒有這項能力時傳回 null */
export async function cloudUse(name) {
  if (!token) return null; const g = gen;
  const got = name === 'db' ? db : name === 'user' ? { id: async () => 'owner' }
    : name === 'tts' ? (await import('./player.js')).asVoice() : null;
  return g === gen ? got : null;
}
paint(); if (token) wake();
