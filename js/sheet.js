import { $, html, put, toast, hash } from './dom.js';
import { store, saveItem, dropItem } from './store.js';
import { kanjiMap, scan, look } from './dict.js';
import { hasKanji, pitch, ruby, toHira } from './jp.js';
import { say, speaking } from './voice.js';
import { aiReady, aiError, explain, defineWord } from './ai.js';
import { cloud } from './cloud.js';
import { aiNote, watch } from './ai-ui.js';
import { live } from './live.js';
// 詞語卡：點課文任何一個字都會打開。先出課文自帶的解釋，再補漢字四音和整本字典
let cur = null, asking = null;
export const ownId = (w, r) => 'o' + hash(w + '|' + toHira(r || '')).toString(36);
export const four = k => html`<span class="four">${k.jy?.length ? html`<span><b>粵</b>${k.jy.join('・')}</span>` : ''}${k.py?.length ? html`<span><b>普</b>${k.py.join('・')}</span>` : ''}${k.ko?.length ? html`<span><b>韓</b><span lang="ko">${k.ko.join('・')}</span></span>` : ''}${k.old ? html`<span><b>舊字</b><span lang="ja">${k.old}</span></span>` : ''}</span>`;
export const kanjiRow = k => html`<div class="kj"><a class="c" lang="ja" href="#k-${k.k.codePointAt(0).toString(16)}">${k.k}</a><div><span class="four"><span lang="ja"><b>音</b>${k.on.join('・') || '—'}</span><span lang="ja"><b>訓</b>${k.kun.join('・') || '—'}</span></span></div><div>${four(k)}</div></div>`;
const known = id => store.own[id];
function draw() {
  const c = cur, id = ownId(c.w, c.r), tip = $('#sheet #toast'), out = c.asked && $('#ai-out'), use = $('#use-out');
  put($('#sheet'), html`<div class="row sp"><div class="wd" lang="ja">${ruby(c.w, c.r)}</div><button class="quiet" data-act="close-sheet" aria-label="關閉">✕</button></div>
  <div class="row note">${c.p >= 0 ? pitch(c.r, c.p) : c.r && c.r !== c.w ? html`<span lang="ja">${c.r}</span>` : ''}${c.pos ? html`<span class="tag" lang="ja">${c.pos}</span>` : ''}${c.why ? html`<span class="tag">${c.why}</span>` : ''}${c.surf && c.surf !== c.w ? html`<span>課文寫作「<span lang="ja">${c.surf}</span>」</span>` : ''}</div>
  <div class="gl">${c.zh ? html`<b>中</b><span class="z">${c.zh}</span>` : ''}${c.en ? html`<b>EN</b><span lang="en">${c.en}</span>` : ''}${c.ko ? html`<b>韓</b><span lang="ko">${c.ko}</span>` : ''}${c.n ? html`<b>註</b><span>${c.n}</span>` : ''}${c.m ? html`<b>日</b><span lang="ja">${c.m}</span>` : ''}</div>
  ${!c.zh && !c.en && c.busy ? html`<p class="think">查字典</p>` : ''}${!c.zh && !c.en && !c.busy ? html`<p class="note">字典裏沒有這個詞，可能是人名、地名或自造詞。</p>` : ''}
  <div class="row"><button class="vo" data-act="say-word">讀出來</button><button data-act="keep-word">${known(id) ? '✓ 已在生詞簿' : '加入生詞簿'}</button><button class="ai" data-act="ask-line">這句怎樣解？</button>${cloud.in ? html`<button data-act="seidoku.usage" data-arg="${c.w}|${c.r || ''}" data-ctx="${c.ctx || ''}" data-card="${JSON.stringify({ w: c.w, r: c.r, zh: c.zh, en: c.en, ko: c.ko, n: c.n, p: c.p, pos: c.pos, surf: c.surf, ctx: c.ctx, title: c.title, y: c.y })}">在作品裏怎樣用</button>` : ''}</div>
  <div id="ai-out"></div>${cloud.in ? html`<div id="use-out"></div>` : ''}
  ${c.kan?.length ? html`<div style="margin-top:14px">${c.kan.map(kanjiRow)}</div>` : ''}
  ${c.more?.length ? html`<details ${c.busy ? '' : ''}><summary>字典其他義項、其他切法</summary>${c.more.map(x => html`<div class="yaku"><b lang="ja">${ruby(x.form, x.r)}</b> ${x.why ? html`<span class="tag">${x.why}</span>` : ''}${x.zh ? html`<div>${x.zh}</div>` : ''}<ol lang="en" style="margin:4px 0;padding-inline-start:20px">${x.s.slice(0, 6).map(s => html`<li>${s[0] ? html`<span class="tag" lang="ja">${s[0]}</span> ` : ''}${s[1]}</li>`)}</ol></div>`)}</details>` : ''}`); if (tip) $('#sheet').append(tip); // 提示放在卡內，重畫時不要一起抹掉
  if (use?.firstChild && use.dataset.w === c.w) $('#use-out')?.replaceWith(use);
  if (out) $('#ai-out').replaceWith(out); // 字典遲過老師的回答才載入好，重畫也不可以抹掉回答
}
/** 打開詞語卡。o：{w 辭書形, r 讀音, surf 課文寫法, zh,en,ko,n,p,pos, ctx 所在句子, tail 由該字起的原文, title, y} */
export async function openWord(o) {
  asking?.stop(); cur = { busy: true, p: -1, ...o }; const me = cur, d = $('#sheet'); d.classList.toggle('left', !!$('.txt.v')); draw(); if (!d.open) { try { matchMedia('(min-width:1100px)').matches ? d.show() : d.showModal(); } catch { d.setAttribute('open', ''); } } d.scrollTop = 0;
  kanjiMap().then(m => { if (cur === me) { me.kan = [...new Set(me.w)].map(c => m.get(c)).filter(Boolean); draw(); } }).catch(() => {});
  try {
    const hits = me.tail ? await scan(me.tail) : [], direct = me.w && !hits.some(h => h.form === me.w) ? await look(me.w, me.r) : [];
    if (cur !== me) return;
    const flat = [...direct.map(e => ({ form: e.k[0] || e.r[0], why: '', ...e, r: e.r[0] })), ...hits.flatMap(h => h.list.slice(0, 3).map(e => ({ form: h.form, why: h.why, ...e, r: e.r[0] })))];
    if (!me.w && flat.length) { const f = flat[0]; Object.assign(me, { w: f.form, r: f.r, why: f.why, p: f.p, pos: f.s[0]?.[0], zh: f.zh, ko: f.ko, en: f.s.slice(0, 3).map(s => s[1]).join('；') }); kanjiMap().then(m => { me.kan = [...new Set(me.w)].map(c => m.get(c)).filter(Boolean); if (cur === me) draw(); }); }
    else if (flat.length) { const f = flat.find(x => x.form === me.w) || flat[0]; if (f.form !== me.w && f.why && !me.zh) { me.zh = f.zh; me.ko = f.ko; me.n ||= `由「${f.form}」（${f.r}）變化而來：${f.why}`; } me.en ||= f.s.slice(0, 3).map(s => s[1]).join('；'); me.zh ||= f.form === me.w ? f.zh : ''; me.ko ||= f.form === me.w ? f.ko : ''; if (me.p < 0 && f.form === me.w) me.p = f.p; if (!me.r && f.form === me.w) me.r = f.r; me.pos ||= f.s[0]?.[0]; }
    me.more = flat.slice(0, 8);
  } catch { /* 離線時只用課文自帶的解釋 */ }
  me.busy = false; if (cur === me) draw();
}
/** 同一張卡放一段說明（課文旁邊老師的提問） */
export function openNote(title, body) {
  asking?.stop(); cur = null; const d = $('#sheet'); d.classList.toggle('left', !!$('.txt.v')); put(d, html`<div class="row sp"><b class="red">${title}</b><button class="quiet" data-act="close-sheet" aria-label="關閉">✕</button></div>${body}`);
  if (!d.open) { try { matchMedia('(min-width:1100px)').matches ? d.show() : d.showModal(); } catch { d.setAttribute('open', ''); } } d.scrollTop = 0;
}
export const sheetActs = {
  'close-sheet': () => { asking?.stop(); cur = null; $('#sheet').close(); document.querySelectorAll('.t.sel').forEach(e => e.classList.remove('sel')); },
  'say-word': () => { if (cur) say(cur.r || cur.w, { id: 'word' }).catch(() => {}); },
  'keep-word': async (_, b) => {
    const c = cur, id = ownId(c.w, c.r); if (known(id)) { dropItem('own', id); toast('已由生詞簿移除'); draw(); return; }
    saveItem('own', id, { w: c.w, r: c.r || '', zh: c.zh || '', en: (c.en || '').slice(0, 200), ko: c.ko || '', n: c.n || '', ctx: (c.ctx || '').slice(0, 160), src: c.title || '', at: Date.now() }); toast('已加入生詞簿，會安排溫習'); draw();
    if (!c.zh && aiReady()) { b.disabled = true; try { const v = await defineWord(c); if (store.own[id]) saveItem('own', id, { ...store.own[id], zh: v.zh, ko: store.own[id].ko || v.ko, n: v.n, r: store.own[id].r || v.r }); if (cur === c) { Object.assign(c, { zh: v.zh, ko: c.ko || v.ko, n: v.n }); draw(); } } catch { /* 沒有中文解釋也照樣保存 */ } }
  },
  'ask-line': async (_, b) => {
    const c = cur, w = asking = watch('#ai-out', '老師在看這一句'), here = () => cur === c && $('#ai-out'); c.asked = true; b.disabled = true;
    try {
      const t = await explain({ y: c.y || store.prefs.year, title: c.title || '課文', ctx: c.ctx || c.w, q: `「${c.surf || c.w}」在這句話裏怎樣解？`, signal: w.signal, onText: ({ text }) => { if (cur === c) w.say(text, false); } });
      put(here(), html`<div class="ans"><p style="white-space:pre-wrap">${t}</p>${aiNote()}${cloud.in && c.ctx && c.ctx !== c.w ? html`<button data-act="seidoku.ctx" data-arg="${JSON.stringify({ text: c.ctx, title: c.title, y: c.y })}">逐層精讀這一句</button>` : ''}</div>`);
    } catch (e) { if (cur === c) w.fail(aiError(e)); }
    if (b.isConnected) b.disabled = false;
  },
};
document.addEventListener('click', e => { const d = $('#sheet'); if (e.target === d) sheetActs['close-sheet'](); });
