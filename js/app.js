import './old.js';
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
import { quizActs, quizInput, quizChange, setDraw } from './quiz.js';
import { readerActs, readerChange, tapText } from './reader.js';
import { sheetActs } from './sheet.js';
import { dropItem } from './store.js';
import { initMic, reciteActs } from './recite.js';
// 路由與事件。每個畫面是 {enter, render, mount}；網址只用 #名稱-編號
const ROUTES = [['room', room, 'room'], ['years', years, 'years'], ['year-', year, 'years'], ['u-', unitView, 'years'], ['exam-', exam, 'years'], ['library', library, 'library'], ['t-', text, 'library'], ['paste', paste, 'library'], ['dict', dict, 'dict'], ['words', words, 'dict'], ['sounds', sounds, 'dict'], ['kanji-', kanjiView, 'dict'], ['k-', oneKanji, 'dict'], ['fifty-', fiftyView, 'dict'], ['review', reviewView, 'room'], ['report', report, 'report'], ['project', project, 'years'], ['prefs', prefs, 'prefs']];
let view = null, nav = 'room', turn = 0, last = '';
const main = $('#main');
function parse() { const h = decodeURIComponent(location.hash.slice(1)) || 'room'; for (const [p, v, n] of ROUTES) if (p.endsWith('-') ? h.startsWith(p) : h === p || h.startsWith(p + '-')) return [v, h.slice(p.length).replace(/^-/, ''), n, h]; return [room, '', 'room', 'room']; }
function paint() {
  const a = document.activeElement, id = main.contains(a) && a.id, sel = id && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null, x = $('#txt')?.scrollLeft;
  put(main, view.render()); if (x && $('#txt')) $('#txt').scrollLeft = x; view.mount?.(); const c = $('.steps [aria-current]'); if (c) c.parentElement.scrollLeft = c.offsetLeft - c.parentElement.clientWidth / 2; // 學年列捲到目前的年級
  if (id && $('#' + CSS.escape(id))) { const e = $('#' + CSS.escape(id)); e.focus({ preventScroll: true }); try { sel && e.setSelectionRange(...sel); } catch { /* 選單沒有游標 */ } }
}
for (const [, v] of ROUTES) v.draw = () => { if (view === v) paint(); };
setDraw(() => paint());
async function route() {
  const [v, arg, n, h] = parse(), t = ++turn, same = h.split('--')[0] === last.split('--')[0]; if (!same) hush(); if ($('#sheet').open) $('#sheet').close();
  const slow = setTimeout(() => { if (t === turn) put(main, html`<div class="band"><p class="think">正在翻到那一頁</p></div>`); }, 250);
  try { await v.need?.(); if (t !== turn) return; await v.enter?.(arg); clearTimeout(slow); if (t !== turn) return; view = v; nav = n; paint(); }
  catch (e) { clearTimeout(slow); if (t !== turn) return; console.error(e); put(main, html`<div class="band"><h1>這一頁打不開</h1><p style="margin:12px 0">可能是網絡中斷。</p><button class="pri" data-act="retry">再試一次</button></div>`); }
  $$('[data-nav]').forEach(e => e.dataset.nav === nav ? e.setAttribute('aria-current', 'page') : e.removeAttribute('aria-current'));
  if (!same) { scrollTo(0, 0); main.focus({ preventScroll: true }); } last = h;
}
const ACTS = { ...dictActs, ...unitActs, ...kanjiActs, ...reviewActs, ...toolActs, ...quizActs, ...readerActs, ...sheetActs, ...reciteActs, go, retry: route, 'del-word': a => { dropItem('own', a); words.draw(); } };
const INPUT = { ...libInput, ...dictInput, ...unitInput, ...quizInput, ...toolInput };
const CHANGE = { ...textChange, ...unitChange, ...readerChange, ...quizChange, ...toolChange };
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) { if (b.tagName !== 'INPUT') hideToast(); ACTS[b.dataset.act]?.(b.dataset.arg, b, e); return; } if (e.target.closest('.txt') && !e.target.closest('a,button')) tapText(e); });
document.addEventListener('input', e => { const f = INPUT[e.target.dataset.input]; f?.(e.target.value, e.target.dataset.arg, e.target); });
document.addEventListener('change', e => { const f = CHANGE[e.target.dataset.change]; f?.(e.target.value, e.target.dataset.arg, e.target); });
document.addEventListener('submit', e => { e.preventDefault(); dictSubmit[e.target.dataset.submit]?.(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sheet').open) sheetActs['close-sheet'](); });
addEventListener('hashchange', route);
// 存檔狀態
const SYNC = { busy: '儲存中', retry: '稍後再存', local: '只存在這部裝置', wait: '', ok: '' };
onChange(k => { $('#sync').textContent = SYNC[store.sync] ?? ''; $('#sync').title = store.why; if (k === 'prefs') { zhMode(); if (view) paint(); } if (k === 'data' && view && [room, years, report, words].includes(view) && !main.contains(document.activeElement?.closest?.('input,textarea'))) { clearTimeout(route.t); route.t = setTimeout(() => view.draw(), 300); } });
// 繁簡轉換：只換中文介面，日文（lang="ja"）不動
let map = null; const orig = new WeakMap();
const skip = n => n.parentElement?.closest('[lang=ja],[lang=ko],[lang=en],script,style,textarea');
function conv(root) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (!n.data.trim() || skip(n)) continue; const s = n.data, r = s.replace(/[㐀-鿿]/g, c => map.get(c) || c); if (r !== s) { orig.set(n, s); n.data = r; } } }
function revert() { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (orig.has(n)) n.data = orig.get(n); }
const ob = new MutationObserver(L => { for (const m of L) for (const n of m.addedNodes) if (n.nodeType === 1) conv(n); else if (n.nodeType === 3 && !skip(n) && n.parentElement) { const s = n.data, r = s.replace(/[㐀-鿿]/g, c => map.get(c) || c); if (r !== s) n.data = r; } });
let mode = 'hk';
async function zhMode() { const want = store.prefs.zh; if (want === mode) return; mode = want; if (want === 'cn') { const [a, b] = await load('t2s.json'); map = new Map([...a].map((c, i) => [c, [...b][i]])); conv(document.body); ob.observe(document.body, { childList: true, subtree: true }); document.documentElement.lang = 'zh-Hans'; } else { ob.disconnect(); revert(); document.documentElement.lang = 'zh-Hant-HK'; } }

const start = async d => {
  if (d?.live) Object.assign(live, d.live); loadLocal(); zhMode();
  try { await openBook(); } catch { $('#boot').textContent = '教科書載入不到，檢查網絡後重新整理。'; return; }
  await route();
  const use = n => window.claude?.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null);
  connect(use); initVoice(use).catch(() => {}); initAI(use).catch(() => {}); initMic(use).catch(() => {});
};
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ live })); hot?.ready ? hot.ready(start) : start(hot?.data);
