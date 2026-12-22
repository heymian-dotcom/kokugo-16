import { dayOf, plusDays, dayDiff, hash, uid } from './dom.js';
import { next, interval, recall } from './fsrs.js';
// 學習記錄。先寫本機，再同步到你的私有數據庫（data/users/<你的 id>/，別人讀不到）。
//
// 卡片狀態是一個數組：[st, S, D, due, last, reps, lapses, u]
//   st 1 學習中（今天答錯過） 2 複習中 8 已掌握（不再出現） 9 擱置
//   due / last 毫秒；u 修改時間，多台設備合併時以新的為準
// 每天的計數按「這次打開」分開記（dev），合計時相加，所以多開幾個頁面也不會互相覆蓋。

const KEY = 'kokugo16.v1';
export const DEFAULTS = {
  name: '', sex: '', year: 'e1', furi: 'all', vert: true, size: 1, words: true, zh: 'hk', voice: 'auto', rate: 0.9, newKanji: 5, newWords: 8, cap: 80, keep: 0.9, seen: 0, decks: {}, u: 0, wipeAt: 0,
};
export const store = { prefs: structuredClone(DEFAULTS), cards: {}, log: {}, own: {}, notes: {}, prog: {}, exam: {}, pend: { own: {}, notes: {}, prog: {}, exam: {} }, base: {}, who: '', dev: uid(), sync: 'wait', why: '', lsBad: false };
const LISTS = ['own', 'notes', 'prog', 'exam']; // 生詞、作文與筆記、每課進度、考試成績

const subs = new Set();
export const onChange = f => { subs.add(f); return () => subs.delete(f); };
const emit = k => subs.forEach(f => f(k));
const mergePrefs = p => ({ ...structuredClone(DEFAULTS), ...p, decks: { ...DEFAULTS.decks, ...p?.decks } });

// —— 合併：來自雲端、別的標籤頁或本機存檔的任何一份記錄，都走這裏 ——
function takePrefs(p) {
  const wipeAt = Math.max(store.prefs.wipeAt || 0, p?.wipeAt || 0); let hit = false;
  if ((p?.u || 0) > (store.prefs.u || 0)) { store.prefs = mergePrefs(p); hit = true; }
  if (wipeAt > (takePrefs.at || 0)) { takePrefs.at = wipeAt; for (const [id, a] of Object.entries(store.cards)) if (a[7] < wipeAt) { delete store.cards[id]; hit = true; } }
  store.prefs.wipeAt = wipeAt; return hit;
}
/** first：第一次拿到雲端內容。這次打開後搶在它前面評過分的卡，若雲端其實更靠後，就取複習次數多的一方 */
function takeCard(id, a, first) {
  if (!Array.isArray(a) || a.length < 8 || a[7] < store.prefs.wipeAt) return false;
  const m = store.cards[id];
  const win = !m || (first && id in store.base && a[7] > store.base[id] ? a[5] >= m[5] : a[7] > m[7]);
  if (win) store.cards[id] = [...a]; return win;
}
function takeLog(day, dev, x) {
  const m = store.log[day]?.[dev]; if (m && (x.v || 0) <= (m.v || 0)) return false;
  (store.log[day] ||= {})[dev] = structuredClone(x); return true;
}
const acked = new Set(); // 本頁已經傳上去的改動，別的副本里還掛着的「待傳」不再理會
function absorb(v) {
  let hit = takePrefs(v.prefs);
  for (const [id, a] of Object.entries(v.cards || {})) hit = takeCard(id, a) || hit;
  for (const [day, devs] of Object.entries(v.log || {})) for (const [dev, x] of Object.entries(devs)) hit = takeLog(day, dev, x) || hit;
  for (const [id, u] of Object.entries(v.base || {})) if (!live) store.base[id] ??= u;
  for (const l of LISTS) {
    const box = store[l], pend = store.pend[l], theirs = v[l] || {}, tp = v.pend?.[l] || {};
    for (const [id, x] of Object.entries(theirs)) if (pend[id] !== 'del' && !acked.has(l + id + 'del') && (x.u || 0) > (box[id]?.u || 0) && (!live || tp[id])) { box[id] = x; if (tp[id]) pend[id] = tp[id]; hit = true; }
    for (const [id, what] of Object.entries(tp)) if (what === 'del' && pend[id] !== 'set' && !acked.has(l + id + 'del')) { if (box[id]) { delete box[id]; hit = true; } pend[id] = 'del'; }
  }
  return hit;
}

// —— 本機 ——
let loaded = false, lsTimer;
const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
export function saveLocal(now) {
  if (!loaded) return; clearTimeout(lsTimer);
  const go = () => {
    const v = read(KEY); if (v && (v.who || '') === store.who) absorb(v);
    const { prefs, cards, log, own, notes, prog, exam, pend, base, who } = store;
    try { localStorage.setItem(KEY, JSON.stringify({ prefs, cards, log, own, notes, prog, exam, pend, base, who })); store.lsBad = false; }
    catch { if (!store.lsBad) { store.lsBad = true; emit('sync'); } }
  };
  now ? go() : lsTimer = setTimeout(go, 400);
}
export function loadLocal() {
  const v = read(KEY); if (v) { store.who = v.who || ''; absorb(v); }
  try { store.dev = v && sessionStorage.getItem('k16-dev') || store.dev; sessionStorage.setItem('k16-dev', store.dev); } catch { /* 用臨時的 */ }
  loaded = true;
}
addEventListener('storage', e => { if (e.key !== KEY || !loaded || !e.newValue) return; const v = read(KEY); if (v && (v.who || '') === store.who && absorb(v)) emit('data'); });
/** 同一個瀏覽器換了賬號：各存各的，不混在一起 */
function signIn(id) {
  if (store.who && store.who !== id) {
    saveLocal(true); try { localStorage.setItem(KEY + '.' + store.who, localStorage.getItem(KEY)); localStorage.removeItem(KEY); } catch { /* 忽略 */ }
    Object.assign(store, { prefs: structuredClone(DEFAULTS), cards: {}, log: {}, own: {}, notes: {}, prog: {}, exam: {}, pend: { own: {}, notes: {}, prog: {}, exam: {} }, base: {}, dev: uid() }); takePrefs.at = 0;
    const v = read(KEY + '.' + id); if (v) absorb(v); emit('data');
  }
  store.who = id; saveLocal();
}
/** 新設備第一次打開：雲端的進度還沒取回來，先別排新詞 */
export const waiting = () => store.sync === 'wait' && !Object.keys(store.cards).length;

// —— 數據庫 ——
let db = null, root = '', live = false, dead = false, retryAt = 0, need = false, use = null, slow, offs = [];
let remote = new Set(), early = {};
const dirty = new Map(), busy = new Set(), again = new Set();
const shard = id => 'srs-' + hash(id) % 16;
const month = day => 'log-' + day.slice(0, 7);
const setSync = (s, why = '') => { if (store.sync !== s || store.why !== why) { store.sync = s; store.why = why; emit('sync'); } };
const waitingItems = () => LISTS.some(l => Object.values(store.pend[l]).some(w => w !== 'big'));
const settle = () => { if (live && !dead) setSync(dirty.size || busy.size || waitingItems() ? 'busy' : 'ok'); };

export async function connect(u) {
  use = u; need = false; clearTimeout(slow);
  slow = setTimeout(() => { if (!live) { setSync('local', '暫時連不上雲端，先存在這台設備上，連上後自動補傳'); need = true; } }, 10000);
  const [d, user] = await Promise.all([use('db'), use('user')]);
  const id = user && await user.id().catch(() => null);
  if (!d || !id) { clearTimeout(slow); need = !!window.claude; setSync('local', need ? '' : '記錄只存在這個瀏覽器，不會同步到其他裝置。清除瀏覽資料，或者很久沒有打開這一頁，記錄都可能消失，請間中下載備份'); return; }
  db = d; root = `data/users/${id}`; signIn(id); subscribe();
}
function subscribe() {
  offs.forEach(f => f()); need = false;
  const lost = e => {
    clearTimeout(slow); live = false; const c = e?.code;
    if (['revoked', 'not_granted', 'invalid_argument', 'capability_disabled', 'capability_removed'].includes(c)) { dead = true; setSync('local', c === 'revoked' ? '雲端連接斷開，刷新頁面可重連' : '雲端在這裏用不了，記錄存在這台設備上'); }
    else { need = true; setSync('local', '雲端暫時連不上，先存在這台設備上，連上後自動補傳'); }
  };
  offs = [db.collection(root).onSnapshot(onMain, lost), ...LISTS.map(l => db.collection(`${root}/lists/${l}`).onSnapshot(s => onList(l, s), lost))];
}
const reconnect = () => { if (dead || !use || !need) return; if (db && root) subscribe(); else connect(use); };
setInterval(() => { if (!document.hidden) reconnect(); }, 30000);

function onMain(s) {
  const sure = !s.metadata.fromCache, firm = sure && !s.metadata.hasPendingWrites, first = sure && !live && !dead, at = {};
  let hit = false;
  for (const d of s.docs) at[d.id] = d.data() || {};
  if (at.prefs) hit = takePrefs(first && Object.keys(early).length ? { ...at.prefs, ...early, decks: { ...at.prefs.decks, ...early.decks }, u: Date.now() } : at.prefs) || hit;
  for (const [doc, v] of Object.entries(at)) {
    if (doc.startsWith('srs-')) for (const [id, a] of Object.entries(v.c || {})) hit = takeCard(id, a, first) || hit;
    else if (doc.startsWith('log-')) for (const [day, devs] of Object.entries(v.d || {})) for (const [dev, x] of Object.entries(devs)) hit = takeLog(day, dev, x) || hit;
  }
  if (firm) remote = new Set(s.docs.filter(d => !d.metadata?.hasPendingWrites).map(d => d.id));
  if (first) { clearTimeout(slow); live = true; reconcile(at); store.base = {}; early = {}; settle(); flushSoon(0); hit = true; }
  if (hit) { saveLocal(); emit('data'); }
}
/** 第一次拿到雲端的確切內容後，把本機更新的部分補傳上去 */
function reconcile(at) {
  for (const [id, a] of Object.entries(store.cards)) if (a[7] > (at[shard(id)]?.c?.[id]?.[7] ?? -1)) mark(shard(id), id);
  for (const [day, devs] of Object.entries(store.log)) for (const [dev, x] of Object.entries(devs)) if ((x.v || 0) > (at[month(day)]?.d?.[day]?.[dev]?.v ?? -1)) mark(month(day), day + '|' + dev);
  if (store.prefs.u > (at.prefs?.u || 0)) mark('prefs', 'all');
}
const ready = {};
function onList(list, s) {
  if (s.metadata.fromCache) return;
  const seen = new Set(), box = store[list], pend = store.pend[list]; let hit = false;
  for (const d of s.docs) {
    seen.add(d.id); if (pend[d.id] === 'del') continue;
    const v = d.data(); if ((v.u || 0) > (box[d.id]?.u || 0)) { box[d.id] = structuredClone(v); hit = true; }
  }
  for (const id of Object.keys(box)) if (!seen.has(id) && !pend[id]) { delete box[id]; hit = true; }
  if (hit) { saveLocal(); emit('data'); }
  if (!ready[list]) { ready[list] = true; pushPend(); }
}

function mark(doc, key) { if (!dirty.has(doc)) dirty.set(doc, new Set()); dirty.get(doc).add(key); }
let flushTimer;
function flushSoon(ms = 1200) { if (!live) return; settle(); clearTimeout(flushTimer); flushTimer = setTimeout(() => [...dirty.keys()].forEach(flush), ms); }
export function flushNow() { saveLocal(true); if (live) { [...dirty.keys()].forEach(flush); pushPend(); } }

/** keys 為空時寫出整份文檔 */
function body(doc, keys) {
  if (doc === 'prefs') return structuredClone(store.prefs);
  if (doc.startsWith('srs-')) { const c = {}; for (const id of keys || Object.keys(store.cards)) if (shard(id) === doc && store.cards[id]) c[id] = store.cards[id]; return { c }; }
  const d = {}, all = keys ? [...keys].map(k => k.split('|')) : Object.entries(store.log).filter(([day]) => month(day) === doc).flatMap(([day, devs]) => Object.keys(devs).map(dev => [day, dev]));
  for (const [day, dev] of all) if (store.log[day]?.[dev]) (d[day] ||= {})[dev] = store.log[day][dev];
  return { d };
}
async function flush(doc) {
  if (busy.has(doc)) { again.add(doc); return; }
  const keys = dirty.get(doc); if (!keys?.size || !live || Date.now() < retryAt) return;
  dirty.delete(doc); busy.add(doc);
  const ref = db.doc(`${root}/${doc}`), whole = doc === 'prefs' || keys.has('*');
  try {
    if (whole) await ref.set(body(doc));
    else {
      // 只有確認過「存在」才 update；説不準就先讀一次，免得整份覆蓋別的設備剛寫的內容
      let has = remote.has(doc) || (await ref.get()).exists;
      if (has) try { await ref.update(body(doc, keys)); } catch (e) { if (e?.code !== 'invalid_argument' || (await ref.get()).exists) throw e; has = false; }
      if (!has) await ref.set(body(doc));
    }
    remote.add(doc);
  } catch (e) { keys.forEach(k => mark(doc, k)); failed(e); }
  finally { busy.delete(doc); if (again.delete(doc) && Date.now() >= retryAt) flush(doc); else if (Date.now() >= retryAt) settle(); }
}
function failed(e) {
  const c = e?.code, stop = { quota_exceeded: '雲端空間滿了，記錄先留在這台設備上', invalid_argument: '沒有寫入雲端的權限，記錄只存在這台設備上', revoked: '雲端連接斷開，刷新頁面可重連', not_granted: '雲端連接斷開，刷新頁面可重連' }[c];
  if (stop) { live = false; dead = true; setSync('local', stop); return; }
  retryAt = Date.now() + 8000; setSync('retry', '雲端沒有應答，稍後自動再試');
  clearTimeout(failed.t); failed.t = setTimeout(() => { retryAt = 0; flushSoon(0); pushPend(); }, 8000 + Math.random() * 3000);
}

// —— 自建詞卡、寫作記錄：一條一個文檔，排隊一條條傳 ——
const MAX = 240000;
function put(list, id, v) { store[list][id] = { ...v, u: Date.now() }; store.pend[list][id] = new Blob([JSON.stringify(v)]).size > MAX ? 'big' : 'set'; acked.delete(list + id + 'del'); return store.pend[list][id] !== 'big'; }
/** 返回 false 表示太長，只留在本機 */
export function saveItem(list, id, v) { const ok = put(list, id, v); saveLocal(); pushPend(); emit('data'); return ok; }
export function saveItems(list, all) { for (const [id, v] of all) put(list, id, v); saveLocal(); pushPend(); emit('data'); }
export function dropItem(list, id) { delete store[list][id]; store.pend[list][id] = 'del'; saveLocal(); pushPend(); emit('data'); }
let pushing = false;
async function pushPend() {
  if (pushing || !live) return; pushing = true;
  try {
    for (const list of LISTS) if (ready[list]) for (let id; live && (id = Object.keys(store.pend[list]).find(i => store.pend[list][i] !== 'big'));) {
      const what = store.pend[list][id], u = store[list][id]?.u, ref = db.doc(`${root}/lists/${list}/${id}`); settle();
      try { what === 'del' ? await ref.delete() : await ref.set(structuredClone(store[list][id])); }
      catch (e) { if (e?.code === 'invalid_argument' && what === 'set' && JSON.stringify(store[list][id]).length > 60000) { store.pend[list][id] = 'big'; continue; } failed(e); return; }
      if (store.pend[list][id] === what && store[list][id]?.u === u) { delete store.pend[list][id]; if (what === 'del') acked.add(list + id + 'del'); }
    }
    saveLocal();
  } finally { pushing = false; if (Date.now() >= retryAt) settle(); }
}

// —— 寫入口 ——
export function setPrefs(p) {
  if (!live) early = { ...early, ...p, decks: { ...early.decks, ...p.decks } };
  store.prefs = mergePrefs({ ...store.prefs, ...p, decks: { ...store.prefs.decks, ...p.decks }, u: Date.now() }); saveLocal(); mark('prefs', 'all'); flushSoon(); emit('prefs');
}
export function setCard(id, a) {
  if (!live) store.base[id] ??= store.cards[id]?.[7] ?? -1;
  store.cards[id] = [...a.slice(0, 7), Math.max(Date.now(), (store.cards[id]?.[7] || 0) + 1)]; saveLocal(); mark(shard(id), id); flushSoon();
}
/** 今天的計數。o 例：{r:1,ok:1} 或 {q:{語法:[1,1]}}；sign=-1 用於撤銷 */
export function tally(o, sign = 1) {
  const day = dayOf(), me = (store.log[day] ||= {})[store.dev] ||= {};
  for (const [k, x] of Object.entries(o)) {
    if (typeof x === 'number') me[k] = (me[k] || 0) + sign * x;
    else { const box = me[k] ||= {}; for (const [c, arr] of Object.entries(x)) box[c] = arr.map((n, i) => (box[c]?.[i] || 0) + sign * n); }
  }
  me.v = Math.max(Date.now(), (me.v || 0) + 1); saveLocal(); mark(month(day), day + '|' + store.dev); flushSoon();
}
/** 某天所有設備合計。r 詞卡次數 ok 記得 n 新詞 rr/rk 隔天複習的次數/記住 s 秒 e 錯題重做 q 做題 t 其他練習 */
export function dayTotal(day) {
  const t = { r: 0, ok: 0, n: 0, rr: 0, rk: 0, s: 0, e: 0, q: {}, t: {} };
  for (const x of Object.values(store.log[day] || {})) for (const [k, v] of Object.entries(x)) {
    if (k === 'v') continue;
    if (typeof v === 'number') t[k] = Math.max(0, (t[k] || 0) + v);
    else for (const [c, a] of Object.entries(v)) t[k][c] = a.map((n, i) => n + (t[k][c]?.[i] || 0));
  }
  return t;
}
export const active = day => { const t = dayTotal(day); return t.r + Object.values(t.q).reduce((a, x) => a + x[1], 0) + Object.values(t.t).reduce((a, x) => a + x[0], 0); };
export function streak() { let n = 0, i = active(dayOf()) ? 0 : -1; while (active(dayOf(plusDays(i) + 1))) { n++; i--; } return n; }

// —— 調度 ——
const BLANK = [0, 0, 0, 0, 0, 0, 0, 0];
export const state = id => store.cards[id];
export const isNew = id => !store.cards[id] || !store.cards[id][5] && store.cards[id][0] < 8;
export const isDue = (id, end = plusDays(1)) => { const a = store.cards[id]; return !!a && a[0] < 8 && a[5] > 0 && a[3] < end; };
/** 預告四個按鈕各自的下次間隔（天）；0 = 忘了，今天還會再出現。今天忘過的，明天一定再考 */
export function preview(id) {
  const a = store.cards[id] || BLANK, t = a[4] ? Math.max(0, dayDiff(a[4], Date.now())) : 0;
  const iv = [1, 2, 3, 4].map(g => { const n = next(a[1], a[2], g, t); return { ...n, iv: g === 1 ? 0 : interval(n.S, store.prefs.keep) }; });
  for (let g = 2; g < 4; g++) if (iv[g].iv <= iv[g - 1].iv && iv[g].iv < 3650) iv[g].iv = iv[g - 1].iv + 1;
  if (a[0] === 1 && t < 1) { iv[1].iv = iv[2].iv = 1; iv[3].iv = 2; }
  return iv;
}
/** 評分並排下一次；返回撤銷所需的舊狀態 */
export function grade(id, g) {
  const prev = store.cards[id] ? [...store.cards[id]] : null, a = prev || BLANK, p = preview(id)[g - 1], now = Date.now();
  let iv = p.iv; if (iv > 6) iv += hash(id + a[5]) % Math.max(1, Math.round(iv * 0.08)); // 錯開同一天的扎堆
  const fresh = !a[5], old = !fresh && dayDiff(a[4], now) >= 1;
  setCard(id, [g === 1 ? 1 : 2, +p.S.toFixed(4), +p.D.toFixed(3), g === 1 ? now : plusDays(iv), now, a[5] + 1, a[6] + (g === 1 && old ? 1 : 0)]);
  return { prev, t: { r: 1, ok: g > 1 ? 1 : 0, n: fresh ? 1 : 0, rr: old ? 1 : 0, rk: old && g > 1 ? 1 : 0 } };
}
export const putBack = (id, prev) => setCard(id, prev || BLANK);
export const strength = id => { const a = store.cards[id]; return a && a[5] ? recall((Date.now() - a[4]) / 86400000, a[1]) : 0; };
export function stage(id) {
  const a = store.cards[id]; if (!a || !a[5] && a[0] < 8) return 'new';
  return a[0] === 8 ? 'done' : a[0] === 9 ? 'off' : a[1] >= 21 ? 'firm' : 'learn';
}
export const STAGE = { new: '沒學過', learn: '學習中', firm: '記牢了', done: '已掌握', off: '擱置' };

// —— 備份 ——
export const exportAll = () => JSON.stringify({ app: 'kokugo16', at: new Date().toISOString(), prefs: store.prefs, cards: store.cards, log: store.log, own: store.own, notes: store.notes, prog: store.prog, exam: store.exam });
export function importAll(text) {
  const v = JSON.parse(text); if (v.app !== 'kokugo16') throw new Error('不是本軟件導出的備份');
  let n = 0; const now = Date.now();
  for (const [id, a] of Object.entries(v.cards || {})) {
    const m = store.cards[id]; if (!Array.isArray(a) || a.length !== 8 || !a[5] && a[0] < 8) continue;
    if (!m || !m[5] && m[0] < 8 || a[7] > m[7]) { store.cards[id] = [...a.slice(0, 7), now]; mark(shard(id), id); n++; }
  }
  for (const [day, devs] of Object.entries(v.log || {})) for (const [dev, x] of Object.entries(devs)) if (takeLog(day, dev, x)) mark(month(day), day + '|' + dev);
  for (const list of LISTS) for (const [id, x] of Object.entries(v[list] || {})) if (!store[list][id] || (x.u || 0) > (store[list][id].u || 0)) { put(list, id, x); n++; }
  if ((v.prefs?.u || 0) > (store.prefs.u || 0)) { store.prefs = mergePrefs({ ...v.prefs, wipeAt: store.prefs.wipeAt }); mark('prefs', 'all'); }
  saveLocal(true); flushSoon(0); pushPend(); emit('data'); emit('prefs'); return n;
}
/** 清空複習進度（自建詞卡和寫作記錄保留）。記下清空的時刻，別的設備上更早的進度也隨之作廢 */
export function resetProgress() {
  const docs = new Set([...Object.keys(store.cards).map(shard), ...[...remote].filter(d => d.startsWith('srs-'))]);
  store.cards = {}; store.base = {}; store.prefs = { ...store.prefs, wipeAt: Date.now(), u: Date.now() }; takePrefs.at = store.prefs.wipeAt;
  mark('prefs', 'all'); docs.forEach(d => mark(d, '*')); saveLocal(true); flushSoon(0); emit('data');
}

addEventListener('pagehide', flushNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNow(); else reconnect(); });
addEventListener('online', () => { retryAt = 0; reconnect(); flushSoon(0); pushPend(); });
