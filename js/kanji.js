import { cloud } from './cloud.js';
import { $, html, put, raw, seeded, dayOf, toast } from './dom.js';
import { load, go, book } from './live.js';
import { store, stage, setCard, state, saveItem } from './store.js';
import { kanjiMap } from './dict.js';
import { kanjiRow, four } from './sheet.js';
import { ruby } from './jp.js';
import { openQuiz, paper, setDraw } from './quiz.js';
import { say } from './voice.js';
// 漢字：各學年配當表、筆順、書寫練習、五十問測驗
export const NAME = { 1: '小一', 2: '小二', 3: '小三', 4: '小四', 5: '小五', 6: '小六', 7: '中學以後' };
export const kid = k => 'k:' + k;
const hex = k => k.codePointAt(0).toString(16);
let all = null; export const table = async () => all ||= [...(await kanjiMap()).values()].filter(k => k.g <= 7);
let g = 1, cur = null, list = [];
export const kanjiView = {
  async enter(a) { g = Math.min(7, Math.max(1, +a || 1)); list = (await table()).filter(k => k.g === g); },
  render() {
    const f = list.filter(k => ['firm', 'done'].includes(stage(kid(k.k)))).length, l = list.filter(k => stage(kid(k.k)) === 'learn').length;
    return html`<div class="band"><div class="in"><h1>學年別漢字表</h1><div class="steps" style="margin-top:14px">${[1, 2, 3, 4, 5, 6, 7].map(n => html`<a href="#kanji-${n}" ${raw(n === g ? 'aria-current="page"' : '')}><b>${NAME[n]}</b>${[80, 160, 200, 202, 193, 191, 1110][n - 1]} 字</a>`)}</div>
    <p class="dim">${g < 7 ? `日本政府規定${NAME[g]}要學會的 ${list.length} 字。全國同一張表，教科書只有過了這一年才會不注音。` : '其餘 1110 個常用漢字，由中學開始學，高校畢業前要能讀寫主要的字。'}你記牢了 ${f} 字，正在學 ${l} 字。</p>
    <div class="row"><button class="pri" data-act="go" data-arg="fifty-${g}">漢字五十問測驗</button><button data-act="go" data-arg="review-kanji">溫習漢字</button><button data-act="know-all">這一級我全部識，不用溫習</button></div>
    <div class="kgrid" style="margin-top:18px" lang="ja">${list.map(k => { const s = stage(kid(k.k)); return html`<a href="#k-${hex(k.k)}" class="${s === 'learn' ? 'l' : ['firm', 'done'].includes(s) ? 'f' : ''}">${k.k}</a>`; })}</div>
    <p class="note" style="margin-top:14px">黃底是正在學，綠底是已經記牢。${cloud.in ? html`在紙上練字的話，可以<a href="#photo-kanji">影練字紙給老師逐個看</a>。` : ''}</p></div></div>`;
  },
};
/** 五十問：二十五題讀、二十五題寫，每題兩分，和日本小學學期末一樣 */
export async function fifty(grade, seed = dayOf()) {
  const L = seeded((await table()).filter(k => k.g === grade && k.ex.length), 'f' + seed + grade, k => k.k), qs = [];
  const okw = (k, x) => x[0].length > 1 && [...x[0]].every(c => !/[一-龯]/.test(c) || (all.find(a => a.k === c)?.g ?? 9) <= grade);
  for (const k of L) { const x = k.ex.find(x => okw(k, x)) || k.ex[0]; if (!x || qs.some(q => q.w === x[0])) continue; const yomi = qs.length < 25; const alt = all && []; qs.push(yomi ? { w: x[0], k: 'kana', q: `「${x[0]}」の読みを書きましょう。`, a: x[1], ex: `${x[0]}：${x[2]}`, p: 2, v: '知' } : { w: x[0], k: 'kanji', q: `「${x[1]}」（${x[2]}）を漢字で書きましょう。`, a: x[0], ex: `${x[0]}（${x[1]}）`, p: 2, v: '知' }); if (qs.length === 50) break; }
  return qs;
}
let fg = 1; const FIFTY = {
  async enter(a) { fg = Math.min(7, Math.max(1, +a || 1)); list = (await table()).filter(k => k.g === fg); const qs = await fifty(fg); const id = `fifty-${fg}-${dayOf()}`; openQuiz({ id, title: `漢字五十問テスト　${NAME[fg]}`, sub: '讀 25 題、寫 25 題，每題 2 分', y: fg < 7 ? 'e' + fg : 'j1', g: fg, total: qs.length * 2, min: 20, parts: [{ title: '一　線の漢字の読みを、ひらがなで書きましょう。', qs: qs.slice(0, 25) }, { title: '二　ひらがなを、漢字で書きましょう。', qs: qs.slice(25) }] }, r => { const key = 'fifty-' + fg, o = store.exam[key], b = !o || r.score >= o.best; saveItem('exam', key, { best: Math.max(r.score, o?.best || 0), last: r.score, total: r.total, v: b ? r.v : o.v, at: r.at, n: (o?.n || 0) + 1 }); }); },
  render: () => html`<div class="band"><div class="in" style="max-width:820px"><p><a href="#kanji-${fg}">← 漢字表</a></p>${(store.exam['fifty-' + fg]?.best || 0) >= 90 ? html`<div class="ans" style="margin-bottom:14px">你在${NAME[fg]}漢字拿過 90 分以上，可以跳過這一級的溫習。　<button data-act="know-all">${NAME[fg]}全部標為已識</button></div>` : ''}${paper()}</div></div>`,
};
export const fiftyView = FIFTY;

// —— 單字頁 ——
const paths = new Map();
export async function strokes(k) {
  if (paths.has(k)) return paths.get(k); const m = await kanjiMap(), G = m.get(k)?.g; let f;
  if (/[ぁ-ヶ]/.test(k)) f = ['kana']; else if (G <= 6) f = [String(G)]; else if (G === 7) f = ['7a', '7b', '7c', '7d']; else return null;
  for (const x of f) { for (const [c, p] of await load(`strokes-${x}.json`)) paths.set(c, p); if (paths.has(k)) break; } return paths.get(k) || null;
}
let st = [], done = 0, miss = 0, play = 0, wordsIn = [];
export const oneKanji = {
  async enter(h) { const cp = parseInt(h, 16); const k = Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '字'; cur = (await kanjiMap()).get(k) || { k, on: [], kun: [], en: [], jy: [], py: [], ko: [], ex: [], g: 9 }; if (cur.g <= 7 && (!list.length || list[0]?.g !== cur.g)) list = (await table()).filter(x => x.g === cur.g); st = await strokes(k).catch(() => null) || []; done = 0; miss = 0; play++; },
  render() {
    const k = cur, i = list.findIndex(x => x.k === k.k), near = d => { const x = list[i + d]; return x && i >= 0 ? html`<a class="btn" lang="ja" href="#k-${hex(x.k)}">${x.k}</a>` : ''; };
    return html`<div class="band"><div class="in"><div class="row sp"><a href="#kanji-${Math.min(7, k.g)}">← ${NAME[k.g] || '漢字'}表</a><div class="row">${near(-1)}${near(1)}</div></div>
    <div class="row" style="gap:24px;margin:10px 0 18px"><span class="big" lang="ja">${k.k}</span><div class="grow"><p style="font-size:19px;margin:0" lang="ja"><span class="dim">音</span> ${k.on.join('・') || '—'}　<span class="dim">訓</span> ${k.kun.join('・') || '—'}</p><p style="margin:6px 0">${four(k)}</p><p class="note" style="margin:0">${k.st ? `${k.st} 畫　` : ''}${k.rad ? html`部首 <span lang="ja">${k.rad}</span>　` : ''}${NAME[k.g] ? `${NAME[k.g]}配當　` : ''}<span lang="en">${k.en.join(', ')}</span></p></div></div>
    ${st.length ? html`<div class="sho"><div><div class="pad" id="pad"></div><div class="row" style="margin-top:10px"><button data-act="play">看筆順</button><button data-act="clear">重寫</button><button data-act="hint">提示下一筆</button></div></div><div><h2>跟筆順寫一次</h2><p id="sho-msg">${done >= st.length ? '' : `在格內逐筆寫，共 ${st.length} 畫。方向或次序不對，那一筆不會留下。`}</p><p class="note">日本的書寫課看重筆順、「とめ・はね・はらい」。中文字形相同的字，日本筆順有時和香港不同，例如「必」「田」「王」。</p><button class="${['firm', 'done'].includes(stage(kid(k.k))) ? '' : 'pri'}" data-act="know">${stage(kid(k.k)) === 'done' ? '✓ 已標為記牢' : '標為記牢'}</button></div></div>` : html`<p class="note">這個字不在常用漢字表，沒有筆順資料。</p>`}
    ${k.ex.length ? html`<h2 style="margin-top:28px">常用詞</h2><table class="stack"><thead><tr><th>詞</th><th>讀音</th><th>英文</th><th>韓國漢字音</th></tr></thead><tbody>${k.ex.map(x => html`<tr><td lang="ja" style="font-size:20px">${x[0]}</td><td lang="ja">${x[1]} <button class="quiet vo" style="min-height:30px;padding:0 6px" data-act="say-x" data-arg="${x[1]}" aria-label="讀出 ${x[1]}">♪</button></td><td lang="en">${x[2]}</td><td lang="ko">${x[3]}</td></tr>`)}</tbody></table>` : ''}
    <p class="note" style="margin-top:14px">筆順資料來自 KanjiVG（CC BY-SA 3.0），讀音依《常用漢字表》。韓國漢字音是該漢字詞在韓文的讀法，韓國人平日未必用這個詞。</p></div></div>`;
  },
  mount() { const p = $('#pad'); if (p) mountPad(p); },
};
const svg = (cls, L) => html`<svg viewBox="0 0 109 109" class="${cls}" aria-hidden="true">${L.map(d => html`<path d="${d}"/>`)}</svg>`;
function mountPad(el) {
  put(el, html`${svg('g', st)}<svg viewBox="0 0 109 109" class="me">${st.slice(0, done).map(d => html`<path d="${d}"/>`)}</svg><svg viewBox="0 0 109 109" class="ink" style="touch-action:none"></svg>`);
  const ink = $('.ink', el); let pts = null, path = null;
  const at = e => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 109, (e.clientY - r.top) / r.height * 109]; };
  ink.addEventListener('pointerdown', e => { if (done >= st.length) return; ink.setPointerCapture(e.pointerId); pts = [at(e)]; path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); ink.append(path); e.preventDefault(); });
  ink.addEventListener('pointermove', e => { if (!pts) return; pts.push(at(e)); path.setAttribute('d', 'M' + pts.map(p => p.map(n => n.toFixed(1)).join(',')).join('L')); });
  const end = () => { if (!pts) return; const ok = pts.length > 1 && match(pts, st[done]); pts = null; ink.innerHTML = ''; if (ok) { done++; miss = 0; $('.me', el).insertAdjacentHTML('beforeend', html`<path d="${st[done - 1]}"/>`); } else miss++; const m = $('#sho-msg'); if (m) m.textContent = done >= st.length ? '寫完了，筆順正確。' : ok ? `第 ${done} 畫對了，下一筆是第 ${done + 1} 畫。` : miss > 1 ? '這一筆的位置或方向不對，可以按「提示下一筆」。' : '再試一次這一筆。'; };
  ink.addEventListener('pointerup', end); ink.addEventListener('pointercancel', end);
}
/** 手寫的一筆與標準筆畫比較：起點、終點和全程平均距離（109 格的座標） */
function match(pts, d) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); const L = p.getTotalLength(), N = 12, ref = Array.from({ length: N }, (_, i) => { const q = p.getPointAtLength(L * i / (N - 1)); return [q.x, q.y]; });
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const T = cum.at(-1); if (T < L * 0.35 || T > L * 2.2 + 12) return false;
  const me = Array.from({ length: N }, (_, i) => { const t = T * i / (N - 1); let j = cum.findIndex(c => c >= t); if (j < 1) j = Math.min(1, pts.length - 1); const a = pts[j - 1] || pts[0], b = pts[j], w = (t - cum[j - 1]) / Math.max(1e-6, cum[j] - cum[j - 1]); return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w]; });
  const D = me.map((q, i) => Math.hypot(q[0] - ref[i][0], q[1] - ref[i][1])); return D[0] < 24 && D[N - 1] < 26 && D.reduce((a, b) => a + b) / N < 17;
}
export const kanjiActs = {
  play: () => { const el = $('#pad'); if (!el) return; let w = 0; put(el, html`${svg('g', st)}<svg viewBox="0 0 109 109">${st.map(d => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); const l = p.getTotalLength(), t = 0.25 + l / 160, s = html`<path class="stroke" style="--l:${l.toFixed(0)};--d:${t.toFixed(2)}s;--w:${w.toFixed(2)}s" d="${d}"/>`; w += t + 0.12; return s; })}</svg>`); const me = ++play; setTimeout(() => { if (me === play && $('#pad') === el) mountPad(el); }, w * 1000 + 900); },
  clear: () => { done = 0; miss = 0; play++; mountPad($('#pad')); $('#sho-msg').textContent = `共 ${st.length} 畫，由第一筆開始。`; },
  hint: () => { const el = $('#pad'); if (done < st.length) $('.g', el)?.insertAdjacentHTML('beforeend', html`<path class="hint" d="${st[done]}"/>`); },
  know: () => { const id = kid(cur.k), done = stage(id) === 'done', a = state(id) || [0, 0, 0, 0, 0, 0, 0, 0]; setCard(id, done ? [a[5] ? 2 : 0, ...a.slice(1)] : [8, ...a.slice(1)]); oneKanji.draw(); },
  'know-all': () => { for (const k of list) { const id = kid(k.k); if (stage(id) !== 'done') { const a = state(id) || [0, 0, 0, 0, 0, 0, 0, 0]; setCard(id, [8, ...a.slice(1)]); } } toast(`${list.length} 個字已標為記牢`); kanjiView.draw(); },
  'say-x': a => say(a, { id: 'word' }).catch(() => {}),
};
