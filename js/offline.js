import { cloud, onCloud, CloudError } from './cloud.js';
import { during, fetchMedia, voiceOf, speak } from './oai.js';
import { store } from './store.js';
import { cut } from './player.js';
// 離線聲音：AI 語音和自己的錄音放在這部裝置的 IndexedDB。
//   clips：一句一份 {k, buf, ms, n}，k 是「文字＋聲音＋語氣」；packs：一次下載 {id, title, kind, go, keys, size, at, n, miss, data}；takes：自己的錄音 {id, buf, type, ms, at, title, unit}
// 「登出並清走本機記錄」之後（store.cut），下次打開時這裏舊的也一併清走。
const NAME = 'kokugo16-audio';
let opening = null;
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const open = () => opening ||= new Promise((ok, no) => {
  if (!self.indexedDB) return no(new CloudError('no_store')); const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('clips', { keyPath: 'k' }); d.createObjectStore('packs', { keyPath: 'id' }); d.createObjectStore('takes', { keyPath: 'id' }); };
  r.onsuccess = () => { const d = r.result; d.onversionchange = d.onclose = () => { try { d.close(); } catch { /* 已關 */ } opening = null; }; ok(d); }; r.onerror = () => no(new CloudError('no_store')); r.onblocked = () => no(new CloudError('no_store'));
}).then(clean).catch(e => { opening = null; throw e; });
const at = async (name, mode, f) => { const d = await open(), t = d.transaction(name, mode), done = new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(new CloudError(t.error?.name === 'QuotaExceededError' ? 'no_space' : 'no_store')); }); done.catch(() => {}); const v = await f(t.objectStore(name)); if (mode === 'readwrite') await done; return v; };
/** 清走過本機記錄：之前下載的也不可以留 */
async function clean(d) {
  if (!store.cut) return d; const t = d.transaction(['clips', 'packs', 'takes'], 'readwrite'), done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); }); done.catch(() => {});
  const P = await wrap(t.objectStore('packs').getAll()), T = await wrap(t.objectStore('takes').getAll());
  if ([...P, ...T].some(x => x.at < store.cut)) { for (const s of ['clips', 'packs', 'takes']) t.objectStore(s).clear(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); have.clear(); }
  await done; return d;
}
/** 全部刪除 */
export const wipe = async () => { for (const s of ['clips', 'packs', 'takes']) await at(s, 'readwrite', o => { o.clear(); }); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); have.clear(); };

export const keyOf = (text, { voice = '', style = '' } = {}) => JSON.stringify([text, voice, style]);
const urls = new Map(), have = new Set();
/** 知道哪些句子已下載，播放前先叫一次 */
export const ready = () => at('clips', 'readonly', s => wrap(s.getAllKeys())).then(L => { have.clear(); L.forEach(k => have.add(k)); }).catch(() => {});
onCloud(() => { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); });
const keep = (k, buf, type) => { const u = URL.createObjectURL(new Blob([buf], { type })); urls.set(k, u); if (urls.size > 60) { const [a, b] = urls.entries().next().value; urls.delete(a); URL.revokeObjectURL(b); } return u; };
/** 一句的播放網址：有下載就用本機的，否則向後端要 */
export async function soundURL(text, opt) {
  const k = keyOf(text, opt); if (urls.has(k)) return urls.get(k);
  if (have.has(k)) { const c = await at('clips', 'readonly', s => wrap(s.get(k))).catch(() => null); if (c?.buf) return keep(k, c.buf, 'audio/mpeg'); }
  return speak(text, opt);
}
/** 這幾句是不是全部已下載（不用連線，也不收費）。先叫過 ready() */
export const allHere = L => toItems(L).every(x => x.wait || have.has(keyOf(x.text, x.opt)));
/** player.play 的 items：每句按播放器同樣的方法分段，逐段看有沒有下載 */
export const toItems = L => L.flatMap((x, i) => x.wait ? [{ wait: x.wait, line: x.line ?? i }] : cut(x.text).filter(t => /[\p{L}\p{N}]/u.test(t)).map(text => { const o = { voice: x.voice, style: x.style }; return { url: () => soundURL(text, o), line: x.line ?? i, text, say: text, opt: o, lang: x.lang }; }));

const LATER = ['rate_limited', 'upstream_busy', 'timeout'], STOP = ['cancelled', 'offline', 'login_required', 'budget', 'upstream_key', 'upstream_quota', 'upstream_region', 'upstream_model', 'no_space', 'no_store'];
const nap = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); no(new CloudError('cancelled')); }, { once: true }); });
/**
 * 下載一批句子。L：[{text, voice, style, line}]；onStep({done, all, size})。個別一句合成不到就記在 miss，不停下整批。
 * 中途停下時，已下載的一部分也會列出（part），可以刪除或者再按一次接着下載。→ {id, n, size, miss}
 */
export const download = (L, o) => during(() => fetchAll(L, o));
async function fetchAll(L, { id, title, kind, go, data, signal, onStep } = {}) {
  const want = new Map(); for (const x of toItems(L)) if (!x.wait) want.set(keyOf(x.text, x.opt), x); await ready();
  const keys = [...want.keys()], queue = keys.slice(), miss = []; let done = 0, size = 0, bad = null; navigator.storage?.persist?.().catch?.(() => {});
  const one = async () => {
    for (let k; !bad && (k = queue.shift()) !== undefined;) {
      if (signal?.aborted) throw new CloudError('cancelled'); const x = want.get(k); let c = have.has(k) ? await at('clips', 'readonly', s => wrap(s.get(k))).catch(() => null) : null;
      for (let n = 0; !c; n++) {
        try { const v = await voiceOf(x.text, { ...x.opt, signal }), buf = await (await fetchMedia(v.id, signal)).arrayBuffer(); c = { k, buf, ms: v.ms, n: buf.byteLength }; await at('clips', 'readwrite', s => { s.put(c); }); have.add(k); }
        catch (e) { c = null; if (signal?.aborted) throw new CloudError('cancelled'); if (LATER.includes(e?.code) && n < 5) { await nap((e.retry || 2 ** n) * 1000, signal); continue; } if (STOP.includes(e?.code) || miss.length > 5 && miss.length > done / 2) { bad = e; throw e; } miss.push(k); break; }
      }
      done++; size += c?.n || 0; onStep?.({ done, all: keys.length, size });
    }
  };
  const save = async more => { const pack = { id, title, kind, go, keys: keys.filter(k => have.has(k)), size, n: keys.length, miss, data, at: Date.now(), ...more }; await at('packs', 'readwrite', s => { s.put(pack); }); return pack; };
  running++; try { await Promise.all([one(), one(), one()]); } catch (e) { const old = await packOf(id); if (done && !(old && !old.part) && e?.code !== 'no_store') await save({ part: true }).catch(() => {}); throw e; } finally { running--; }
  return save();
}
/** 已下載的清單，新的在前（不含聲音本身） */
export const packs = () => at('packs', 'readonly', s => wrap(s.getAll())).then(L => L.sort((a, b) => b.at - a.at)).catch(() => []);
export const packOf = id => at('packs', 'readonly', s => wrap(s.get(id))).then(v => v || null).catch(() => null);
let running = 0;
/** 刪除一份，連同只有它用的句子；沒有下載在進行時，順便清走不屬於任何一份的 */
export async function dropPack(id) {
  const all = await packs(), me = all.find(p => p.id === id); if (!me) return; const others = new Set(all.filter(p => p !== me).flatMap(p => p.keys));
  const K = running ? me.keys : await at('clips', 'readonly', s => wrap(s.getAllKeys())); await at('clips', 'readwrite', s => { for (const k of K) if (!others.has(k)) { s.delete(k); have.delete(k); const u = urls.get(k); if (u) { URL.revokeObjectURL(u); urls.delete(k); } } }); await at('packs', 'readwrite', s => { s.delete(id); });
}
export const mb = n => n < 100000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`;

// —— 自己的錄音 ——
const TAKES = 30;
export async function saveTake(id, blob, more = {}) { const buf = await blob.arrayBuffer(); await at('takes', 'readwrite', s => { s.put({ id, buf, type: blob.type, n: buf.byteLength, at: Date.now(), ...more }); }); const L = await takes(); for (const x of L.slice(TAKES)) await dropTake(x.id); }
export const takes = () => at('takes', 'readonly', s => wrap(s.getAll())).then(L => L.map(({ buf, ...x }) => x).sort((a, b) => b.at - a.at)).catch(() => []);
export const takeOf = id => at('takes', 'readonly', s => wrap(s.get(id))).then(x => x ? new Blob([x.buf], { type: x.type }) : null).catch(() => null);
export const dropTake = id => at('takes', 'readwrite', s => { s.delete(id); }).catch(() => {});

/** 錯誤 → 中文；不是這裏的錯誤就傳回空字串 */
export const storeMsg = e => ({ no_space: '這部裝置的空間不夠，先刪除一些已下載的聲音。', no_store: '瀏覽器不准在這部裝置存放聲音（可能是私密瀏覽），仍然可以連線收聽。' })[e?.code] || '';

// —— 裝置語音：AI 語音讀錯或讀不到一句時頂上 ——
let liveUtt = null;
export function deviceSay(text, { rate = 1, lang = 'ja' } = {}) {
  const S = globalThis.speechSynthesis; if (!S || document.hidden) return null; // 鎖屏時裝置語音不會出聲，不等它
  const V = S.getVoices(), v = V.find(x => lang === 'ja' ? /^ja/i.test(x.lang) : /^(zh-HK|yue)/i.test(x.lang)) || (lang === 'ja' ? null : V.find(x => /^zh/i.test(x.lang))); if (!v) return null;
  const u = liveUtt = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; u.rate = rate; let t; const p = new Promise(ok => { const done = () => { if (liveUtt === u) liveUtt = null; ok(); }; u.onend = u.onerror = done; t = setTimeout(() => { S.cancel(); done(); }, 4000 + text.length * 450 / rate); }).finally(() => clearTimeout(t)); p.cancel = () => { clearTimeout(t); if (liveUtt === u) liveUtt = null; S.cancel(); }; S.cancel(); S.speak(u); return p;
}
export const signedIn = () => cloud.in;
