import { $, $$, html, raw, esc, put, toast } from './dom.js';
import { store, setPrefs } from './store.js';
import { gradeOf } from './dict.js';
import { toHira, hasKanji, SEG, CHUNK, ENDS, plainOf } from './jp.js';
import { openWord, openNote } from './sheet.js';
import { say, hush, speaking, onVoice, voiceInfo, voices } from './voice.js';
import { fontSize, folioActs } from './folio.js';
import { linesOf, ownOf, yomiReady } from './yomi.js';
import { cloud } from './cloud.js';
// 課文閱讀器：直排／橫排、四種注音方式、點字查字典、逐句朗讀
export { plainOf };
const readOf = m => m.replace(SEG, '$3');
/** 注音顯示：ruby.k 表示這個年級已學過，「學年」模式下隱藏；.b 是自動注音，「原文」模式下隱藏 */
export function rb(m, g = 0) {
  let o = '', i = 0; for (const x of m.matchAll(SEG)) {
    o += esc(m.slice(i, x.index)); i = x.index + x[0].length; const auto = x[2] === ';', hard = [...x[1]].some(c => hasKanji(c) && gradeOf(c) > Math.max(g, 0));
    o += `<ruby class="${hard ? '' : 'k'}${auto ? ' b' : ''}">${esc(x[1])}<rt class="${auto ? '' : 'a'}">${esc(x[3])}</rt></ruby>`;
  } return o + esc(m.slice(i));
}
export const furiClass = (f = store.prefs.furi) => ({ all: '', grade: 'fg', author: 'fo', none: 'nof' })[f] ?? 'fg';
export const FURI = [['all', '全部注音'], ['grade', '只注未學的字'], ['author', '原文注音'], ['none', '不注音']];
export const kyo = g => g <= 6 ? 'kyo' : '';
let now = null; // 正在顯示的課文 {id, part, data, words:Set, title, g, y, asks}
/** 給精讀、朗讀老師：讀自己的書（貼文、影相）時，畫面上的是哪一篇 */
export const shown = () => $('#txt') && now;

export function toolbar(id, extra = '') {
  const p = store.prefs; return html`<div class="tool"><button data-act="vert" aria-pressed="${!!p.vert}">${p.vert ? '改為橫排' : '改為直排'}</button>
  <label class="sr" for="furi">注音</label><select id="furi" data-change="furi">${FURI.map(([v, n]) => html`<option value="${v}" ${raw(p.furi === v ? 'selected' : '')}>${n}</option>`)}</select>
  <button data-act="size" data-arg="-1" aria-label="縮小文字">字－</button><button data-act="size" data-arg="1" aria-label="放大文字">字＋</button>
  ${cloud.in ? html`<button data-act="narrate.page" id="aloud">聽老師讀</button>${p.drill ? html`<button data-act="coach.here">讀給老師聽</button>` : ''}<button data-act="seidoku.here">精讀</button>` : html`<button data-act="read-aloud" id="aloud">${speaking() === 'txt' ? '停止朗讀' : '朗讀'}</button>${p.drill ? html`<button class="mic" data-act="recite">朗讀給老師聽</button>` : ''}`}${extra}</div>`;
}
export const fs = fontSize;
const bareTok = t => plainOf(typeof t === 'string' ? t : t[0]).replace(/[\s　]/g, '');
/** 老師的發問在這一節的哪一句之後：Map(句 → [發問])。句的數法和下面 body 的 data-l 一樣；at 是句裏獨一無二的幾個字（raw/ask.json） */
export function asksIn(d, qs) {
  const at = qs.filter(q => q.at), M = new Map(); if (!at.length) return M; const by = []; let n = 0;
  for (const p of d.p) { if (!p || p[0] === 't' || p[0] === 'i') continue; for (const t of p[2]) if (typeof t === 'string') for (const c of t.match(CHUNK) || [t]) { by[n] = (by[n] || '') + bareTok(c); if (ENDS.test(c)) n++; } else by[n] = (by[n] || '') + bareTok(t); n++; }
  for (const q of at) { const i = by.findIndex(s => s?.includes(q.at)); if (i >= 0) M.set(i, [...(M.get(i) || []), q]); } return M;
}
/** 課文 HTML。d 是 texts/*.json 的內容；words 是本課語句，會加紅線；asks 是這一課老師的發問，在問的那一句後面放一個記號 */
export function body(d, { id, part = 0, title = '', g = 7, y = 'j1', words = [], asks = [] }) {
  const W = new Map(words.map(w => [w.w, w])), A = asksIn(d, store.prefs.asks ? asks : []); now = { id, part, data: d, W, title, g, y, asks }; let line = 0;
  const mark = n => A.has(n) ? `<button class="hatsu" data-act="ask-here" data-arg="${A.get(n).map(q => asks.indexOf(q)).join()}" aria-label="老師在這裏的提問"></button>` : '';
  const out = d.p.map((p, pi) => {
    if (!p) return '<p>&nbsp;</p>'; let s = '';
    if (p[0] === 't') return `<div class="fig"><table><thead><tr>${p[3].map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${p[4].map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    if (p[0] === 'i') return `<div class="fig"><img src="${esc(p[3])}" alt="${esc(p[4])}"></div>`;
    p[2].forEach((t, ti) => {
      if (typeof t === 'string') { for (const c of (t.match(CHUNK) || [t])) { s += `<span class="s" data-l="${line}">${rb(c, g)}</span>`; if (ENDS.test(c)) s += mark(line++); } }
      else { const v = d.v[t[1]], hot = v && (W.has(v[0]) || W.has(plainOf(t[0]))); s += `<span class="t${hot ? ' w' : ''}" data-l="${line}" data-p="${pi}" data-t="${ti}">${rb(t[0], g)}</span>`; }
    }); s += mark(line++);
    return `<p class="${p[0] === 'h' ? 'h' : ''}" ${p[1] ? `style="padding-inline-start:${Math.min(p[1], 6)}em"` : ''}>${s}</p>`;
  }).join('');
  return html`<div id="txt" class="txt ${store.prefs.vert ? 'v' : 'h'} ${kyo(g)} ${furiClass()} ${store.prefs.words ? 'gw' : ''}" style="${fs()}" lang="ja" tabindex="0" aria-label="課文">${raw(out)}</div>`;
}
/** 點字：先用分好的詞；其他地方由點中的字開始查 */
export function tapText(e, ctxEl) {
  const el = e.target.closest('.t'), box = e.target.closest('.txt'); if (!box) return false; if (String(getSelection())) return true;
  $$('.t.sel').forEach(x => x.classList.remove('sel'));
  const bare = n => { const c = n.cloneNode(true); c.querySelectorAll('rt').forEach(r => r.remove()); return c.textContent; };
  const p = e.target.closest('p') || box, whole = bare(p);
  if (el && now && box.id === 'txt') {
    const t = now.data.p[el.dataset.p][2][el.dataset.t], v = now.data.v[t[1]]; el.classList.add('sel'); let at = 0; for (const s of p.querySelectorAll('.s,.t')) { if (s === el) break; at += bare(s).length; }
    const ctx = sentence(whole, at), k = now.W.get(v[0]) || now.W.get(plainOf(t[0])), surf = plainOf(t[0]), rd = toHira(readOf(t[0])), own = /:/.test(t[0]);
    // 作者自注的讀音與字典不同時（例：円柱 まるばしら），以課文為準
    const same = v[1] && (rd.startsWith(toHira(v[1]).slice(0, Math.max(1, toHira(v[1]).length - 2))) || !own); openWord({ w: v[0], r: same || surf !== v[0] ? v[1] : rd, surf, pos: v[2], en: k?.en || v[3], zh: k?.zh || v[4], ko: k?.ko || v[5], n: k?.n || (!same && own ? `作者在課文中讀作「${rd}」` : ''), p: same ? v[6] : -1, ctx, tail: whole.slice(at, at + 14), title: now.title, y: now.y });
    return true;
  }
  const r = document.caretPositionFromPoint?.(e.clientX, e.clientY) || document.caretRangeFromPoint?.(e.clientX, e.clientY); if (!r) return true;
  const node = r.offsetNode || r.startContainer; let off = r.offset ?? r.startOffset; if (node.nodeType !== 3 || node.parentElement.closest('rt')) return true;
  let at = 0; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (n.parentElement.closest('rt')) continue; if (n === node) break; at += n.data.length; }
  at += Math.max(0, Math.min(off, node.data.length - 1)); const tail = whole.slice(at, at + 14); if (!/^[ぁ-ヿ一-龯々㐀-䶵]/.test(tail)) return true;
  openWord({ w: '', r: '', tail, ctx: sentence(whole, at), title: ctxEl?.title || now?.title || '', y: ctxEl?.y }); return true;
}
const sentence = (s, at) => { let a = at, b = at; while (a > 0 && !/[。！？]/.test(s[a - 1])) a--; while (b < s.length && !/[。！？]/.test(s[b])) b++; return s.slice(a, b + 1).trim(); };

/** 畫面上看得見的第一句 */
export function firstSeen(box) {
  const R = box.getBoundingClientRect(), v = box.classList.contains('v');
  for (const e of box.querySelectorAll('[data-l]')) { const r = e.getBoundingClientRect(); if (v ? r.left < R.right - 4 && r.right > R.left : r.bottom > R.top + 4) return +e.dataset.l; }
  return 0;
}
/** 閱讀頁打開後捲到第 n 句並標出來（網址 #t-課文--節--句）。在 mount 裏叫；等路由捲回頁頂之後才捲 */
export function showLine(n) { setTimeout(() => { const L = [...document.querySelectorAll(`#main [data-l="${+n}"]`)]; L.forEach(e => e.classList.add('on')); L[0]?.scrollIntoView({ block: 'center', inline: 'center' }); }, 60); }
// 裝置朗讀。保存句號而非字元位置，暫停後從該句句首再讀。
let track = null;
const speechBar = () => $('.listen-controls');
function controls() {
  const bar = speechBar(), t = track;
  if (!t && !cloud.in) {
    const b = $('#aloud'), play = $('.folio-voice');
    if (b) b.textContent = '朗讀';
    if (play) play.textContent = '朗讀';
  }
  if (!bar) return;
  bar.hidden = !t;
  if (!t) return;
  const names = voiceInfo().system, running = speaking() === 'txt';
  put(bar,html`<button data-act="sound-play">${running ? '暫停' : '繼續'}</button>
    <button data-act="sound-step" data-arg="-1">上句</button>
    <button data-act="sound-step" data-arg="0">重聽</button>
    <button data-act="sound-step" data-arg="1">下句</button>
    <button data-act="sound-echo" aria-pressed="${t.echo}">逐句跟讀</button>
    <select aria-label="朗讀速度" data-change="soundRate">${[.7,.8,.9,1,1.1,1.2,1.3].map(x => html`<option value="${x}" ${raw(t.rate === x ? 'selected' : '')}>${x} 倍</option>`)}</select>
    ${names.length > 1 ? html`<select aria-label="日語聲線" data-change="speaker"><option value="">自選日語聲線</option>${names.map(n => html`<option ${raw(t.speaker === n ? 'selected' : '')}>${n}</option>`)}</select>` : ''}
    <button data-act="sound-close">停止</button>`);
}
function closeTrack() {
  track = null; if (speaking() === 'txt') hush(); controls();
}
function readAt(step = 0) {
  const t = track; if (!t) return;
  const run = t.run = Symbol();
  t.at = Math.max(0,Math.min(t.lines.length - 1,t.at + +step));
  const pending = say(t.lines.map(l => l.say), { id:'txt', from:t.at, rate:t.rate, speaker:t.speaker, echo:() => t.echo });
  controls();
  pending.then(() => { if (track === t && t.run === run) closeTrack(); }, e => {
    if (track !== t || t.run !== run || ['stopped','canceled','interrupted'].includes(e.code)) return;
    toast('未能朗讀。請在裝置的語音設定下載日文聲音，然後重新打開課文。'); closeTrack();
  });
}
export function aloud() {
  if (track && track.box.isConnected) {
    if (speaking() === 'txt') { track.run = null; hush(); controls(); }
    else readAt();
    return;
  }
  const box = $('.focused .txt') || $('#txt') || $('.txt'); if (!box) return;
  if (!voices().length) { toast('裝置未提供日語聲音。請先在系統語音設定下載日文語音。'); return; }
  const lines = box.id === 'txt' && now ? linesOf(now.data,{hint:ownOf([now.data])})
    : $$('[data-l]',box).map(el => ({ n:+el.dataset.l, say:el.dataset.say || el.textContent })).filter(l => /[ぁ-ヿ一-龯々]/.test(l.say));
  if (!lines.length) return;
  const from = firstSeen(box);
  track = { box, lines, at:Math.max(0,lines.findIndex(l => l.n >= from)), rate:store.prefs.rate, echo:false };
  readAt();
}
onVoice(e => {
  const b = $('#aloud[data-act=read-aloud]'), running = speaking() === 'txt';
  if (b) b.textContent = running ? '暫停朗讀' : track ? '繼續朗讀' : '朗讀';
  if (cloud.in || e.id !== 'txt' && e.id !== null) return;
  const btn = $('.folio-voice');
  if (btn) btn.textContent = e.echo ? '到你讀' : running ? '暫停' : track ? '繼續' : '朗讀';
  $$('.txt .on').forEach(x => x.classList.remove('on'));
  if (!track) return;
  if (e.id === null) { controls(); return; }
  track.at = e.line;
  const parts = $$('[data-l="' + track.lines[e.line].n + '"]',track.box);
  parts.forEach(x => x.classList.add('on'));
  parts[0]?.scrollIntoView({ block:'nearest', inline:'nearest', behavior:'smooth' });
});
export function detachTrack() { if (track) closeTrack(); }
/** 一條發問：老師問甚麼、學生怎樣答、老師想帶出甚麼。open：答案先打開 */
export const askHtml = (q, g, open) => { const a = html`<p lang="ja" class="${kyo(g)}">${q.a}</p>`; return html`<p class="qq ${kyo(g)}" lang="ja">${q.q}</p><p class="dim">${q.z}</p>${open ? html`<div class="ans"><p class="note">學生的答法</p>${a}<p class="note">老師想帶出甚麼</p><p>${q.e}</p></div>` : html`<details><summary>看學生的答法</summary>${a}<p class="note">老師想帶出甚麼</p><p>${q.e}</p></details>`}`; };
export const readerActs = {
  ...folioActs, 'ask-here': a => { const L = a.split(',').map(i => now?.asks[+i]).filter(Boolean); if (L.length) openNote('老師在這裏會問', html`${L.map(q => html`<div class="hatsu-q">${askHtml(q, now.g)}</div>`)}`); },
  asks: () => setPrefs({ asks: !store.prefs.asks }), vert: () => setPrefs({ vert: !store.prefs.vert }), 'read-aloud': aloud,
  'sound-play':aloud, 'sound-close':closeTrack, 'sound-step':readAt,
  'sound-echo':() => { track.echo = !track.echo; controls(); toast(track.echo ? '每句讀完會留時間讓你跟讀' : '連續朗讀'); },
};
export const readerChange = {
  furi:v => setPrefs({ furi:v }), paper:(v,k) => setPrefs({ [k]:v }),
  soundRate:v => { track.rate = +v; if (speaking() === 'txt') readAt(); },
  speaker:v => { track.speaker = v; if (speaking() === 'txt') readAt(); },
};
yomiReady().catch(() => {});
