import './old.js';
import { updateActs, startUpdates, restoreUpdate } from './updates.js';
import { $, $$, html, put, toast, hideToast } from './dom.js';
import { loadLocal, connect, onChange, store, flushNow } from './store.js';
import { openBook, load, live, go, book } from './live.js';
import { initVoice, hush, speaking } from './voice.js';
import { initAI } from './ai.js';
import { room, years, year, library, libInput, text, textChange, dict, dictInput, dictSubmit, dictActs, words, exam, report } from './pages.js';
import { unitView, unitActs, unitInput, unitChange } from './unit.js';
import { kanjiView, oneKanji, fiftyView, kanjiActs } from './kanji.js';
import { reviewView, reviewActs } from './review.js';
import { sounds, paste, project, prefs, toolActs, toolInput, toolChange } from './tools.js';
import { quizActs, quizInput, quizChange, setDraw, stopQuiz } from './quiz.js';
import { readerActs, readerChange, tapText, shown, clearShown, detachTrack } from './reader.js';
import { kanjiMap } from './dict.js';
import { unmountReader, mountReader } from './folio.js';
import { sheetActs } from './sheet.js';
import { dropItem } from './store.js';
import { initMic, reciteActs } from './recite.js';
import { askActs, askInput } from './ask-box.js';
import { cloud, cloudUse, onCloud } from './cloud.js';
// 路由與事件。每個畫面是 {enter, render, mount, leave}；網址只用 #名稱-編號
// AI 功能各自一個檔案，去到那一頁才下載：export default {enter, render, mount, leave, acts, input, change, submit}。
// 事件名寫成「名稱.動作」，例如 data-act="photo.shoot" 對應 photo.js 的 acts.shoot(arg, 元素, 事件)；重畫叫自己的 draw()。
const MODS = { ai: 'ai-room', aitest: 'ai-test', live: 'live-class', coach: 'coach', narrate: 'narrate', photo: 'photo', seidoku: 'seidoku', marking: 'marking', drill: 'drill', seminar: 'seminar', radio: 'radio', enikki: 'enikki', karte: 'karte', taidan: 'taidan' };
let styled = null; /** AI 功能和登入頁的樣式：登入後、或者打開這些頁時才下載 */
const dress = () => styled ||= new Promise(ok => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/ai.css'; l.onload = ok; l.onerror = () => { styled = null; l.remove(); ok(); }; document.head.append(l); });
const mods = {}, bring = k => mods[k] ? Promise.resolve(mods[k]) : Promise.all([import(`./${MODS[k]}.js`), dress()]).then(([m]) => { const v = m.default; v.draw = () => { if (view === aiViews[k]) paint(); }; return mods[k] = v; });
const aiViews = Object.fromEntries(Object.keys(MODS).map(k => [k, {
  async enter(arg) { if (cloud.in) await (await bring(k)).enter?.(arg); },
  render: () => cloud.in ? mods[k].render() : html`<div class="band"><div class="in"><h1>AI 老師</h1><p style="margin:12px 0">這一頁只有網站擁有者登入後才可以用。</p>${cloud.allowed ? html`<a class="btn pri" href="#login">擁有者登入</a>` : ''}</div></div>`,
  mount: () => cloud.in && mods[k].mount?.(), leave: () => mods[k]?.leave?.(),
}]));
/** 登入、首次設定、登入與安全：三頁同在 login.js，用到才下載 */
let sign = null; const signIn = () => sign ? Promise.resolve(sign) : Promise.all([import('./login.js'), dress()]).then(([m]) => { for (const [k, v] of Object.entries(ownerViews)) m.views[k].draw = () => v.draw(); Object.assign(ACTS, m.acts); Object.assign(INPUT, m.input); Object.assign(SUBMIT, m.submit); return sign = m; });
const ownerViews = Object.fromEntries(['login', 'setup', 'security'].map(k => [k, { async enter(a) { await (await signIn()).views[k].enter?.(a); }, render: () => sign.views[k].render(), mount: () => sign.views[k].mount?.(), leave: () => sign?.views[k].leave?.() }]));
if (/^#setup-/.test(location.hash)) signIn().catch(() => {}); // 設定碼要盡快由網址列拿走
const ROUTES = [...Object.entries(aiViews).map(([k, v]) => [k, v, k === 'karte' ? 'report' : 'ai']), ...Object.entries(ownerViews).map(([k, v]) => [k, v, 'prefs']), ['room', room, 'room'], ['years', years, 'years'], ['year-', year, 'years'], ['u-', unitView, 'years'], ['exam-', exam, 'years'], ['library', library, 'library'], ['t-', text, 'library'], ['paste', paste, 'library'], ['dict', dict, 'dict'], ['words', words, 'dict'], ['sounds', sounds, 'dict'], ['kanji-', kanjiView, 'dict'], ['k-', oneKanji, 'dict'], ['fifty-', fiftyView, 'dict'], ['review', reviewView, 'room'], ['report', report, 'report'], ['project', project, 'years'], ['prefs', prefs, 'prefs']];
let view = null, nav = 'room', turn = 0, last = '';
const main = $('#main');
function parse() { let h = location.hash.slice(1); try { h = decodeURIComponent(h); } catch { /* 壞的百分號：照原文找，找不到就回教室 */ } h ||= 'room'; for (const [p, v, n] of ROUTES) if (p.endsWith('-') ? h.startsWith(p) : h === p || h.startsWith(p + '-')) return [v, h.slice(p.length).replace(/^-/, ''), n, h]; return [room, '', 'room', 'room']; }
function paint() {
  const a = document.activeElement, id = main.contains(a) && a.id, sel = id && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  detachTrack(); unmountReader(); clearShown(); put(main, view.render()); if (cloud.in && $('#main [data-act^="narrate."]')) bring('narrate').catch(() => {}); // 先下載：按下「聽老師讀」時才下載的話，iPhone 會當作不是手勢而擋住聲音
  view.mount?.(); mountReader(shown()); const c = $('.steps [aria-current]'); if (c) c.parentElement.scrollLeft = c.offsetLeft - c.parentElement.clientWidth / 2; // 學年列捲到目前的年級
  if (id && $('#' + CSS.escape(id))) { const e = $('#' + CSS.escape(id)); e.focus({ preventScroll: true }); try { sel && e.setSelectionRange(...sel); } catch { /* 選單沒有游標 */ } }
}
for (const [, v] of ROUTES) v.draw = () => { if (view === v) paint(); };
setDraw(() => paint());
async function route() {
  const [v, arg, n, h] = parse(), t = ++turn, same = h.split('--')[0] === last.split('--')[0]; if (!same) { unmountReader(true); clearShown(); stopQuiz(); hush(); view?.leave?.(); } if ($('#sheet').open) $('#sheet').close();
  const slow = setTimeout(() => { if (t === turn) { detachTrack(); unmountReader(); clearShown(); put(main, html`<div class="band"><p class="think">正在翻到那一頁</p></div>`); } }, 250);
  try { await v.need?.(); if (t !== turn) return; await v.enter?.(arg); clearTimeout(slow); if (t !== turn) return; view = v; nav = n; paint(); }
  catch (e) { clearTimeout(slow); if (t !== turn) return; console.error(e); put(main, html`<div class="band"><h1>這一頁打不開</h1><p style="margin:12px 0">可能是網絡中斷。</p><button class="pri" data-act="retry">再試一次</button></div>`); }
  $$('[data-nav]').forEach(e => e.dataset.nav === nav ? e.setAttribute('aria-current', 'page') : e.removeAttribute('aria-current'));
  if (!same) { scrollTo(0, 0); main.focus({ preventScroll: true }); } last = parse()[3]; // 設定碼讀到之後會由網址拿走，所以重新讀一次
}
const ACTS = { ...updateActs, ...dictActs, ...unitActs, ...kanjiActs, ...reviewActs, ...toolActs, ...quizActs, ...readerActs, ...sheetActs, ...reciteActs, ...askActs, go, retry: route, 'del-word': a => { dropItem('own', a); words.draw(); } };
const INPUT = { ...libInput, ...dictInput, ...unitInput, ...quizInput, ...toolInput, ...askInput }, SUBMIT = { ...dictSubmit };
const CHANGE = { ...textChange, ...unitChange, ...readerChange, ...quizChange, ...toolChange };
/** 已載入的模組要同步呼叫：開咪、播聲、passkey 都要在使用者手勢內觸發 */
function fire(table, kind, name, ...a) {
  if (!name) return; if (table[name]) return table[name](...a); if (/^sec-/.test(name) && !sign) return void signIn().then(() => table[name]?.(...a)).catch(() => toast('載入不到，檢查網絡後再試')); // 設定頁的「登出」
  const [k, act] = name.split('.'); if (!act || !MODS[k]) return;
  mods[k] ? mods[k][kind]?.[act]?.(...a) : bring(k).then(m => m[kind]?.[act]?.(...a)).catch(() => toast('這項功能載入不到，檢查網絡後再試'));
}
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) { if (b.tagName === 'A' && (b.dataset.act === 'seidoku.src' || b.dataset.act === 'marking.to')) e.preventDefault(); if (b.tagName !== 'INPUT') hideToast(); fire(ACTS, 'acts', b.dataset.act, b.dataset.arg, b, e); return; } if (e.target.closest('.txt') && !e.target.closest('a,button')) tapText(e); });
document.addEventListener('input', e => fire(INPUT, 'input', e.target.dataset.input, e.target.value, e.target.dataset.arg, e.target));
document.addEventListener('change', e => fire(CHANGE, 'change', e.target.dataset.change, e.target.value, e.target.dataset.arg, e.target));
document.addEventListener('submit', e => { e.preventDefault(); fire(SUBMIT, 'submit', e.target.dataset.submit, e.target); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sheet').open) { e.stopImmediatePropagation(); sheetActs['close-sheet'](); } });
addEventListener('hashchange', route);
// 存檔狀態。其他裝置的設定和記錄隨時會到：登入頁不重畫，免得打到一半的密碼不見了；延遲重畫只限當時那一頁
const SYNC = { busy: '儲存中', retry: '稍後再存', local: '只存在這部裝置', wait: '', ok: '' };
onChange(k => { $('#sync').textContent = SYNC[store.sync] ?? ''; $('#sync').title = store.why; if (k === 'prefs') { zhMode(); if (view && !Object.values(ownerViews).includes(view)) paint(); } if (k === 'data' && view && [room, years, report, words].includes(view) && !main.contains(document.activeElement?.closest?.('input,textarea'))) { const v = view; clearTimeout(route.t); route.t = setTimeout(() => v.draw(), 300); } });
// 繁簡轉換：只換中文介面，日文（lang="ja"）不動
let map = null; const orig = new WeakMap();
const skip = n => n.parentElement?.closest('[lang=ja],[lang=ko],[lang=en],script,style,textarea');
function conv(root) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (!n.data.trim() || skip(n)) continue; const s = n.data, r = s.replace(/[㐀-鿿]/g, c => map.get(c) || c); if (r !== s) { orig.set(n, s); n.data = r; } } }
function revert() { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (orig.has(n)) n.data = orig.get(n); }
const ob = new MutationObserver(L => { for (const m of L) for (const n of m.addedNodes) if (n.nodeType === 1) conv(n); else if (n.nodeType === 3 && !skip(n) && n.parentElement) { const s = n.data, r = s.replace(/[㐀-鿿]/g, c => map.get(c) || c); if (r !== s) { orig.set(n, s); n.data = r; } } });
let mode = 'hk', zhTurn = 0;
async function zhMode() {
  const want = store.prefs.zh; if (want === mode) return;
  const me = ++zhTurn;
  if (want === 'cn') {
    try {
      if (!map) { const [a, b] = await load('t2s.json'); map = new Map([...a].map((c, i) => [c, [...b][i]])); }
      if (me !== zhTurn || store.prefs.zh !== 'cn') return;
      mode = 'cn'; conv(document.body); ob.observe(document.body, { childList: true, subtree: true }); document.documentElement.lang = 'zh-Hans';
    } catch { if (me === zhTurn) mode = 'hk'; }
  } else {
    mode = 'hk'; ob.disconnect(); revert(); document.documentElement.lang = 'zh-Hant-HK';
  }
}

const use = n => window.claude?.use ? window.claude.use(n).catch(() => null) : cloudUse(n).catch(() => null);
const plug = () => { connect(use); initVoice(use).catch(() => {}); initAI(use).catch(() => {}); initMic(use).catch(() => {}); };
const start = async d => {
  if (d?.live) Object.assign(live, d.live); loadLocal(); restoreUpdate(); zhMode();
  try { await openBook(); } catch { $('#boot').textContent = '教科書載入不到，檢查網絡後重新整理。'; return; }
  if (cloud.in) dress(); await route(); startUpdates();
  kanjiMap().then(() => { if (store.prefs.furi === 'grade' && $('#txt') && view && !Object.values(ownerViews).includes(view)) paint(); }).catch(() => {});
  plug(); onCloud(() => { // 登入或登出：不用重新整理，換一批能力，本機記錄照留
    plug(); if (cloud.expired) toast('登入已過期，要用 AI 老師請重新登入');
    if (!cloud.in && Object.values(aiViews).includes(view)) view.leave(); // 登出時一定要關掉咪和鏡頭
    if (cloud.in) dress(); if ([prefs, ...Object.values(ownerViews), ...Object.values(aiViews)].includes(view)) route(); else if (view) paint(); // 其他頁的入口跟着出現或收起
  });
};
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ live })); hot?.ready ? hot.ready(start) : start(hot?.data);
