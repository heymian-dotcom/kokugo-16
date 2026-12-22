import { $, html, raw, toast, uid } from './dom.js';
import { cloud, onCloud } from './cloud.js';
import { live } from './live.js';
import { aiError, talk } from './ai.js';
import { aiNote, doing, errBox } from './ai-ui.js';
// 全站的「問老師」對話：課後（unit.js）、精讀（seidoku.js）、影相和自己的書（photo.js）共用一套。
// 一頁同時只有一個。未送出的問題在 live.drafts，正在問的留在 boxes，離開再回來都仍在。

const boxes = new Map(), box = k => { let b = boxes.get(k); if (!b) boxes.set(k, b = { id: uid(), q: '', live: '', step: '', err: '', ac: null }); return b; };
let cur = null, Q = null; // Q：cite.js，有引文要畫才下載
/** 一則對話：{me, t, segs?, cites?}。引文可以點開看原文 */
export const bubble = t => Q && t.segs ? Q.turnHtml(t) : html`<div class="${t.me ? 'me' : 'cl'}">${t.t}</div>`;
/**
 * 畫出對話和輸入欄。T：{key 這串對話的編號, turns 已有的對話（陣列，答完會接上去）, ask() → talk() 的參數（y、unit、about……，可以是 async）, save(turns)?, draw() 重畫這一頁, hint 輸入欄的提示}
 */
export function askView(T) {
  cur = T; const b = box(T.key); if (!Q && T.turns.some(t => t.segs)) import('./cite.js').then(m => { Q = m; if (cur === T) T.draw(); }).catch(() => {});
  return html`<div class="chat" id="chat">${T.turns.map(bubble)}${b.q ? html`<div class="me">${b.q}</div><div class="cl ${b.live ? '' : 'think'}" id="ask-live" role="status">${b.live || b.step}</div>` : ''}</div>${errBox(b.err)}<label class="sr" for="ask">問題</label><textarea id="ask" rows="2" data-input="ask" placeholder="${T.hint || '用中文或日文問都可以'}">${live.drafts['ask-' + T.key] || ''}</textarea><div class="row" style="margin-top:8px"><button data-act="ask" ${raw(b.q ? 'disabled' : '')}>發問</button>${b.q ? html`<button data-act="ask-stop">取消</button>` : ''}</div>${T.turns.length ? aiNote(cloud.in ? '引文已和原文逐字核對，其餘可能有錯。' : undefined) : ''}`;
}
async function ask() {
  const T = cur, k = 'ask-' + T?.key, q = (live.drafts[k] || '').trim(); if (!T) return; const b = box(T.key); if (b.q) return; if (!q) { toast('先寫下問題'); return; }
  delete live.drafts[k]; Object.assign(b, { q, live: '', step: '想一想', err: '', ac: new AbortController() }); T.draw(); const on = () => cur?.key === T.key, show = (t, think) => { const e = on() && $('#ask-live'); if (e) { e.classList.toggle('think', think); e.textContent = t; } };
  try {
    const r = await talk({ ...await T.ask(), id: b.id, turns: [...T.turns, { me: true, t: q }], rich: true, signal: b.ac.signal, onText: ({ text }) => { b.live = text; show(text, false); }, onStep: v => { const s = doing(v); if (s && !b.live) { b.step = s; show(s, true); } } });
    if (r.segs) Q ||= await import('./cite.js'); T.turns.push({ me: true, t: q }, typeof r === 'string' ? { me: false, t: r } : { me: false, t: r.text, segs: r.segs, cites: r.cites }); await T.save?.(T.turns);
  } catch (e) { b.err = aiError(e); live.drafts[k] ||= q; }
  b.q = ''; b.ac = null; if (on()) T.draw();
}
export const askActs = { ask, 'ask-stop': () => cur && box(cur.key).ac?.abort() };
export const askInput = { ask: v => { if (cur) live.drafts['ask-' + cur.key] = v; } };
onCloud(() => { if (cloud.in) return; for (const b of boxes.values()) b.ac?.abort(); boxes.clear(); for (const k of Object.keys(live.drafts)) if (/^(talk|ask)-/.test(k)) delete live.drafts[k]; });
