import { $, html, raw, put, toast, ago } from './dom.js';
import { store, saveItem, saveText, flushNow, tally } from './store.js';
import { book, load, unitFull, unitsOf, live, go } from './live.js';
import { board } from './board.js';
import { body, toolbar, mountText, rb, furiClass, fs, kyo } from './reader.js';
import { openQuiz, paper } from './quiz.js';
import { aiReady, aiError, markAnswer, redPen, talk } from './ai.js';
import { ruby } from './jp.js';
import { say } from './voice.js';
// 一課：本文 → 授業 → 語句 → 測驗 → 宿題
let u = null, m = null, tab = '', part = 0, data = null, turns = [], busy = null, seenZh = new Set();
export const prog = id => store.prog[id] || {};
export const setProg = (id, v) => saveItem('prog', id, { ...store.prog[id], ...v });
export const isDone = id => (prog(id).best ?? -1) >= 60 || !!prog(id).skip;
const TABS = { full: [['text', '本文'], ['class', '授業'], ['words', '語句'], ['test', '測驗'], ['home', '宿題']], koten: [['text', '本文'], ['class', '授業'], ['words', '語句'], ['test', '測驗'], ['home', '宿題']], lesson: [['text', '講義'], ['class', '板書與発問'], ['words', '語句'], ['test', '測驗'], ['home', '宿題']], guide: [['text', '作品案內'], ['class', '授業'], ['words', '語句'], ['test', '測驗'], ['home', '宿題']], write: [['text', '寫作'], ['class', '板書'], ['words', '語句'], ['test', '測驗'], ['home', '宿題']] };
export const unitView = {
  async enter(arg) {
    const [id, want] = arg.split('--');
    if (!book.unit[id]) { go('years'); return; } const same = m?.id === id; m = book.unit[id]; u = await unitFull(id); if (!same) { tab = 'text'; turns = live.drafts['talk-' + id] || []; seenZh = new Set(); part = store.prog['t-' + m.text]?.part || 0; } if (TABS[m.mode].some(t => t[0] === want)) tab = want;
    if (m.mode === 'full') { const t = book.text[m.text]; part = Math.min(part, t.parts.length - 1); data = await load(`texts/${m.text}-${part}.json`); }
    if (!prog(id).on) setProg(id, { on: Date.now() });
    openQuiz({ id: 'u-' + id, title: `${m.title}　テスト`, sub: book.year[m.y].name, y: m.y, g: book.year[m.y].g, total: 100, parts: [{ title: '', qs: u.test }] }, r => setProg(id, { best: Math.max(Math.round(r.score / r.total * 100), prog(id).best || 0), last: Math.round(r.score / r.total * 100), v: r.v, at: r.at }));
  },
  render() {
    const y = book.year[m.y], L = unitsOf(m.y), i = L.findIndex(x => x.id === m.id), e = m.y[0] === 'e' ? 'kyo' : '';
    return html`<div class="band" style="padding-bottom:0"><div class="in"><p style="margin-bottom:8px"><a href="#year-${m.y}">← ${y.name}</a>　<span class="note">${m.when}　${m.kind}${u.hours ? `　約 ${u.hours} ${m.y[0] === 'u' ? '回' : '課時'}` : ''}</span></p>
    <h1 lang="ja" class="${e}">${m.title}</h1>${m.author ? html`<p class="dim" lang="ja" style="margin:6px 0 0">${m.author}</p>` : ''}${tab === 'text' ? html`<p style="margin:12px 0 4px;max-width:46em">${u.lead}</p><p class="note">教科書：<span lang="ja">${m.tb}</span></p>` : ''}
    <div class="tabs" role="tablist">${TABS[m.mode].map(([k, n]) => html`<button role="tab" aria-selected="${tab === k}" data-act="tab" data-arg="${k}">${n}${k === 'test' && prog(m.id).best != null ? `　${prog(m.id).best}` : ''}</button>`)}</div></div></div>
    <div class="band" style="padding-top:14px"><div class="in">${PANE[tab]()}
    <div class="row sp" style="margin-top:36px;border-top:1px solid var(--line);padding-top:16px">${L[i - 1] ? html`<a class="btn" href="#u-${L[i - 1].id}" lang="ja">← ${L[i - 1].title}</a>` : html`<span></span>`}${L[i + 1] ? html`<a class="btn" href="#u-${L[i + 1].id}" lang="ja">${L[i + 1].title} →</a>` : html`<a class="btn" href="#year-${m.y}">回到${y.name}</a>`}</div></div></div>`;
  },
  mount() { if (tab === 'text' && m.mode === 'full') mountText(); },
  leave() { keepAll(); },
};
// 寫下的字（發問的答案、作文）：停手 1.5 秒就自動儲存；離開這一頁、收起或重新整理時馬上存
const seen = {}, jobs = new Map(); let nap;
/** 欄內的文字：未存的草稿優先。同時記下畫面上是哪一版，見 saveText */
const draft = k => { if (live.drafts[k] === undefined) seen[k] = store.notes[k]?.u; return live.drafts[k] ?? store.notes[k]?.text ?? ''; };
function keep(k) { const f = jobs.get(k); jobs.delete(k); f?.(); }
function keepAll() { clearTimeout(nap); for (const k of [...jobs.keys()]) keep(k); }
function soon(k, text, more) { live.drafts[k] = text; jobs.set(k, () => { if (text.trim() || store.notes[k]) seen[k] = saveText(k, text, more, seen[k]); if (live.drafts[k] === text) delete live.drafts[k]; }); clearTimeout(nap); nap = setTimeout(keepAll, 1500); }
const bye = () => { if (jobs.size) { keepAll(); flushNow(); } }; addEventListener('pagehide', bye); document.addEventListener('visibilitychange', () => { if (document.hidden) bye(); });
/** 兩部裝置同時改過同一篇時，另外的一份 */
const older = n => n?.old?.length ? html`<details style="margin-top:12px"><summary>其他裝置或較早的版本（${n.old.length}）</summary>${[...n.old].reverse().map(x => html`<p class="note" style="margin:10px 0 2px">${x.at ? ago(x.at) : ''}</p><p lang="ja" style="white-space:pre-wrap;margin:0">${x.text}</p>`)}</details>` : '';
const g = () => book.year[m.y].g;
const PANE = {
  text: () => m.mode === 'full' ? full() : m.mode === 'koten' ? koten() : m.mode === 'lesson' ? lesson() : m.mode === 'guide' ? guide() : write(),
  class: () => html`<div class="cols"><section><h2>今日のめあて</h2><p lang="ja" class="${kyo(g())}" style="font-size:20px;font-weight:600">${u.meate.ja}</p><p class="dim">${u.meate.zh}</p><h3 style="margin-top:18px">學完這一課要做到</h3><ol style="padding-inline-start:22px;margin:6px 0">${u.points.map(p => html`<li>${p}</li>`)}</ol></section>
    <section><h2>這幾堂課怎樣上</h2>${u.flow.map(f => html`<div style="padding:7px 0;border-bottom:1px solid var(--line)"><b lang="ja">${f.t}</b>　<span lang="ja">${f.ja}</span><div class="note">${f.zh}</div></div>`)}</section></div>
    <h2 style="margin-top:28px">黑板上寫了甚麼</h2>${board(u.board)}
    ${u.qs?.length ? html`<h2 style="margin-top:32px">老師的発問</h2><p class="note">先自己想一想，用日文說出來或寫下來，再看模範答案。</p>${u.qs.map((q, i) => { const k = `${m.id}-q${i}`, v = draft(k); return html`<div class="q"><div class="qq ${kyo(g())}" lang="ja">${q.q} <span class="tag" lang="zh-Hant-HK">${q.lv === '発展' ? '進階' : '基本'}</span></div><p class="dim">${q.z}</p><label class="sr" for="d-${k}">我的答案</label><textarea id="d-${k}" lang="ja" rows="2" data-input="draft" data-arg="${k}" placeholder="わたしの考え">${v}</textarea>${older(store.notes[k])}<div class="row" style="margin-top:8px"><button data-act="open-a" data-arg="${i}" aria-expanded="${seenZh.has('a' + i)}">${seenZh.has('a' + i) ? '收起答案' : '看模範答案'}</button><button class="ai" data-act="ask-q" data-arg="${i}">請老師看我的答案</button></div>${seenZh.has('a' + i) ? html`<div class="ans"><p lang="ja" class="${kyo(g())}">${q.a}</p><p>${q.e}</p></div>` : ''}<div id="qa${i}"></div></div>`; })}` : ''}
    <h2 style="margin-top:32px">課外知識</h2><div class="cols">${u.notes.map(n => html`<section class="fact"><h3>${n.t}</h3><p>${n.b}</p></section>`)}</div>
    <section class="ai" style="margin-top:32px"><h2>${m.y[0] === 'u' ? '研究室：問教授' : '下課後問老師'}</h2><div class="chat" id="chat">${turns.map(t => html`<div class="${t.me ? 'me' : 'cl'}">${t.t}</div>`)}</div><label class="sr" for="ask">問題</label><textarea id="ask" rows="2" data-input="draft" data-arg="ask-${m.id}" placeholder="用中文或日文問都可以">${live.drafts['ask-' + m.id] || ''}</textarea><button data-act="ask" style="margin-top:8px">發問</button></section>`,
  words: () => html`<div class="row sp"><p class="dim" style="margin:0">本課語句 ${u.words.length} 個。</p><div class="row"><button class="${prog(m.id).w ? '' : 'pri'}" data-act="add-words">${prog(m.id).w ? '✓ 已加入溫習' : '整課加入溫習'}</button></div></div>
    <table class="stack" style="margin-top:12px"><thead><tr><th>詞</th><th>中文</th><th>英文</th><th>韓文</th></tr></thead><tbody>${u.words.map((w, i) => html`<tr><td style="min-width:130px"><button class="quiet" style="padding:0;min-height:0;font-size:23px;line-height:1.9;color:inherit" lang="ja" data-act="word" data-arg="${i}">${ruby(w.w, w.r)}</button></td><td><b>${w.zh}</b>${w.n ? html`<div class="note">${w.n}</div>` : ''}</td><td lang="en">${w.en}</td><td lang="ko">${w.ko}</td></tr>`)}</tbody></table>`,
  test: () => html`<div style="max-width:820px">${paper()}</div>`,
  home: () => html`${u.home.map((h, i) => { const d = prog(m.id).home?.[i]; return html`<div class="q" style="display:grid;grid-template-columns:1fr auto;gap:4px 16px"><div><span class="tag f" lang="ja">${h.k}</span> <span lang="ja" class="${kyo(g())}" style="font-size:18px;font-weight:600">${h.ja}</span><p class="dim" style="margin:6px 0 0">${h.zh}</p></div><button data-act="did" data-arg="${i}" aria-pressed="${!!d}">${d ? '✓ 做完了' : '我做完了'}</button></div>`; })}
    ${m.y[0] !== 'u' ? html`<h2 style="margin-top:28px">音読カード</h2><p class="dim">日本小學生每晚朗讀課文，由家人簽名。讀完一次按一下，今天的日期就會蓋上印。</p><div class="row"><button class="pri" data-act="ondoku">今天讀了一次</button><button class="quiet" data-act="tab" data-arg="text">去本文朗讀</button></div><div class="row" lang="ja" style="margin-top:12px;gap:10px">${(prog(m.id).ondoku || []).slice(-14).map(d => html`<span class="kyo" style="border:2px solid var(--red);color:var(--red);border-radius:50%;width:58px;height:58px;display:grid;place-items:center;font-size:14px">${new Date(d).getMonth() + 1}/${new Date(d).getDate()}</span>`)}</div>` : ''}`,
};
function full() {
  const t = book.text[m.text], P = t.parts;
  return html`${toolbar(m.text, P.length > 1 ? html`<label class="sr" for="part">章節</label><select id="part" data-change="part">${P.map((p, i) => html`<option value="${i}" ${raw(i === part ? 'selected' : '')}>${i + 1}／${P.length}${p[0] ? `　${p[0]}` : ''}</option>`)}</select>` : '')}
  <p class="note">點任何一個字就能查讀音和中英韓解釋。紅色底線是本課語句。${t.g !== g() ? '' : ''}</p>${body(data, { id: m.text, part, title: m.title, g: g(), y: m.y, words: u.words })}
  <div class="row sp" style="margin-top:12px">${part > 0 ? html`<button data-act="part" data-arg="${part - 1}">上一節</button>` : html`<span></span>`}${part < P.length - 1 ? html`<button class="pri" data-act="part" data-arg="${part + 1}">下一節</button>` : html`<button class="pri" data-act="tab" data-arg="class">讀完了，上課</button>`}</div>${credit(t)}`;
}
export const credit = t => !t.base ? html`<p class="note" style="margin-top:14px">全文 ${t.n.toLocaleString()} 字。這是為本 app 新寫的練習文章，不是名家作品。</p>` : html`<p class="note" style="margin-top:14px">全文 ${t.n.toLocaleString()} 字。底本：<span lang="ja">${t.base}</span>。<span lang="ja">${t.by}</span>。${t.card ? html`<a href="${t.card}" target="_blank" rel="noopener">青空文庫圖書卡</a>` : ''}</p>`;
let lineNo = 0;
function koten() {
  lineNo = 0; const V = store.prefs.vert;
  return html`${toolbar('')}${u.text.map((t, i) => html`<section style="margin:8px 0 34px"><h2 lang="ja">${t.t}</h2>${t.kanbun ? html`<div class="kan" lang="zh-Hant">${t.kanbun.split('\n').map(l => html`<div>${l}</div>`)}</div><p class="note">上面是漢文原文（白文）。日本學生不是用中文讀，而是按「訓読」規則改成下面的日文語序朗讀。</p>` : ''}
    <div class="txt ${V ? 'v' : 'h'} ${kyo(g())} ${furiClass(store.prefs.furi === 'grade' ? 'all' : store.prefs.furi)}" style="${fs()}${V ? ';height:auto;max-height:min(68vh,600px)' : ''}" lang="ja" ${i ? '' : raw('id="ktxt"')}>${t.ja.map((l, k) => html`<p><span data-l="${lineNo++}" data-say="${t.yomi[k] || ''}">${raw(rb(l, 0) || '　')}</span></p>`)}</div>
    <div class="row" style="margin-top:8px"><button data-act="open-a" data-arg="g${i}">${seenZh.has('ag' + i) ? '收起現代語譯' : '看現代語譯與中譯'}</button><button data-act="open-a" data-arg="y${i}">${seenZh.has('ay' + i) ? '收起讀法' : '看讀法（現代發音）'}</button></div>
    ${seenZh.has('ay' + i) ? html`<div class="ans" lang="ja" style="font-family:var(--kyo);font-size:18px">${t.yomi.map(l => html`<div>${l}</div>`)}</div>` : ''}
    ${seenZh.has('ag' + i) ? html`<div class="ans"><p lang="ja">${t.gendai}</p><p>${t.zh}</p></div>` : ''}
    ${t.notes?.length ? html`<details open><summary>語注</summary><dl class="dl">${t.notes.map(n => html`<dt lang="ja" style="color:var(--ink);font-size:18px">${ruby(n.w, n.r)}</dt><dd><span lang="ja">${n.m}</span><br><span class="dim">${n.zh}</span></dd>`)}</dl></details>` : ''}<p class="note" lang="ja">${t.src}</p></section>`)}
  <button class="pri" data-act="tab" data-arg="class">讀完了，上課</button>`;
}
function lesson() { return html`${u.lesson.map((s, i) => html`<section style="max-width:820px;margin-bottom:34px"><h2><span lang="ja" class="${kyo(g())}">${s.h}</span>　<span class="dim" style="font-size:16px;font-weight:400">${s.z}</span></h2>${s.b.split('\n').filter(Boolean).map(p => html`<p>${p}</p>`)}${s.table ? html`<div class="scroll"><table><thead><tr>${s.table.head.map(h => html`<th lang="ja">${h}</th>`)}</tr></thead><tbody>${s.table.rows.map(r => html`<tr>${r.map(c => html`<td lang="ja">${c}</td>`)}</tr>`)}</tbody></table></div>` : ''}${s.ex?.length ? html`<div class="ans">${s.ex.map(([j, z]) => html`<p><button class="quiet vo" style="min-height:30px;padding:0 6px" data-act="say-x" data-arg="${j}" aria-label="朗讀例句">♪</button><span lang="ja" class="txt ${kyo(g())}" style="font-size:18px;line-height:1.8">${j}</span><br><span class="dim">${z}</span></p>`)}</div>` : ''}</section>`)}<button class="pri" data-act="tab" data-arg="class">看板書和老師的発問</button>`; }
const LV = n => `難度 ${'●'.repeat(n)}${'○'.repeat(5 - n)}`;
function guide() {
  const G = u.guide || {};
  return html`<div class="ans" style="margin-bottom:22px"><b>這一課沒有原文。</b>${u.works ? '這些作品' : '這篇作品'}仍受著作權保護，不能把全文放在這裏。下面是我們自己寫的介紹和讀法；手上有書或電子書的話，可以把段落貼到<a href="#paste">貼文讀解</a>，一樣可以點字查讀音和解釋。</div>
  ${G.plot ? html`<section style="max-width:820px"><h2>內容</h2><p>${G.plot}</p></section>` : ''}
  ${u.works ? html`<div>${u.works.map(w => html`<section class="q"><div class="row sp"><h3 lang="ja" style="font-size:21px">${w.t}</h3><span class="note">${LV(w.lv)}</span></div><p class="note" lang="ja">${w.a}　${w.y}　${w.p}</p><p>${w.b}</p><p><b>看點</b>　${w.s}</p>${w.u ? html`<a href="${w.u}" target="_blank" rel="noopener">官方頁面</a>` : ''}</section>`)}</div>` : ''}
  <div class="cols" style="margin-top:20px"><section><h2>文體與難度</h2><p>${G.style}</p></section><section><h2>怎樣讀</h2><p>${G.next}</p>${G.where?.length ? html`<h3 style="margin-top:14px">哪裏可以讀到</h3><ul style="padding-inline-start:20px;margin:6px 0">${G.where.map(w => html`<li lang="ja">${w.u ? html`<a href="${w.u}" target="_blank" rel="noopener">${w.n}</a>` : w.n}</li>`)}</ul>` : ''}</section></div>
  <button class="pri" data-act="tab" data-arg="class" style="margin-top:16px">上課</button>`;
}
function write() {
  const w = u.write, k = 'w-' + m.id, n = store.notes[k], v = draft(k), f = n?.fb;
  return html`<div class="cols"><section><h2>課題</h2><p lang="ja" class="${kyo(g())}" style="font-size:19px;font-weight:600">${w.task}</p><p class="dim">${w.taskZh}</p><p class="note">${w.form}　${w.min}〜${w.max} 字</p><h3 style="margin-top:16px">寫之前</h3><ol style="padding-inline-start:22px;margin:6px 0">${w.plan.map(p => html`<li>${p}</li>`)}</ol></section>
  <section><h2>可以用的句型</h2><dl class="dl" style="grid-template-columns:minmax(0,1fr)">${w.phrases.map(([j, z]) => html`<div><span lang="ja" style="font-weight:600">${j}</span><br><span class="dim">${z}</span></div>`)}</dl></section></div>
  <h2 style="margin-top:26px">原稿用紙</h2><label class="sr" for="w-${m.id}">作文</label><textarea id="w-${m.id}" class="genko" lang="ja" data-input="essay" data-arg="${k}" spellcheck="false">${v}</textarea><p class="note"><span id="cnt">${[...v.replace(/\n/g, '')].length}</span> 字<span class="dim">　寫完會自動儲存</span></p>
  <div class="row"><button data-act="save-essay">儲存</button><button class="pri ai" data-act="red-pen">請老師批改</button></div><p id="pen" class="note"></p>${f ? pen(v, f) : ''}${older(n)}
  <details style="margin-top:22px"><summary>看範文</summary><div class="psg txt h ${kyo(g())}" style="--fs:18px" lang="ja">${w.model.split('\n').map(p => html`<p>${p}</p>`)}</div><p>${w.modelZh}</p></details>
  <details><summary>評分準則</summary><table class="stack"><tbody>${w.rubric.map(([a, b]) => html`<tr><td lang="ja"><b>${a}</b></td><td>${b}</td></tr>`)}</tbody></table></details>`;
}
function pen(text, f) {
  let o = [], i = 0; for (const e of f.edits) { const at = text.indexOf(e.from, i); if (at < 0 || !e.from) continue; o.push(html`${text.slice(i, at)}<s style="text-decoration-color:var(--red);text-decoration-thickness:2px">${e.from}</s><b class="red">${e.to}</b>`); i = at + e.from.length; } o.push(html`${text.slice(i)}`);
  return html`<div class="paper" style="margin-top:14px"><div class="row sp"><b class="red" style="font:600 44px 'Klee One',var(--kyo)">${f.grade}</b><span class="grow">${f.sum}</span></div><div lang="ja" class="${kyo(g())}" style="font-size:18px;line-height:2.1;white-space:pre-wrap;margin:10px 0">${o}</div>${f.edits.length ? html`<ul style="padding-inline-start:20px">${f.edits.map(e => html`<li><span lang="ja">「${e.from}」→「${e.to}」</span>　${e.why}</li>`)}</ul>` : ''}${f.rubric.map(r => html`<p style="margin:4px 0"><b lang="ja">${r.k}</b>　<b class="red">${r.g}</b>　${r.why}</p>`)}<p lang="ja" class="red kyo" style="font-size:20px;margin-top:12px">${f.comment}</p>${f.better ? html`<details><summary>老師改寫的一段</summary><p lang="ja">${f.better}</p></details>` : ''}</div>`;
}
const redraw = () => unitView.draw();
export const unitActs = {
  tab: a => { tab = a; redraw(); const t = $('.tabs'); if (t && t.getBoundingClientRect().top < 60) scrollTo({ top: t.offsetTop - 60 }); if (a === 'test' || a === 'class') setProg(m.id, { [a === 'class' ? 'cls' : 'tst']: 1 }); },
  part: async a => { part = +a; data = await load(`texts/${m.text}-${part}.json`); redraw(); $('#txt')?.scrollIntoView({ block: 'start' }); },
  'open-a': a => { const k = 'a' + a; seenZh.has(k) ? seenZh.delete(k) : seenZh.add(k); redraw(); },
  'add-words': () => { const on = !prog(m.id).w; setProg(m.id, { w: on ? 1 : 0 }); toast(on ? `${u.words.length} 個詞已加入溫習` : '已由溫習移除'); redraw(); },
  word: async (a) => { const w = u.words[+a]; const { openWord } = await import('./sheet.js'); openWord({ ...w, pos: '', tail: '', title: m.title, y: m.y, ctx: '' }); },
  did: a => { const h = { ...prog(m.id).home }; if (h[a]) delete h[a]; else { h[a] = Date.now(); tally({ t: { 宿題: [1, 0] } }); } setProg(m.id, { home: h }); redraw(); },
  ondoku: () => { setProg(m.id, { ondoku: [...(prog(m.id).ondoku || []), Date.now()].slice(-60) }); tally({ t: { 音読: [1, 0] } }); redraw(); },
  'ask-q': async (a, b) => {
    const q = u.qs[+a], k = `${m.id}-q${a}`, text = live.drafts[k] || store.notes[k]?.text || '', out = $('#qa' + a); if (!text.trim()) { toast('先寫下你的答案'); return; } b.disabled = true; put(out, html`<div class="ans"><p class="think">老師在看</p></div>`);
    try { const r = await markAnswer({ y: m.y, q: q.q, model: q.a, points: [q.e], full: 10, text, src: '' }); put(out, html`<div class="ans"><p><b class="red">${r.score}／10</b>　${r.sum}</p>${r.good ? html`<p>${r.good}</p>` : ''}${r.fix ? html`<p>${r.fix}</p>` : ''}${r.better ? html`<p lang="ja">${r.better}</p>` : ''}</div>`); } catch (e) { put(out, html`<p class="note">${aiError(e)}</p>`); } b.disabled = false;
  },
  ask: async (_, b) => {
    const el = $('#ask'), t = el.value.trim(); if (!t || busy) return; const me = m.id; turns.push({ me: true, t }); el.value = ''; delete live.drafts['ask-' + me]; const c = $('#chat'); put(c, turns.map(x => html`<div class="${x.me ? 'me' : 'cl'}">${x.t}</div>`).join('') + '<div class="cl think">想一想</div>'); const last = c.lastElementChild; busy = true; b.disabled = true;
    try { const r = await talk({ y: m.y, unit: { ...m, meate: u.meate }, role: ROLE[m.id], turns, onText: ({ text }) => { last.classList.remove('think'); last.textContent = text; } }); turns.push({ me: false, t: r }); last.classList.remove('think'); last.textContent = r; live.drafts['talk-' + me] = turns; } catch (e) { last.classList.remove('think'); last.textContent = aiError(e); turns.pop(); el.value = t; } busy = null; b.disabled = false;
  },
  'save-essay': () => { const k = 'w-' + m.id; soon(k, $('#' + k).value, { title: m.title, y: m.y }); keep(k); toast('已儲存'); },
  'red-pen': async (_, b) => {
    const k = 'w-' + m.id, text = $('#' + k).value; if (text.trim().length < 20) { toast('再多寫幾句'); return; } unitActs['save-essay'](); b.disabled = true; $('#pen').textContent = '老師正在用紅筆批改，約需半分鐘…'; const id = m.id;
    try { const f = await redPen({ y: m.y, task: `${u.write.task}（${u.write.form}，${u.write.min}〜${u.write.max}字）`, rubric: u.write.rubric, text }), was = store.notes[k]?.u; saveItem('notes', k, { ...store.notes[k], fb: f }); if (seen[k] === was) seen[k] = store.notes[k].u; tally({ t: { 作文: [1, text.length] } }); if (m.id === id) redraw(); } catch (e) { if ($('#pen')) $('#pen').textContent = aiError(e); b.disabled = false; }
  },
};
const ROLE = { 'u4-koto': '你是卒業論文口頭試問的主查。請用日文逐條提問（研究目的、先行研究、方法、本文根據、限界、今後の課題），每次只問一條，學生答完先用一句日文評價，再用一句中文指出不足，然後問下一條。學生若未說明論文題目，先請他說。' };
export const unitInput = { draft: (v, a) => { /-q\d+$/.test(a) ? soon(a, v) : live.drafts[a] = v; }, essay: (v, a) => { soon(a, v, { title: m.title, y: m.y }); const c = $('#cnt'); if (c) c.textContent = [...v.replace(/\n/g, '')].length; } };
export const unitChange = { part: v => unitActs.part(v) };
