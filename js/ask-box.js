import { $, html, raw, toast, uid } from './dom.js';
import { cloud, onCloud } from './cloud.js';
import { live } from './live.js';
import { aiError, talk } from './ai.js';
import { aiNote, doing, errBox } from './ai-ui.js';
// 全站的「問老師」對話：課後（unit.js）、精讀（seidoku.js）、影相和自己的書（photo.js）共用一套。
// 一頁同時只有一個。未送出的問題在 live.drafts，正在問的留在 boxes，離開再回來都仍在。

const boxes = new Map(), box = k => { let b = boxes.get(k); if (!b) boxes.set(k, b = { id: uid(), q: '', run: [], err: '', ac: null }); return b; }; // run：正在答的老師 [{w, live, step}]
let cur = null, Q = null, O = null; // Q：cite.js，有引文要畫才下載；O：oai.js，登入後才有
// 由誰來答。接上了 Claude 才有得選；記在這部裝置
const WKEY = 'kokugo16.asker', ASK = { gpt: ['GPT', ['gpt']], claude: ['Claude', ['claude']], both: ['兩位各自答', ['gpt', 'claude']] };
let asker = 'both'; try { asker = localStorage.getItem(WKEY) || asker; } catch { /* 用預設 */ } if (!Object.hasOwn(ASK, asker)) asker = 'both';
const pair = () => cloud.in && !!O?.hasClaude(), NAME = { gpt: 'GPT', claude: 'Claude' };
const learn = T => { if (!cloud.in || O) return; import('./oai.js').then(async m => { const had = await m.claudeReady(); O = m; if (had && cur?.key === T.key) cur.draw(); }).catch(() => {}); };
/** 一則對話：{me, t, segs?, cites?, who?}。引文可以點開看原文；who 是哪一位老師 */
export const bubble = t => html`${t.who ? html`<small class="who">${NAME[t.who]}</small>` : ''}${Q && t.segs ? Q.turnHtml(t) : html`<div class="${t.me ? 'me' : 'cl'}">${t.t}</div>`}`;
/**
 * 畫出對話和輸入欄。T：{key 這串對話的編號, turns 已有的對話（陣列，答完會接上去）, ask() → talk() 的參數（y、unit、about……，可以是 async）, save(turns)?, draw() 重畫這一頁, hint 輸入欄的提示}
 */
export function askView(T) {
  cur = T; const b = box(T.key); learn(T); if (!Q && T.turns.some(t => t.segs)) import('./cite.js').then(m => { Q = m; if (cur === T) T.draw(); }).catch(() => {});
  return html`<div class="chat" id="chat">${T.turns.map(bubble)}${b.q ? html`<div class="me">${b.q}</div>${b.run.map(r => html`${b.run.length > 1 || r.w === 'claude' ? html`<small class="who">${NAME[r.w]}</small>` : ''}<div class="cl ${r.live ? '' : 'think'}" id="ask-live-${r.w}" role="status">${r.live || r.step}</div>`)}` : ''}</div>${errBox(b.err)}
  ${pair() ? html`<div class="row who-pick" role="group" aria-label="由誰來答">${Object.entries(ASK).map(([k, [t]]) => html`<button data-act="ask-who" data-arg="${k}" aria-pressed="${asker === k}" ${raw(b.q ? 'disabled' : '')}>${t}</button>`)}</div>` : ''}<label class="sr" for="ask">問題</label><textarea id="ask" rows="2" data-input="ask" placeholder="${T.hint || '用中文或日文問都可以'}">${live.drafts['ask-' + T.key] || ''}</textarea><div class="row" style="margin-top:8px"><button data-act="ask" ${raw(b.q ? 'disabled' : '')}>發問</button>${b.q ? html`<button data-act="ask-stop">取消</button>` : ''}</div>${T.turns.length ? aiNote(cloud.in ? '引文已和原文逐字核對，其餘可能有錯。' : undefined) : ''}`;
}
async function ask() {
  const T = cur, k = 'ask-' + T?.key, q = (live.drafts[k] || '').trim(); if (!T) return; const b = box(T.key); if (b.q) return; if (!q) { toast('先寫下問題'); return; }
  const who = pair() ? ASK[asker][1] : ['gpt'], two = who.length > 1; delete live.drafts[k]; Object.assign(b, { q, run: who.map(w => ({ w, live: '', step: '想一想' })), err: '', ac: new AbortController() }); T.draw();
  const on = () => cur?.key === T.key, show = (w, t, think) => { const e = on() && $('#ask-live-' + w); if (e) { e.classList.toggle('think', think); e.textContent = t; } }, mine = { me: true, t: q };
  try {
    const opt = await T.ask(), keep = opt.keep !== false, got = await Promise.allSettled(b.run.map(async x => {
      const r = await talk({ ...opt, ...(x.w === 'claude' ? { by: 'claude' } : {}), ...(two ? { keep: false } : {}), id: b.id, turns: [...T.turns, mine], rich: true, signal: b.ac.signal, onText: ({ text }) => { x.live = text; show(x.w, text, false); }, onStep: v => { const s = doing(v); if (s && !x.live) { x.step = s; show(x.w, s, true); } } });
      if (two && !x.live) show(x.w, '已答好，等另一位', true); return { me: false, ...(typeof r === 'string' ? { t: r } : { t: r.text, segs: r.segs, cites: r.cites }), ...(two || x.w === 'claude' ? { who: x.w } : {}) };
    }));
    const ok = got.filter(r => r.status === 'fulfilled').map(r => r.value), bad = got.map((r, i) => r.status === 'rejected' && [who[i], r.reason]).filter(Boolean); if (!ok.length || bad.some(([, e]) => e?.code === 'cancelled')) throw bad[0][1];
    if (ok.some(t => t.segs)) Q ||= await import('./cite.js'); T.turns.push(mine, ...ok); if (bad.length) b.err = `${NAME[bad[0][0]]} 這次未能回答。${aiError(bad[0][1])}`;
    if (two && keep && opt.unit) import('./teacher.js').then(m => m.keepTalk(opt.unit, b.id, T.turns)).catch(() => {}); await T.save?.(T.turns);
  } catch (e) { b.err = aiError(e); live.drafts[k] ||= q; }
  b.q = ''; b.run = []; b.ac = null; if (on()) T.draw();
}
export const askActs = { ask, 'ask-who': k => { if (!Object.hasOwn(ASK, k)) return; asker = k; try { localStorage.setItem(WKEY, k); } catch { /* 只記在這次打開 */ } cur?.draw(); }, 'ask-stop': () => cur && box(cur.key).ac?.abort() };
export const askInput = { ask: v => { if (cur) live.drafts['ask-' + cur.key] = v; } };
onCloud(() => { if (cloud.in) return; for (const b of boxes.values()) b.ac?.abort(); boxes.clear(); for (const k of Object.keys(live.drafts)) if (/^(talk|ask)-/.test(k)) delete live.drafts[k]; });
