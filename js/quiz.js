import { $, html, put, uid } from './dom.js';
import { store, saveItem, tally } from './store.js';
import { sameReading, norm } from './jp.js';
import { aiError, markAnswer } from './ai.js';
import { hanamaru, seigen } from './board.js';
import { live } from './live.js';
import { rb, kyo } from './reader.js';
import { raw } from './dom.js';
import { cloud } from './cloud.js';
import { fullMark } from './markview.js';
import { watch } from './ai-ui.js';
// 試卷：單元測驗、考試、漢字五十問共用。交卷前可以隨時離開，答案會留着
/* st：{id, title, sub, y, g, total, parts:[{title,src,passage,qs}], a:{題號:答案}, done, got:{題號:分}, ck:{題號:[給分點]}, fb:{題號:AI評語}, t0, min} */
let st = null, onDone = null, tick = null;
export const flat = () => st.parts.flatMap(p => p.qs);
export function openQuiz(s, done) { const old = live.quiz[s.id]; st = old && !old.done ? Object.assign(old, { parts: s.parts, title: s.title }) : { a: {}, ck: {}, fb: {}, got: null, done: false, t0: 0, ...s }; live.quiz[s.id] = st; onDone = done; clearInterval(tick); if (st.t0 && !st.done) startTick(); }
export function stopQuiz() { clearInterval(tick); tick = null; }
export const quizState = () => st;
const LETTER = ['ア', 'イ', 'ウ', 'エ', 'オ', 'カ'];
const right = (q, v) => q.k === 'mc' ? v === q.a : q.k === 'kana' ? !!v && [q.a, ...(q.alt || [])].some(a => sameReading(v, a)) : q.k === 'kanji' ? !!v && [q.a, ...(q.alt || [])].some(a => norm(a) === norm(v)) : null;
const mark = i => { const q = flat()[i], g = st.got[i]; return g >= q.p ? '○' : g > 0 ? '△' : '／'; };
function qHtml(q, i) {
  const v = st.a[i], d = st.done, big = st.g <= 6 ? 'kyo' : '';
  const head = html`<div class="qq ${big}" lang="ja"><span class="n">問${i + 1}</span>${q.q}　<span class="p">（${q.p}点）</span></div>`;
  let mid;
  if (q.k === 'mc') mid = q.opts.map((o, n) => html`<button class="op ${big} ${d ? n === q.a ? 'good' : v === n ? 'bad' : '' : ''}" lang="ja" data-act="pick" data-arg="${i}:${n}" aria-pressed="${v === n}" ${raw(d ? 'disabled' : '')}><span class="ab">${LETTER[n]}</span><span>${o}</span></button>`);
  else if (q.k === 'text') mid = html`<label class="sr" for="q${i}">問${i + 1} 的答案</label><textarea id="q${i}" lang="ja" data-input="ans" data-arg="${i}" ${raw(d ? 'readonly' : '')} rows="4">${v || ''}</textarea><small class="dim" id="n${i}">${(v || '').replace(/\s/g, '').length} 字</small>`;
  else mid = html`<label class="sr" for="q${i}">問${i + 1} 的答案</label><input type="text" id="q${i}" lang="ja" autocomplete="off" autocapitalize="off" spellcheck="false" style="max-width:320px;margin-top:8px" data-input="ans" data-arg="${i}" value="${v || ''}" placeholder="${q.k === 'kana' ? 'ひらがな（可打羅馬字）' : '漢字'}" ${raw(d ? 'readonly' : '')}>`;
  let after = '';
  if (d) after = html`<span class="maru" aria-label="${mark(i) === '○' ? '正確' : '未得滿分'}">${mark(i)}</span><div class="ans">${q.k !== 'mc' ? html`<p><b>模範解答</b>　<span lang="ja">${q.a}</span></p>` : ''}${q.k === 'text' ? html`<p><b>給分點</b></p>${(q.pt || []).map((p, n) => html`<label class="row" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="ck${i}-${n}" data-change="point" data-arg="${i}:${n}" ${raw(st.ck[i]?.[n] ? 'checked' : '')}><span>${p}</span></label>`)}<p class="note">對照自己的答案，做到的就打勾；這題得 ${st.got[i]}／${q.p} 分。</p><button class="ai" data-act="ai-mark" data-arg="${i}">請老師批改</button><div id="fb${i}">${fb(st.fb[i], q.p)}</div>` : ''}<p>${q.ex}</p></div>`;
  return html`<div class="q" id="qq${i}">${head}${mid}${after}</div>`;
}
const fb = (f, p) => !f ? '' : typeof f === 'string' ? html`<p class="note" role="alert">${f}</p>` : html`<div class="yaku">${fullMark(f, p)}</div>`;
const sum = () => Object.values(st.got || {}).reduce((a, b) => a + b, 0);
export function paper() {
  let i = 0; const d = st.done, s = d ? sum() : 0, pct = d ? s / st.total * 100 : 0;
  return html`<div class="paper"><div class="pt"><div><b lang="ja" class="${st.g <= 6 ? 'kyo' : ''}">${st.title}</b><br><span class="dim">${st.sub || ''}</span><div lang="ja" style="margin-top:6px">名前　<b>${store.prefs.name || '　　　　　　'}</b></div></div><div class="sc" lang="ja">点数<b>${d ? s : ''}</b><span>／${st.total}</span></div></div>
  ${st.min && !d ? html`<div class="row sp note"><span>時限 ${st.min} 分鐘</span><button data-act="timer">${st.t0 ? html`<span id="clock"></span>` : '開始計時'}</button></div>` : ''}
  ${d ? html`<div class="row" style="gap:18px;margin-bottom:12px">${pct >= 95 ? hanamaru : ''}<div><b class="red kyo" lang="ja" style="font-size:22px">${seigen(pct)}</b><br><span class="note">知識・技能 ${view('知')}　思考・判断・表現 ${view('思')}</span></div></div>` : ''}
  ${st.parts.map(p => html`${p.title ? html`<h3 lang="ja" class="${st.g <= 6 ? 'kyo' : ''}" style="margin:22px 0 6px;font-size:18px;line-height:1.7">${p.title}</h3>` : ''}${p.passage?.length ? html`<div class="psg"><div class="txt h ${kyo(st.g)}" style="--fs:18px" lang="ja">${p.passage.map(l => html`<p>${raw(rb(l, 9).replace(/class="k/g, 'class="'))}</p>`)}</div>${p.src ? html`<p class="note" lang="ja" style="text-align:end;margin:8px 0 0">${p.src}</p>` : ''}</div>` : ''}${p.qs.map(q => qHtml(q, i++))}`)}
  <div class="row" style="margin-top:20px">${d ? html`${cloud.in && /^[xu]-/.test(st.id) && flat().some(q => q.k === 'text') ? html`<a class="btn pri" href="#marking-${st.id}">請老師批改全卷</a>` : ''}<button data-act="redo">再考一次</button>${cloud.in && st.id[0] === 'x' && st.parts.some(p => p.passage?.length) ? html`<a class="btn" href="#narrate-${st.id}">聽試卷的本文</a>` : ''}` : html`<button class="pri" data-act="hand-in">交卷</button><span class="note" id="left">${leftText()}</span>`}</div></div>`;
}
const leftText = () => { const n = flat().filter((q, i) => st.a[i] === undefined || st.a[i] === '').length; return n ? `還有 ${n} 題未答` : '全部答完'; };
const view = v => { let g = 0, m = 0; flat().forEach((q, i) => { if ((q.v || '知') === v) { m += q.p; g += st.got[i]; } }); return m ? `${g}／${m}` : '—'; };
export const marks = () => { const o = { 知: [0, 0], 思: [0, 0] }; flat().forEach((q, i) => { const b = o[q.v] || o.知; b[0] += st.got[i]; b[1] += q.p; }); return o; };
const pts = (q, ck) => { const n = (q.pt || []).length || 1, w = (q.pt || []).map(p => +(p.match(/（(\d+)点）\s*$/)?.[1] || 0)); const useW = w.reduce((a, b) => a + b, 0) === q.p; return Math.round((q.pt || []).reduce((a, _, i) => a + (ck?.[i] ? useW ? w[i] : q.p / n : 0), 0)); };
let draw = () => {};
export const setDraw = f => { draw = f; };
const report = () => onDone?.({ score: sum(), total: st.total, v: marks(), at: Date.now() });
export const quizActs = {
  pick: a => { if (st.done) return; const [i, n] = a.split(':').map(Number); st.a[i] = st.a[i] === n ? undefined : n; (st.tm ||= {})[i] = Date.now(); document.querySelectorAll(`#qq${i} .op`).forEach((b, k) => b.setAttribute('aria-pressed', st.a[i] === k)); $('#left').textContent = leftText(); },
  'hand-in': () => { st.done = true; st.got = {}; flat().forEach((q, i) => { st.got[i] = q.k === 'text' ? 0 : right(q, st.a[i]) ? q.p : 0; }); clearInterval(tick); if (st.t0) st.used = Math.round((Date.now() - st.t0) / 60000); tally({ t: { テスト: [1, Math.round(sum())] } }); report(); draw(); $('#main .paper')?.scrollIntoView({ block: 'start' }); },
  redo: () => { delete live.quiz[st.id]; const { id, title, sub, y, g, total, parts, min } = st; openQuiz({ id, title, sub, y, g, total, parts, min }, onDone); draw(); },
  timer: () => { if (!st.t0) { st.t0 = Date.now(); startTick(); draw(); } },
  'ai-mark': async (a, b) => {
    const i = +a, q = flat()[i], text = st.a[i]; if (!text?.trim()) { st.fb[i] = '你還未寫答案，按「再考一次」再試。'; draw(); return; }
    b.disabled = true; const w = watch('#fb' + i, '老師在看你的答案'), me = st, p = st.parts.find(p => p.qs.includes(q));
    try { const r = await markAnswer({ y: st.y, q: q.q, model: q.a, points: q.pt, full: q.p, text, signal: w.signal, onStep: w.say, src: (p.passage || []).join('\n').replace(/\{([^{}:;]+)[:;][^{}]+\}/g, '$1') }); me.fb[i] = r; me.got[i] = r.score; if (me === st) report(); }
    catch (e) { me.fb[i] = aiError(e); }
    if (me === st) draw();
  },
};
export const quizInput = { ans: (v, a) => { st.a[a] = v; (st.tm ||= {})[a] = Date.now(); const n = $('#n' + a); if (n) n.textContent = `${v.replace(/\s/g, '').length} 字`; const l = $('#left'); if (l) l.textContent = leftText(); } };
export const quizChange = { point: (v, a, el) => { const [i, n] = a.split(':').map(Number); (st.ck[i] ||= [])[n] = el.checked; st.got[i] = pts(flat()[i], st.ck[i]); report(); draw(); } };
function startTick() { clearInterval(tick); tick = setInterval(() => { const c = $('#clock'); if (!c || !st?.t0) return; const s = st.min * 60 - Math.floor((Date.now() - st.t0) / 1000); c.textContent = s >= 0 ? `剩 ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `超時 ${Math.floor(-s / 60)} 分`; }, 500); }
