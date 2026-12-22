import { $, $$, html, raw, esc, put } from './dom.js';
import { store, setPrefs, saveItem } from './store.js';
import { gradeOf, kanjiMap } from './dict.js';
import { toHira, hasKanji, SEG, CHUNK, ENDS, plainOf } from './jp.js';
import { openWord } from './sheet.js';
import { say, hush, speaking, onVoice } from './voice.js';
import { book } from './live.js';
import { cloud } from './cloud.js';
// 課文閱讀器：直排／橫排、四種注音方式、點字查字典、逐句朗讀
export { plainOf };
/** 朗讀用文字：作者注了特別讀音的地方改用假名 */
const sayOf = m => m.replace(SEG, (_, b, k, r) => k === ':' ? r : b);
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
let now = null; // 正在顯示的課文 {id, part, data, words:Set, title, g, y}
/** 給精讀、朗讀老師：讀自己的書（貼文、影相）時，畫面上的是哪一篇 */
export const shown = () => $('#txt') && now;

export function toolbar(id, extra = '') {
  const p = store.prefs; return html`<div class="tool"><button data-act="vert" aria-pressed="${!!p.vert}">${p.vert ? '改為橫排' : '改為直排'}</button>
  <label class="sr" for="furi">注音</label><select id="furi" data-change="furi">${FURI.map(([v, n]) => html`<option value="${v}" ${raw(p.furi === v ? 'selected' : '')}>${n}</option>`)}</select>
  <button data-act="size" data-arg="-1" aria-label="縮小文字">字－</button><button data-act="size" data-arg="1" aria-label="放大文字">字＋</button>
  ${cloud.in ? html`<button data-act="narrate.page" id="aloud">聽老師讀</button><button data-act="coach.here">讀給老師聽</button><button data-act="seidoku.here">精讀</button>` : html`<button class="vo" data-act="read-aloud" id="aloud">${speaking() === 'txt' ? '停止朗讀' : '朗讀'}</button><button class="mic" data-act="recite">朗讀給老師聽</button>`}${extra}</div>`;
}
const SIZE = [17, 20, 23, 27, 32];
export const fs = () => `--fs:${SIZE[Math.min(4, Math.max(0, store.prefs.size ?? 1))]}px`;

/** 課文 HTML。d 是 texts/*.json 的內容；words 是本課語句，會加紅線 */
export function body(d, { id, part = 0, title = '', g = 7, y = 'j1', words = [] }) {
  const W = new Map(words.map(w => [w.w, w])); now = { id, part, data: d, W, title, g, y }; let line = 0;
  const out = d.p.map((p, pi) => {
    if (!p) return '<p>&nbsp;</p>'; let s = '';
    if (p[0] === 't') return `<div class="fig"><table><thead><tr>${p[3].map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${p[4].map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    if (p[0] === 'i') return `<div class="fig"><img src="${esc(p[3])}" alt="${esc(p[4])}"></div>`;
    p[2].forEach((t, ti) => {
      if (typeof t === 'string') { for (const c of (t.match(CHUNK) || [t])) { s += `<span class="s" data-l="${line}">${rb(c, g)}</span>`; if (ENDS.test(c)) line++; } }
      else { const v = d.v[t[1]], hot = v && (W.has(v[0]) || W.has(plainOf(t[0]))); s += `<span class="t${hot ? ' w' : ''}" data-l="${line}" data-p="${pi}" data-t="${ti}">${rb(t[0], g)}</span>`; }
    }); line++;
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
  for (const e of box.querySelectorAll('[data-l]')) { const r = e.getBoundingClientRect(); if (v ? r.left < R.right - 4 && r.right > R.left : r.bottom > Math.max(R.top, 130)) return +e.dataset.l; }
  return 0;
}
/** 閱讀頁打開後捲到第 n 句並標出來（網址 #t-課文--節--句）。在 mount 裏叫；等路由捲回頁頂之後才捲 */
export function showLine(n) { setTimeout(() => { const L = [...document.querySelectorAll(`#main [data-l="${+n}"]`)]; L.forEach(e => e.classList.add('on')); L[0]?.scrollIntoView({ block: 'center', inline: 'center' }); }, 60); }
let lineOf = []; // 朗讀的第幾句 → 課文的第幾句（略過空行）
export function aloud() {
  if (speaking() === 'txt') { hush(); return; } const box = $('#txt') || $('.txt'); if (!box) return;
  const by = []; for (const e of box.querySelectorAll('[data-l]')) { const n = +e.dataset.l; const c = e.cloneNode(true); c.querySelectorAll('ruby').forEach(r => { const rt = r.querySelector('rt'); r.textContent = rt?.classList.contains('a') ? rt.textContent : (rt?.remove(), r.textContent); }); (by[n] ||= []).push(e.dataset.say || c.textContent); }
  const all = Array.from(by, x => (x || []).join('').trim()); lineOf = all.map((_, i) => i).filter(i => /[ぁ-ヿ一-龯々]/.test(all[i]));
  // 由畫面上看得見的第一句開始
  const from = firstSeen(box);
  const at = lineOf.findIndex(i => i >= from); say(lineOf.map(i => all[i]), { id: 'txt', from: Math.max(0, at) }).catch(() => {});
}
onVoice(e => {
  const b = $('#aloud[data-act=read-aloud]'); if (b) b.textContent = speaking() === 'txt' ? '停止朗讀' : '朗讀';
  if (e.id === 'txt' || e.id === null) { $$('.on').forEach(x => x.classList.remove('on')); if (e.id === 'txt' && e.line != null) { const l = $$(`[data-l="${lineOf[e.line]}"]`); l.forEach(x => x.classList.add('on')); l[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } }
});
// —— 記住讀到哪裏 ——
let posT;
export function mountText(prefix = 't-') {
  const b = $('#txt'); if (!b || !now) return; const key = prefix + now.id, s = store.prog[key], v = b.classList.contains('v');
  if (s?.part === now.part && s.x > 0.01) { if (v) b.scrollLeft = -(b.scrollWidth - b.clientWidth) * s.x; }
  if (v) b.addEventListener('wheel', e => { if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { const max = b.scrollWidth - b.clientWidth, at = -b.scrollLeft; if (e.deltaY > 0 ? at < max - 2 : at > 2) { b.scrollLeft -= e.deltaY; e.preventDefault(); } } }, { passive: false });
  const me = now; b.addEventListener('scroll', () => { clearTimeout(posT); posT = setTimeout(() => { const x = v ? -b.scrollLeft / Math.max(1, b.scrollWidth - b.clientWidth) : 0; savePos(prefix, me, x); }, 1500); }, { passive: true });
  if (!s || s.part !== now.part) savePos(prefix, now, 0);
}
function savePos(prefix, n, x) { const key = prefix + n.id, s = store.prog[key] || {}, read = { ...s.read }; if (x > 0.93 || s.part !== n.part && s.part < n.part) read[s.part ?? n.part] = 1; if (x > 0.93) read[n.part] = 1; saveItem('prog', key, { ...s, part: n.part, x: +x.toFixed(3), read }); }
export const readerActs = {
  vert: () => setPrefs({ vert: !store.prefs.vert }), size: a => setPrefs({ size: Math.min(4, Math.max(0, (store.prefs.size ?? 1) + +a)) }), 'read-aloud': aloud,
};
export const readerChange = { furi: v => setPrefs({ furi: v }) };
kanjiMap().catch(() => {});
