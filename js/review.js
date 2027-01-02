import { $, html, raw, put, seeded, dayOf, toast } from './dom.js';
import { store, grade, preview, isNew, isDue, stage, state, setCard, tally, dayTotal, putBack } from './store.js';
import { load, book, unitFull, go } from './live.js';
import { ruby } from './jp.js';
import { table, kid } from './kanji.js';
import { kanjiRow } from './sheet.js';
import { span } from './dom.js';
import { say } from './voice.js';
// 溫習：生詞、課文語句、漢字，按遺忘曲線（FSRS）安排
export const wid = (u, w) => `w:${u}:${w}`;
/** 已加入溫習的所有卡：[{id, t:'w'|'k', w, r, zh, …}] */
export async function deck(kind = 'all') {
  const o = [];
  if (kind !== 'kanji') {
    for (const [id, x] of Object.entries(store.own)) o.push({ id, t: 'w', ...x });
    const us = Object.entries(store.prog).filter(([k, v]) => v.w && book.unit[k]).map(([k]) => k);
    for (const u of await Promise.all(us.map(unitFull))) if (u) for (const w of u.words || []) o.push({ id: wid(u.id, w.w), t: 'w', ...w, src: book.unit[u.id].title });
  }
  if (kind !== 'words') { const G = Math.min(7, book.year[store.prefs.year]?.g || 1); for (const k of await table()) if (k.g <= G) o.push({ id: kid(k.k), t: 'k', k, g: k.g }); }
  return o;
}
/** 今天要溫習的：到期的在前，再加新的 */
export async function due(kind = 'all') {
  const D = await deck(kind), G = Math.min(7, book.year[store.prefs.year]?.g || 1), old = seeded(D.filter(c => isDue(c.id)), dayOf(), c => c.id), t = dayTotal(dayOf()), nk = Math.max(0, store.prefs.newKanji - (t.t?.新字?.[0] || 0)), nw = Math.max(0, store.prefs.newWords - (t.t?.新詞?.[0] || 0));
  const fresh = D.filter(c => isNew(c.id)); return { old: old.slice(0, store.prefs.cap), k: fresh.filter(c => c.t === 'k').sort((a, b) => (b.g === G) - (a.g === G) || a.g - b.g).slice(0, nk), w: fresh.filter(c => c.t === 'w').slice(0, nw) };
}
let q = [], i = 0, open = false, kind = 'all', total = 0, undo = null;
export const reviewView = {
  async enter(a) { kind = a || 'all'; const d = await due(kind); q = [...d.old, ...d.k, ...d.w]; i = 0; total = q.length; open = false; undo = null; },
  render() {
    const c = q[i]; if (!c) return html`<div class="band"><div class="review"><h1>${total ? '今天的溫習做完了' : '現在沒有要溫習的'}</h1><p class="dim" style="margin:14px 0">${total ? `共 ${total} 張。` : '在課文點字後按「加入生詞簿」，或者在每一課的「語句」把整課的詞加進來。'}</p><div class="row" style="justify-content:center"><button class="pri" data-act="go" data-arg="room">返回教室</button><button data-act="go" data-arg="words">看生詞簿</button></div></div></div>`;
    const K = c.t === 'k', x = K ? c.k.ex[0] : null, p = preview(c.id);
    return html`<div class="band"><div class="review"><p class="note">${i + 1}／${q.length}　${K ? '漢字' : '生詞'}${c.src ? html`　<span lang="ja">${c.src}</span>` : ''}</p>
    <div class="front">${K ? html`<div class="big" lang="ja">${c.k.k}</div>${x ? html`<p style="font-size:26px" lang="ja">${open ? ruby(x[0], x[1]) : x[0]}</p>` : ''}` : html`<div class="wd" style="font-size:44px" lang="ja">${open ? ruby(c.w, c.r) : c.w}</div>${c.ctx ? html`<p class="dim" lang="ja" style="margin-top:14px">${c.ctx}</p>` : ''}`}</div>
    ${open ? html`<div style="text-align:start">${K ? html`${kanjiRow(c.k)}<p class="note" lang="en">${c.k.en.join(', ')}${x ? `　${x[2]}` : ''}</p>` : html`<div class="gl">${c.zh ? html`<b>中</b><span class="z">${c.zh}</span>` : ''}${c.en ? html`<b>EN</b><span lang="en">${c.en}</span>` : ''}${c.ko ? html`<b>韓</b><span lang="ko">${c.ko}</span>` : ''}${c.n ? html`<b>註</b><span>${c.n}</span>` : ''}</div>`}</div>
      <div class="btns" style="margin-top:16px">${['忘了', '吃力', '記得', '很易'].map((t, n) => html`<button data-act="grade" data-arg="${n + 1}">${t}<small>${n ? span(p[n].iv) : '稍後再來'}</small></button>`)}</div><div class="row" style="justify-content:center;margin-top:12px"><button class="quiet vo" data-act="rv-say">讀出來</button><button class="quiet" data-act="rv-done">太淺，不用再溫</button></div>`
      : html`<button class="pri" style="width:100%;min-height:54px" data-act="flip">先自己讀出讀音，再看答案</button>`}
    ${undo ? html`<p style="margin-top:14px"><button class="quiet" data-act="rv-undo">撤銷上一張</button></p>` : ''}</div></div>`;
  },
};
const next = () => { i++; open = false; reviewView.draw(); };
export const reviewActs = {
  flip: () => { open = true; reviewView.draw(); },
  grade: a => { const c = q[i], fresh = isNew(c.id), r = grade(c.id, +a), t = { ...r.t, ...(fresh ? { t: { [c.t === 'k' ? '新字' : '新詞']: [1, 0] } } : {}) }; tally(t); undo = { i, id: c.id, prev: r.prev, t, n: q.length }; if (+a === 1) q.push(c); next(); },
  'rv-undo': () => { putBack(undo.id, undo.prev); tally(undo.t, -1); q.length = undo.n; i = undo.i; undo = null; open = true; reviewView.draw(); },
  'rv-done': () => { const c = q[i], a = state(c.id) || [0, 0, 0, 0, 0, 0, 0, 0]; setCard(c.id, [8, ...a.slice(1)]); undo = null; next(); },
  'rv-say': () => { const c = q[i]; say(c.t === 'k' ? c.k.ex[0]?.[1] || c.k.k : c.r || c.w, { id: 'word' }).catch(() => {}); },
};
addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey || !location.hash.startsWith('#review') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !q[i]) return; if (!open && (e.key === ' ' || e.key === 'Enter') && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); reviewActs.flip(); } else if (open && '1234'.includes(e.key)) reviewActs.grade(e.key); });
