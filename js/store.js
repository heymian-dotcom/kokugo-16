import { dayOf, plusDays, dayDiff, hash, uid } from './dom.js';
import { next, interval, recall } from './fsrs.js';
import { textsOf } from './live.js';
// 學習記錄。先寫本機，再同步到你的私有數據庫（data/users/<你的 id>/，別人讀不到）。
//
// 卡片狀態是一個數組：[st, S, D, due, last, reps, lapses, u]
//   st 1 學習中（今天答錯過） 2 複習中 8 已掌握（不再出現） 9 擱置
//   due / last 毫秒；u 修改時間，多台設備合併時以新的為準
// 每天的計數按「這次打開」分開記（dev），合計時相加，所以多開幾個頁面也不會互相覆蓋。

const KEY = 'kokugo16.v1';
export const DEFAULTS = {
  name: '', sex: '', year: 'e1', furi: 'all', vert: true, size: 1, paper: 'system', face: 'auto', leading: 'normal', margin: 'normal', words: true, zh: 'hk', voice: 'auto', rate: 0.9, newKanji: 5, newWords: 8, cap: 80, keep: 0.9, seen: 0, decks: {}, u: 0, wipeAt: 0,
};
// 鍵名來自備份檔和雲端，所以用沒有原型的物件：名叫 __proto__ 也只是普通鍵，寫不到 Object.prototype
const blank = () => Object.create(null), four = () => ({ own: blank(), notes: blank(), prog: blank(), exam: blank() });
/** pend：未傳的改動（'set'、'del'、'big'）；from：改動之前是哪一版（u），用來分辨雲端那一版自己有沒有見過；outAt：何時登出；cut：何時清走過本機記錄 */
const empty = () => ({ prefs: structuredClone(DEFAULTS), cards: blank(), log: blank(), ...four(), pend: four(), from: blank(), base: blank(), guest: [], outAt: 0 });
export const store = { ...empty(), who: '', cut: 0, dev: uid(), sync: 'wait', why: '', lsBad: false };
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
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^[\da-z-]{1,60}$/i.test(dev) || !plain(x)) return false;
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
    const since = id => { store.from[l + '/' + id] ??= v.from?.[l + '/' + id] || 0; };
    for (const [id, x] of Object.entries(theirs)) if (plain(x) && pend[id] !== 'del' && !acked.has(l + id + 'del') && (x.u || 0) > (box[id]?.u || 0) && (!live || tp[id])) { box[id] = x; if (tp[id]) { pend[id] = tp[id]; since(id); } hit = true; }
    for (const [id, what] of Object.entries(tp)) if (what === 'del' && pend[id] !== 'set' && !acked.has(l + id + 'del')) { if (box[id]) { delete box[id]; hit = true; } pend[id] = 'del'; since(id); }
  }
  return hit;
}

// —— 本機 ——
let loaded = false, lsTimer;
const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
export function saveLocal(now) {
  if (!loaded) return; clearTimeout(lsTimer);
  const go = () => {
    const v = read(KEY); cleared(v); if (v && (v.who || '') === store.who) absorb(v);
    const { prefs, cards, log, own, notes, prog, exam, pend, from, base, who, guest, outAt, cut } = store;
    try { localStorage.setItem(KEY, JSON.stringify({ prefs, cards, log, own, notes, prog, exam, pend, from, base, who, guest, outAt, cut })); store.lsBad = false; }
    catch { if (!store.lsBad) { store.lsBad = true; emit('sync'); } }
  };
  now ? go() : lsTimer = setTimeout(go, 400);
}
export function loadLocal() {
  const v = read(KEY); if (v) { store.who = v.who || ''; store.guest = v.guest || []; store.outAt = v.outAt || 0; store.cut = v.cut || 0; absorb(v); }
  try { store.dev = v && sessionStorage.getItem('k16-dev') || store.dev; sessionStorage.setItem('k16-dev', store.dev); } catch { /* 用臨時的 */ }
  loaded = true;
}
addEventListener('storage', e => { if (e.key !== KEY || !loaded || !e.newValue) return; const v = read(KEY); if (cleared(v)) { emit('data'); emit('prefs'); } if (v && (v.who || '') === store.who) { const pu = store.prefs.u; if (absorb(v)) { emit('data'); if (store.prefs.u !== pu) emit('prefs'); } } });
const reset = () => { Object.assign(store, empty(), { dev: uid() }); takePrefs.at = 0; early = {}; for (const s of [dirty, ours, acked]) s.clear(); };
/** 另一個分頁清走了本機記錄：這一頁記憶體裏的一份也不可以留，更不可以寫回去 */
function cleared(v) { if ((v?.cut || 0) <= store.cut) return false; reset(); store.who = ''; store.cut = v.cut; return true; }
/** 清走這部裝置上的全部記錄，雲端的不受影響。只在登出之後、或登入之前叫 */
export function forget() {
  clearTimeout(lsTimer); reset(); store.who = ''; store.cut = Date.now();
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(KEY + '.')) localStorage.removeItem(k); localStorage.setItem(KEY, JSON.stringify({ cut: store.cut })); sessionStorage.removeItem('k16-dev'); } catch { /* 忽略 */ }
  emit('data'); emit('prefs');
}
/** 登出之後（或者從未登入時）在這部裝置寫下的項數：下次登入時要問清楚是不是本人 */
export function strays() {
  const t = store.who ? store.outAt : -1; if (!t) return 0;
  return [store.cards, ...LISTS.map(l => store[l])].reduce((n, box) => n + Object.values(box).filter(x => (Array.isArray(x) ? x[7] : x.u || 0) > t).length, store.prefs.u > t && store.prefs.u ? 1 : 0) + LISTS.reduce((n, l) => n + (t > 0 ? Object.values(store.pend[l]).filter(w => w === 'del').length : 0), 0);
}
/** 只在這部裝置、未傳到雲端的項數（太長而傳不到的也算） */
export const unsent = () => dirty.size + busy.size + LISTS.reduce((n, l) => n + Object.keys(store.pend[l]).length, 0);
/** 同一個瀏覽器換了賬號：各存各的，不混在一起 */
function signIn(id) {
  if (store.who && store.who !== id) {
    saveLocal(true); try { localStorage.setItem(KEY + '.' + store.who, localStorage.getItem(KEY)); localStorage.removeItem(KEY); } catch { /* 忽略 */ }
    reset(); const v = read(KEY + '.' + id); if (v) absorb(v); emit('data');
  }
  // 未登入時已有記錄：這批東西從未和雲端對過，第一次對上時要逐項合併，不可以只看時間新舊（見 welcome、join）
  else if (!store.who && loaded) store.guest = ['main', ...LISTS];
  store.who = id; store.outAt = 0; saveLocal();
}
const met = k => { store.guest = store.guest.filter(x => x !== k); };
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
/** 兩邊都有同一課、同一張試卷、同一篇作文：成績取高的，完成過的照計，寫過的字兩份都留。first：兩邊從未對過 */
function join(list, a, b, first) {
  const [old, now] = (a.u || 0) > (b.u || 0) ? [b, a] : [a, b], o = { ...old, ...now };
  for (const k of Object.keys(old)) { if (plain(old[k]) && plain(now[k]) && k !== 'fb' && k !== 'v') o[k] = { ...old[k], ...now[k] }; else if (k === 'ondoku' && now[k]) o[k] = [...new Set([...old[k], ...now[k]])].sort((x, y) => x - y).slice(-60); }
  if ((old.best ?? -1) > (now.best ?? -1)) { o.best = old.best; if (old.v) o.v = old.v; } if (list === 'exam' && old.n && now.n && old.at !== now.at) o.n = first ? old.n + now.n : Math.max(old.n, now.n) + 1;
  if (list === 'notes') { const L = new Map(); for (const x of [...(old.old || []), ...(now.old || []), { text: old.text, at: old.at || old.u || 0 }]) if (x.text && x.text !== now.text) L.set(x.text, x); if (L.size || o.old) o.old = [...L.values()].slice(-10); }
  return o;
}
/** 第一次對上雲端：卡片取溫習次數多的一方；設定只補雲端沒有改過的項目；雲端以前清空過進度，不影響這部裝置原有的卡 */
function welcome(at) {
  const cloudPrefs = at.prefs, wiped = cloudPrefs?.wipeAt || 0; store.prefs.wipeAt = takePrefs.at = 0; met('main');
  for (const m of Object.values(store.cards)) if (m[7] < wiped) m[7] = wiped + 1;
  for (const [doc, v] of Object.entries(at)) if (doc.startsWith('srs-')) for (const [id, a] of Object.entries(v.c || {})) { const m = store.cards[id]; if (m && Array.isArray(a) && a.length >= 8) { if (a[5] >= m[5]) store.cards[id] = [...a]; else m[7] = Math.max(m[7], a[7] + 1); } }
  if (!cloudPrefs || !store.prefs.u) return null;
  const mine = store.prefs, o = { ...cloudPrefs, decks: { ...cloudPrefs.decks, ...mine.decks }, u: Date.now() }, same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  for (const k of Object.keys(DEFAULTS)) if (!['u', 'wipeAt', 'decks'].includes(k) && !same(mine[k], DEFAULTS[k]) && (k in early || cloudPrefs[k] === undefined || same(cloudPrefs[k], DEFAULTS[k]))) o[k] = mine[k];
  return o;
}
/** 新設備第一次打開：雲端的進度還沒取回來，先別排新詞 */
export const waiting = () => store.sync === 'wait' && !Object.keys(store.cards).length;

// —— 數據庫 ——
let db = null, root = '', live = false, dead = false, retryAt = 0, need = false, use = null, slow, offs = [], turn = 0;
let remote = new Set(), early = {};
const dirty = new Map(), busy = new Set(), again = new Set();
const shard = id => 'srs-' + hash(id) % 16;
const month = day => 'log-' + day.slice(0, 7);
const setSync = (s, why = '') => { if (store.sync !== s || store.why !== why) { store.sync = s; store.why = why; emit('sync'); } };
const waitingItems = () => LISTS.some(l => Object.values(store.pend[l]).some(w => w !== 'big'));
const settle = () => { if (live && !dead) setSync(dirty.size || busy.size || waitingItems() ? 'busy' : 'ok'); };

/** 登入、登出後會再叫一次：放下上一個空間，本機記錄不動；未傳完的改動在下次連上時對照補傳 */
export async function connect(u) {
  const me = ++turn; offs.forEach(f => f()); offs = []; for (const t of [slow, flushTimer, failed.t]) clearTimeout(t);
  db = null; root = ''; live = dead = pushing = false; retryAt = 0; remote = new Set(); for (const s of [dirty, busy, again]) s.clear(); for (const k of LISTS) delete ready[k];
  use = u; need = false; setSync('wait');
  slow = setTimeout(() => { if (!live) { setSync('local', '暫時連不上雲端，先存在這部裝置，連上後自動補傳'); need = true; } }, 10000);
  const [d, user] = await Promise.all([use('db'), use('user')]);
  const id = user && await user.id().catch(() => null); if (me !== turn) return;
  if (!d || !id) { clearTimeout(slow); if (store.who && !store.outAt) { store.outAt = Date.now(); saveLocal(); } need = !!window.claude; setSync('local', need ? '' : '記錄只存在這個瀏覽器，不會同步到其他裝置。清除瀏覽資料，或者很久沒有打開這一頁，記錄都可能消失，請間中下載備份'); return; }
  db = d; root = `data/users/${id}`; signIn(id); subscribe();
}
function subscribe() {
  const me = turn; offs.forEach(f => f()); need = false;
  const mine = f => x => { if (me === turn) f(x); }, lost = mine(e => {
    clearTimeout(slow); live = false; const c = e?.code;
    if (['revoked', 'not_granted', 'invalid_argument', 'capability_disabled', 'capability_removed'].includes(c)) { dead = true; setSync('local', c === 'revoked' ? '雲端連接斷開，重新整理可以重連' : '雲端在這裏用不了，記錄存在這部裝置'); }
    else { need = true; setSync('local', '雲端暫時連不上，先存在這部裝置，連上後自動補傳'); }
  });
  offs = [db.collection(root).onSnapshot(mine(onMain), lost), ...LISTS.map(l => db.collection(`${root}/lists/${l}`).onSnapshot(mine(s => onList(l, s)), lost))];
}
const reconnect = () => { if (dead || !use || !need) return; if (db && root) subscribe(); else connect(use); };
setInterval(() => { if (!document.hidden) reconnect(); }, 30000);

function onMain(s) {
  const sure = !s.metadata.fromCache, firm = sure && !s.metadata.hasPendingWrites, first = sure && !live && !dead, at = {};
  let hit = false;
  for (const d of s.docs) at[d.id] = d.data() || {};
  if (first && !s.docs.length) store.guest = ['main', ...LISTS]; // 雲端甚麼都沒有（例如後端刪除後重建）：當作第一次對上，由這部裝置補回去，不可以當作「別處刪了」
  const both = first && store.guest.includes('main') ? welcome(at) : null; if (both) hit = takePrefs(both);
  else if (at.prefs) hit = takePrefs(first && Object.keys(early).length ? { ...at.prefs, ...early, decks: { ...at.prefs.decks, ...early.decks }, u: Date.now() } : at.prefs) || hit;
  for (const [doc, v] of Object.entries(at)) {
    if (doc.startsWith('srs-')) for (const [id, a] of Object.entries(v.c || {})) hit = takeCard(id, a, first) || hit;
    else if (doc.startsWith('log-')) for (const [day, devs] of Object.entries(v.d || {})) for (const [dev, x] of Object.entries(devs)) hit = takeLog(day, dev, x) || hit;
  }
  if (firm) remote = new Set(s.docs.filter(d => !d.metadata?.hasPendingWrites).map(d => d.id));
  if (first) { clearTimeout(slow); live = true; reconcile(at); store.base = blank(); early = {}; settle(); flushSoon(0); hit = true; }
  if (hit) { saveLocal(); emit('data'); }
}
/** 第一次拿到雲端的確切內容後，把本機更新的部分補傳上去 */
function reconcile(at) {
  for (const [id, a] of Object.entries(store.cards)) if (a[7] > (at[shard(id)]?.c?.[id]?.[7] ?? -1)) mark(shard(id), id);
  for (const [day, devs] of Object.entries(store.log)) for (const [dev, x] of Object.entries(devs)) if ((x.v || 0) > (at[month(day)]?.d?.[day]?.[dev]?.v ?? -1)) mark(month(day), day + '|' + dev);
  if (store.prefs.u > (at.prefs?.u || 0)) mark('prefs', 'all');
}
const ready = {}, ours = new Set(); // ours：這一頁寫過的版本。回覆在途中丟失時，雲端那一版可能就是自己的
function onList(list, s) {
  if (s.metadata.fromCache) return;
  const seen = new Set(), box = store[list], pend = store.pend[list], guest = store.guest.includes(list); let hit = guest, more = !ready[list]; if (guest) met(list);
  for (const d of s.docs) {
    const id = d.id, v = d.data(), u = v.u || 0, m = box[id], at = list + '/' + id; seen.add(id);
    // 這裏有未傳的改動，而雲端是改的時候未見過的一版：另一部裝置同時改過，兩邊都要保住，不可以只看誰先到
    const other = !!pend[id] && u !== store.from[at] && u !== m?.u && !ours.has(at + '@' + u);
    if (pend[id] === 'del') { if (!other) continue; delete pend[id]; delete store.from[at]; acked.add(list + id + 'del'); } // 刪的是舊版，別人之後又改過，就留着
    if (m && (guest || other)) { put(list, id, join(list, structuredClone(v), m, guest)); store.from[at] = u; hit = more = true; }
    else if (u > (m?.u || 0)) { box[id] = structuredClone(v); hit = true; }
    else if (m && !ready[list] && !pend[id] && u < m.u) { store.from[at] = u; pend[id] = 'set'; more = true; } // 雲端倒退了（例如由備份還原過），補回較新的一份
  }
  for (const id of Object.keys(box)) if (!seen.has(id) && !pend[id]) { if (guest) { store.from[list + '/' + id] = 0; pend[id] = 'set'; more = true; } else delete box[id]; hit = true; }
  if (hit) { saveLocal(); emit('data'); }
  ready[list] = true; if (more) pushPend();
}

function mark(doc, key) { if (!dirty.has(doc)) dirty.set(doc, new Set()); dirty.get(doc).add(key); }
let flushTimer;
function flushSoon(ms = 1200) { if (!live) return; settle(); clearTimeout(flushTimer); flushTimer = setTimeout(() => [...dirty.keys()].forEach(flush), ms); }
export function flushNow() { saveLocal(true); if (live) { [...dirty.keys()].forEach(flush); pushPend(); } }

/** keys 為空時寫出整份文檔 */
function body(doc, keys) {
  if (doc === 'prefs') return structuredClone(store.prefs);
  if (doc.startsWith('srs-')) { const c = blank(); for (const id of keys || Object.keys(store.cards)) if (shard(id) === doc && store.cards[id]) c[id] = store.cards[id]; return { c }; }
  const d = blank(), all = keys ? [...keys].map(k => k.split('|')) : Object.entries(store.log).filter(([day]) => month(day) === doc).flatMap(([day, devs]) => Object.keys(devs).map(dev => [day, dev]));
  for (const [day, dev] of all) if (store.log[day]?.[dev]) (d[day] ||= {})[dev] = store.log[day][dev];
  return { d };
}
async function flush(doc) {
  if (busy.has(doc)) { again.add(doc); return; }
  const me = turn, keys = dirty.get(doc); if (!keys?.size || !live || Date.now() < retryAt) return;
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
    if (me === turn) remote.add(doc);
  } catch (e) { if (me === turn) { keys.forEach(k => mark(doc, k)); e?.code === 'conflict' ? again.add(doc) : failed(e); } } // conflict：別人剛寫過，內容已經取回合併，再寫一次
  finally { if (me !== turn) return; busy.delete(doc); if (again.delete(doc) && Date.now() >= retryAt) flush(doc); else if (Date.now() >= retryAt) settle(); }
}
function failed(e) {
  const c = e?.code, stop = { quota_exceeded: '雲端空間滿了，記錄先留在這部裝置', invalid_argument: '沒有寫入雲端的權限，記錄只存在這部裝置', revoked: '雲端連接斷開，重新整理可以重連', not_granted: '雲端連接斷開，重新整理可以重連' }[c];
  if (stop) { live = false; dead = true; setSync('local', stop); return; }
  retryAt = Date.now() + 8000; setSync('retry', '雲端沒有應答，稍後會自動再試');
  clearTimeout(failed.t); failed.t = setTimeout(() => { retryAt = 0; flushSoon(0); pushPend(); }, 8000 + Math.random() * 3000);
}

// —— 自建詞卡、寫作記錄：一條一個文檔，排隊一條條傳 ——
const MAX = 240000;
const hold = (list, id) => { if (!store.pend[list][id]) store.from[list + '/' + id] = store[list][id]?.u || 0; };
function put(list, id, v) { hold(list, id); const u = Date.now(); ours.add(`${list}/${id}@${u}`); store[list][id] = { ...v, u }; store.pend[list][id] = new Blob([JSON.stringify(v)]).size > MAX ? 'big' : 'set'; acked.delete(list + id + 'del'); return store.pend[list][id] !== 'big'; }
/** 返回 false 表示太長，只留在本機 */
export function saveItem(list, id, v) { const ok = put(list, id, v); saveLocal(); pushPend(); emit('data'); return ok; }
export function saveItems(list, all) { for (const [id, v] of all) put(list, id, v); saveLocal(); pushPend(); emit('data'); }
/** 寫字的欄。seen 是畫面上那一版的 u：打字期間別的裝置傳來過新的一版，就把那一版留在 old，不會無聲無息蓋掉。傳回新的 u */
export function saveText(id, text, more, seen) { const n = store.notes[id], v = { ...n, ...more, text, at: Date.now() }; saveItem('notes', id, n && n.u !== seen ? join('notes', n, { ...v, u: Date.now() + 1 }) : v); return store.notes[id].u; }
/** 這一課正在讀哪一篇：最近打開過的，未讀過就是第一篇 */
export const textNow = u => textsOf(u).reduce((a, b) => (store.prog['t-' + b]?.u || 0) > (store.prog['t-' + a]?.u || 0) ? b : a, u?.text || '');
export function dropItem(list, id) { hold(list, id); delete store[list][id]; store.pend[list][id] = 'del'; saveLocal(); pushPend(); emit('data'); }
let pushing = false;
async function pushPend() {
  if (pushing || !live) return; pushing = true; const me = turn;
  const one = async (list, id) => {
    const what = store.pend[list][id], u = store[list][id]?.u, ref = db.doc(`${root}/lists/${list}/${id}`);
    try { what === 'del' ? await ref.delete() : await ref.set(structuredClone(store[list][id])); }
    catch (e) { if (me !== turn) return false; if (e?.code === 'conflict') return true; if (e?.code === 'invalid_argument' && what === 'set' && JSON.stringify(store[list][id]).length > 60000) { store.pend[list][id] = 'big'; return true; } failed(e); return false; }
    if (me !== turn) return false;
    if (store.pend[list][id] === what && store[list][id]?.u === u) { delete store.pend[list][id]; delete store.from[list + '/' + id]; if (what === 'del') acked.add(list + id + 'del'); } return true;
  };
  try {
    for (let more = true; more;) for (const list of (more = false, LISTS)) if (ready[list]) for (;;) { // 傳到後面的清單時，前面的可能又有新改動，所以要轉到全部傳完為止
      const ids = live ? Object.keys(store.pend[list]).filter(i => store.pend[list][i] !== 'big').slice(0, db.wide || 1) : []; if (!ids.length) break; more = true; settle(); // wide：後端會把同時交的合成一批
      if ((await Promise.all(ids.map(id => one(list, id)))).includes(false)) return;
    }
    saveLocal();
  } finally { if (me === turn) { pushing = false; if (Date.now() >= retryAt) settle(); } }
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
  const t = { r: 0, ok: 0, n: 0, rr: 0, rk: 0, s: 0, e: 0, q: blank(), t: blank() };
  for (const x of Object.values(store.log[day] || {})) for (const [k, v] of Object.entries(x)) {
    if (!Object.hasOwn(t, k)) continue; // v 是時間；其餘不認得的來自壞的備份，不可以拿來當鍵寫入
    if (typeof t[k] === 'number') t[k] = Math.max(0, t[k] + (+v || 0));
    else if (plain(v)) for (const [c, a] of Object.entries(v)) if (Array.isArray(a)) t[k][c] = a.map((n, i) => (+n || 0) + (t[k][c]?.[i] || 0));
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
  const v = JSON.parse(text); if (v.app !== 'kokugo16') throw new Error('不是本 app 的備份');
  let n = 0; const now = Date.now();
  for (const [id, a] of Object.entries(v.cards || {})) {
    const m = store.cards[id]; if (!Array.isArray(a) || a.length !== 8 || !a[5] && a[0] < 8) continue;
    if (!m || !m[5] && m[0] < 8 || a[7] > m[7]) { store.cards[id] = [...a.slice(0, 7), now]; mark(shard(id), id); n++; }
  }
  for (const [day, devs] of Object.entries(v.log || {})) for (const [dev, x] of Object.entries(devs || {})) if (takeLog(day, dev, x)) mark(month(day), day + '|' + dev);
  for (const list of LISTS) for (const [id, x] of Object.entries(v[list] || {})) if (plain(x)) if (!store[list][id] || (x.u || 0) > (store[list][id].u || 0)) { put(list, id, x); n++; }
  if ((v.prefs?.u || 0) > (store.prefs.u || 0)) { store.prefs = mergePrefs({ ...v.prefs, wipeAt: store.prefs.wipeAt }); mark('prefs', 'all'); }
  saveLocal(true); flushSoon(0); pushPend(); emit('data'); emit('prefs'); return n;
}
/** 清空複習進度（自建詞卡和寫作記錄保留）。記下清空的時刻，別的設備上更早的進度也隨之作廢 */
export function resetProgress() {
  const docs = new Set([...Object.keys(store.cards).map(shard), ...[...remote].filter(d => d.startsWith('srs-'))]);
  store.cards = blank(); store.base = blank(); store.prefs = { ...store.prefs, wipeAt: Date.now(), u: Date.now() }; takePrefs.at = store.prefs.wipeAt;
  mark('prefs', 'all'); docs.forEach(d => mark(d, '*')); saveLocal(true); flushSoon(0); emit('data');
}

addEventListener('pagehide', flushNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNow(); else reconnect(); });
addEventListener('online', () => { retryAt = 0; reconnect(); flushSoon(0); pushPend(); });
