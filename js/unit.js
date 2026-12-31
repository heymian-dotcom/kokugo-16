import { $, html, raw, toast, ago, uid } from './dom.js';
import { store, saveItem, saveText, flushNow, tally, setPrefs } from './store.js';
import { book, load, unitFull, unitsOf, live, go } from './live.js';
import { board } from './board.js';
import { body, toolbar, showLine, rb, furiClass, fs, kyo, askHtml } from './reader.js';
import { openQuiz, paper } from './quiz.js';
import { aiError, redPen, seeAnswer, seeYaku } from './ai.js';
import { askView } from './ask-box.js';
import { watch } from './ai-ui.js';
import { penHtml, seeHtml, seeNote } from './markview.js';
import { cloud, onCloud } from './cloud.js';
import { ruby } from './jp.js';
// 一課：課文 → 日本課堂怎樣教 → 語句。測驗和宿題平時收起（prefs.drill）
let u = null, m = null, tab = '', part = 0, data = null, jump = null, seenZh = new Set();
export const prog = id => store.prog[id] || {};
export const setProg = (id, v) => saveItem('prog', id, { ...store.prog[id], ...v });
/** 讀完了：每一節都讀到尾，或者按過「讀完了」；以前測驗合格的照樣算 */
export const isDone = id => { const p = prog(id), u = book.unit[id], t = u?.mode === 'full' && book.text[u.text], r = t && store.prog['t-' + t.id]?.read; return !!p.rd || !!p.skip || (p.best ?? -1) >= 60 || !!r && t.parts.every((_, i) => r[i]); };
/** 最近上過的課，新的在前；一課也未上過，就是這個學年的第一課。f：只要哪一種課 */
export const recentUnits = (f = () => true) => { const L = Object.entries(store.prog).filter(([k, v]) => book.unit[k] && v.on && f(book.unit[k])).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).map(([k]) => book.unit[k]); return L.length ? L : unitsOf(store.prefs.year).filter(f).slice(0, 1); };
const TABS = Object.fromEntries(Object.entries({ full: ['課文', '日本課堂'], koten: ['課文', '日本課堂'], lesson: ['講義', '板書與發問'], guide: ['作品案內', '日本課堂'], write: ['寫作', '板書'] }).map(([m, [a, b]]) => [m, [['text', a], ['class', b], ['words', '語句'], ['test', '測驗'], ['home', '宿題']]]));
/** 習題平時收起：測驗和宿題兩頁要打開習題，或者由連結直接去到，才會出現 */
const drill = () => !!store.prefs.drill, tabs = () => TABS[m.mode].filter(([k]) => drill() || k === tab || (k !== 'test' && k !== 'home'));
export const unitView = {
  async enter(arg) {
    const [id, want, at] = arg.split('--'); jump = at ?? null;
    if (!book.unit[id]) { go('years'); return; } const same = m?.id === id; m = book.unit[id]; u = await unitFull(id); if (!same) { tab = 'text'; seenZh = new Set(); part = store.prog['t-' + m.text]?.part || 0; } if (TABS[m.mode].some(t => t[0] === want)) tab = want; else if (!drill() && (tab === 'test' || tab === 'home')) tab = 'text'; // 習題收起時，不會留在測驗頁
    if (m.mode === 'full') { const t = book.text[m.text]; part = Math.min(part, t.parts.length - 1); data = await load(`texts/${m.text}-${part}.json`); }
    if (!prog(id).on) setProg(id, { on: Date.now() });
    openQuiz({ id: 'u-' + id, title: `${m.title}　テスト`, sub: book.year[m.y].name, y: m.y, g: book.year[m.y].g, total: 100, parts: [{ title: '', qs: u.test }] }, r => setProg(id, { best: Math.max(Math.round(r.score / r.total * 100), prog(id).best || 0), last: Math.round(r.score / r.total * 100), v: r.v, at: r.at }));
  },
  render() {
    const y = book.year[m.y], L = unitsOf(m.y), i = L.findIndex(x => x.id === m.id), e = m.y[0] === 'e' ? 'kyo' : '';
    return html`<div class="band" style="padding-bottom:0"><div class="in"><p style="margin-bottom:8px"><a href="#year-${m.y}">← ${y.name}</a>　<span class="note">${m.when}　${m.kind}${u.hours ? `　約 ${u.hours} ${m.y[0] === 'u' ? '回' : '課時'}` : ''}</span></p>
    <h1 lang="ja" class="${e}">${m.title}</h1>${m.author ? html`<p class="dim" lang="ja" style="margin:6px 0 0">${m.author}</p>` : ''}${tab === 'text' ? html`<p style="margin:12px 0 4px;max-width:46em">${u.lead}</p><p class="note">教科書：<span lang="ja">${m.tb}</span></p>` : ''}
    <div class="tabs" role="tablist">${tabs().map(([k, n]) => html`<button role="tab" aria-selected="${tab === k}" data-act="tab" data-arg="${k}">${n}${k === 'test' && prog(m.id).best != null ? `　${prog(m.id).best}` : ''}</button>`)}</div></div></div>
    <div class="band" style="padding-top:14px"><div class="in">${tab === 'text' && m.mode === 'guide' ? companions() : ''}${PANE[tab]()}
    ${tab === 'text' && m.mode !== 'guide' ? companions() : ''}
    <div class="row sp" style="margin-top:36px;border-top:1px solid var(--line);padding-top:16px">${L[i - 1] ? html`<a class="btn" href="#u-${L[i - 1].id}" lang="ja">← ${L[i - 1].title}</a>` : html`<span></span>`}${L[i + 1] ? html`<a class="btn" href="#u-${L[i + 1].id}" lang="ja">${L[i + 1].title} →</a>` : html`<a class="btn" href="#year-${m.y}">回到${y.name}</a>`}</div></div></div>`;
  },
  mount() { if (tab !== 'text') return; if (jump != null) { showLine(jump); jump = null; } },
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
// —— 老師怎樣回應一句答案（発問、一句話寫下這一節）：不打分數，追問一次，可以接着答 ——
const said = new Map(); // 編號 → {id, log:[{text, r}], next 接着答的草稿}；離開再回來仍在，重新整理就在批改記錄裏看
onCloud(() => { if (!cloud.in) said.clear(); });
const replyHtml = k => { const S = said.get(k), n = S?.log.length; return html`<div id="re-${k}">${n ? html`<div class="ans">${S.log.map((x, i) => html`${i ? html`<p style="border-top:1px solid var(--line);padding-top:12px"><b>你接着答</b>　<span lang="ja">${x.text}</span></p>` : ''}${seeHtml(x.r)}`)}${n < 2 && S.log[0].r.ask && !S.log[0].r.items ? html`<label class="sr" for="nx-${k}">接着答</label><textarea id="nx-${k}" lang="ja" rows="2" data-input="see-next" data-arg="${k}" placeholder="回到本文再看一次，用日文接着答">${S.next || ''}</textarea><button data-act="see-again" data-arg="${k}" style="margin:8px 0">接着答</button>` : ''}${seeNote()}</div>` : ''}</div>`; };
/** 送去給老師看。o：seeAnswer 的參數（不用 past）；paint：重畫這一頁 */
async function see(k, text, o, b, paint) {
  if (b) b.disabled = true; const old = said.get(k), again = !!o.past, w = watch(`#re-${k}`, '老師在看你的答案');
  try { const id = again ? old.id : uid(), r = await (o.kind === 'yaku' ? seeYaku : seeAnswer)({ ...o, id, text, signal: w.signal, onStep: w.say }); said.set(k, { id, o: { ...o, past: undefined }, log: [...(again ? old.log : []), { text, r }], next: '' }); paint(); } catch (e) { const t = aiError(e); if (old) { paint(); if (t) toast(t); } else w.fail(t); } if (b?.isConnected) b.disabled = false;
}
/** 本文末：用自己的一句日文寫下這一節（只有原書的課文，練習文章不用） */
export const lineBox = (t, part) => { if (!cloud.in || !drill() || !t.base) return ''; const k = `s-${t.id}-${part}`; return html`<section style="margin-top:22px;max-width:760px"><label for="d-${k}"><b lang="ja">この節を一文で</b>　<span class="dim">用自己的日文，一句話寫下這一節。</span></label><textarea id="d-${k}" lang="ja" rows="2" data-input="draft" data-arg="${k}" style="margin-top:8px">${draft(k)}</textarea><button data-act="see-line" data-arg="${t.id}--${part}" style="margin-top:8px">請老師看</button>${replyHtml(k)}</section>`; };
/** 打開習題之後：每條発問有自己的答題框 */
const answers = () => html`<p class="note">先自己想一想，用日文說出來或寫下來，再看模範答案。${cloud.in ? html`想開聲答，就<a href="#live-${m.id}--jugyo">由老師逐條問你</a>。` : ''}</p>${u.qs.map((q, i) => { const k = `${m.id}-q${i}`, v = draft(k); return html`<div class="q"><div class="qq ${kyo(g())}" lang="ja">${q.q} <span class="tag" lang="zh-Hant-HK">${q.lv === '発展' ? '進階' : '基本'}</span></div><p class="dim">${q.z}</p><label class="sr" for="d-${k}">我的答案</label><textarea id="d-${k}" lang="ja" rows="2" data-input="draft" data-arg="${k}" placeholder="わたしの考え">${v}</textarea>${older(store.notes[k])}<div class="row" style="margin-top:8px"><button data-act="open-a" data-arg="${i}" aria-expanded="${seenZh.has('a' + i)}">${seenZh.has('a' + i) ? '收起答案' : '看模範答案'}</button><button class="ai" data-act="ask-q" data-arg="${i}">請老師看我的答案</button></div>${seenZh.has('a' + i) ? html`<div class="ans"><p lang="ja" class="${kyo(g())}">${q.a}</p><p>${q.e}</p></div>` : ''}${replyHtml(k)}</div>`; })}`;
const PANE = {
  text: () => m.mode === 'full' ? full() : m.mode === 'koten' ? koten() : m.mode === 'lesson' ? lesson() : m.mode === 'guide' ? guide() : write(),
  class: () => html`${cloud.in && drill() ? html`<p class="row" style="margin:0 0 20px">${m.id === 'u4-koto' ? html`<a class="btn pri" href="#live-${m.id}--shimon">開聲做口頭試問</a>` : html`<a class="btn pri" href="#live-${m.id}">和老師開聲上這一課</a>`}<a class="btn" href="#narrate-u-${m.id}">聽板書和発問</a></p>` : ''}<div class="cols"><section><h2>這一課想學生學到甚麼</h2><p lang="ja" class="${kyo(g())}" style="font-size:20px;font-weight:600">${u.meate.ja}</p><p class="dim">${u.meate.zh}</p><ol style="padding-inline-start:22px;margin:6px 0">${u.points.map(p => html`<li>${p}</li>`)}</ol><p class="note">日文那一句叫<span lang="ja">「めあて」</span>，老師一開堂就寫在黑板上。</p></section>
    <section><h2>這幾堂課怎樣上</h2>${u.flow.map(f => html`<div style="padding:7px 0;border-bottom:1px solid var(--line)"><b lang="ja">${f.t}</b>　<span lang="ja">${f.ja}</span><div class="note">${f.zh}</div></div>`)}</section></div>
    <h2 style="margin-top:28px">黑板上寫了甚麼</h2>${board(u.board)}
    ${u.qs?.length ? html`<h2 style="margin-top:32px">老師問甚麼，學生怎樣答</h2>${drill() ? answers() : html`${m.mode === 'full' ? html`<p class="note">課文裏的紅色<span lang="ja">「問」</span>就是老師停下來問這些問題的地方。</p>` : ''}${u.qs.map(q => html`<div class="q">${askHtml(q, g(), true)}</div>`)}`}` : ''}
    <h2 style="margin-top:32px">讀懂這一課的背景</h2><div class="cols">${u.notes.map(n => html`<section class="fact"><h3>${n.t}</h3><p>${n.b}</p></section>`)}</div>
    ${!drill() && u.home?.length ? html`<h2 style="margin-top:32px">放學之後，學生要做甚麼</h2>${u.home.map(h => html`<div style="padding:9px 0;border-bottom:1px solid var(--line)"><span class="tag" lang="ja">${h.k}</span> <span lang="ja" class="${kyo(g())}" style="font-size:18px;font-weight:600">${h.ja}</span><p class="dim" style="margin:4px 0 0">${h.zh}</p></div>`)}` : ''}
    ${cloud.in && drill() && m.y[0] === 'u' ? html`<h2 style="margin-top:32px">ゼミ</h2><p>發表你的讀法，兩個同學和教授輪流質疑，最後評分。</p><a class="btn" href="#seminar-${m.id}">去發表</a>` : ''}
    <section class="ai" style="margin-top:32px"><h2>${drill() ? m.y[0] === 'u' ? '研究室：問教授' : '下課後問老師' : '想多知一點，問老師'}</h2>${askView({ key: m.id, turns: live.drafts['talk-' + m.id] ||= [], draw: redraw, ask: () => ({ y: m.y, unit: { ...m, meate: u.meate } }) })}${cloud.in && !drill() ? html`<p class="row" style="margin-top:14px"><a class="btn" href="#live-${m.id}">和老師開聲傾這一課</a><a class="btn" href="#narrate-u-${m.id}">聽板書和発問</a></p>` : ''}</section>
    <p class="row note" style="margin-top:32px">${drill() ? html`<button class="quiet" data-act="drill-mode" data-arg="0">收起全部習題，只讀課文</button>` : html`<span>想自己動手？這一課另有 ${u.test.length} 題測驗、答題框和宿題。</span><button data-act="drill-mode" data-arg="1">打開習題</button>`}</p>`,
  words: () => html`<div class="row sp"><p class="dim" style="margin:0">本課語句 ${u.words.length} 個。</p><div class="row"><button class="${prog(m.id).w || !drill() ? '' : 'pri'}" data-act="add-words">${prog(m.id).w ? '✓ 已加入溫習' : '整課加入溫習'}</button>${cloud.in && drill() ? html`<a class="btn" href="#drill-${m.id}">用這一課出十題</a>` : ''}</div></div>
    <table class="stack" style="margin-top:12px"><thead><tr><th>詞</th><th>中文</th><th>英文</th><th>韓文</th></tr></thead><tbody>${u.words.map((w, i) => html`<tr><td style="min-width:130px"><button class="quiet" style="padding:0;min-height:0;font-size:23px;line-height:1.9;color:inherit" lang="ja" data-act="word" data-arg="${i}">${ruby(w.w, w.r)}</button></td><td><b>${w.zh}</b>${w.n ? html`<div class="note">${w.n}</div>` : ''}</td><td lang="en">${w.en}</td><td lang="ko">${w.ko}</td></tr>`)}</tbody></table>`,
  test: () => html`<div style="max-width:820px">${paper()}</div>`,
  home: () => html`${u.home.map((h, i) => { const d = prog(m.id).home?.[i]; return html`<div class="q" style="display:grid;grid-template-columns:1fr auto;gap:4px 16px"><div><span class="tag f" lang="ja">${h.k}</span> <span lang="ja" class="${kyo(g())}" style="font-size:18px;font-weight:600">${h.ja}</span><p class="dim" style="margin:6px 0 0">${h.zh}</p></div><button data-act="did" data-arg="${i}" aria-pressed="${!!d}">${d ? '✓ 做完了' : '我做完了'}</button></div>`; })}
    ${m.y[0] !== 'u' ? html`<h2 style="margin-top:28px">音読カード</h2><p class="dim">日本小學生每晚朗讀課文，由家人簽名。讀完一次按一下，今天的日期就會蓋上印。</p><div class="row"><button class="pri" data-act="ondoku">今天讀了一次</button>${cloud.in && m.mode !== 'guide' ? html`<a class="btn" href="#coach-${m.id}">讀給老師聽</a>` : html`<button class="quiet" data-act="tab" data-arg="text">去本文朗讀</button>`}</div><div class="row" lang="ja" style="margin-top:12px;gap:10px">${(prog(m.id).ondoku || []).slice(-14).map(d => html`<span class="kyo" style="border:2px solid var(--red);color:var(--red);border-radius:50%;width:58px;height:58px;display:grid;place-items:center;font-size:14px">${new Date(d).getMonth() + 1}/${new Date(d).getDate()}</span>`)}</div>` : ''}`,
};
const finish = t => html`<button class="pri" data-act="finish">${t}</button>`;
/** 要讀完全篇才問得到的発問，放在最後一節之後 */
const afterAll = () => { const L = store.prefs.asks ? u.qs.filter(q => !q.at) : []; return L.length ? html`<aside class="companion"><b>讀完全篇，老師會再問</b>${L.map(q => html`<div class="hatsu-q">${askHtml(q, g())}</div>`)}</aside>` : ''; };
function full() {
  const t = book.text[m.text], P = t.parts;
  return html`${toolbar(m.text, P.length > 1 ? html`<label class="sr" for="part">章節</label><select id="part" data-change="part">${P.map((p, i) => html`<option value="${i}" ${raw(i === part ? 'selected' : '')}>${i + 1}／${P.length}${p[0] ? `　${p[0]}` : ''}</option>`)}</select>` : '')}
  <p class="note">點任何一個字就能查讀音和中英韓解釋。紅色底線是本課語句。${store.prefs.asks && u.qs.some(q => q.at) ? html`紅色<span lang="ja">「問」</span>是老師會停下來提問的地方，點開看學生怎樣答。` : ''}</p>${body(data, { id: m.text, part, title: m.title, g: g(), y: m.y, words: u.words, asks: u.qs })}
  <div class="row sp" style="margin-top:12px">${part > 0 ? html`<button data-act="part" data-arg="${part - 1}">上一節</button>` : html`<span></span>`}${part < P.length - 1 ? html`<button class="pri" data-act="part" data-arg="${part + 1}">下一節</button>` : finish('讀完了，看日本課堂怎樣教')}</div>${part === P.length - 1 ? afterAll() : ''}${lineBox(t, part)}${credit(t)}`;
}
export const credit = t => !t.base ? html`<p class="note" style="margin-top:14px">全文 ${t.n.toLocaleString()} 字。這是為本 app 新寫的練習文章，不是名家作品。</p>` : html`<p class="note" style="margin-top:14px">全文 ${t.n.toLocaleString()} 字。底本：<span lang="ja">${t.base}</span>。<span lang="ja">${t.by}</span>。${t.card ? html`<a href="${t.card}" target="_blank" rel="noopener">青空文庫圖書卡</a>` : ''}</p>`;
let lineNo = 0;
function koten() {
  lineNo = 0; const V = store.prefs.vert;
  return html`${toolbar('')}${u.text.map((t, i) => html`<section style="margin:8px 0 34px"><h2 lang="ja">${t.t}</h2>${t.kanbun ? html`<div class="kan" lang="zh-Hant">${t.kanbun.split('\n').map(l => html`<div>${l}</div>`)}</div><p class="note">上面是漢文原文（白文）。日本學生不是用中文讀，而是按「訓読」規則改成下面的日文語序朗讀。</p>` : ''}
    <button data-act="read-koten" data-arg="${i+1}">專注閱讀</button>
    <div data-koten="${i+1}" tabindex="0" class="txt ${V ? 'v' : 'h'} ${kyo(g())} ${furiClass(store.prefs.furi === 'grade' ? 'all' : store.prefs.furi)}" style="${fs()}${V ? ';height:auto;max-height:min(68vh,600px)' : ''}" lang="ja" ${i ? '' : raw('id="ktxt"')}>${t.ja.map((l, k) => html`<p><span data-l="${lineNo++}" data-say="${t.yomi[k] || ''}">${raw(rb(l, 0) || '　')}</span></p>`)}</div>
    <div class="row" style="margin-top:8px"><button data-act="open-a" data-arg="g${i}">${seenZh.has('ag' + i) ? '收起現代語譯' : '看現代語譯與中譯'}</button><button data-act="open-a" data-arg="y${i}">${seenZh.has('ay' + i) ? '收起讀法' : '看讀法（現代發音）'}</button></div>${cloud.in && drill() ? html`<label for="d-y-${m.id}-${i}" style="display:block;margin-top:16px"><b lang="ja">自分の現代語訳</b>　<span class="dim">先自己譯，再看參考譯文。老師按助動詞、敬語、主語逐點看。</span></label><textarea id="d-y-${m.id}-${i}" lang="ja" rows="4" data-input="draft" data-arg="y-${m.id}-${i}" style="margin-top:8px">${draft(`y-${m.id}-${i}`)}</textarea><button data-act="see-yaku" data-arg="${i}" style="margin-top:8px">請老師看</button>${replyHtml(`y-${m.id}-${i}`)}` : ''}
    ${seenZh.has('ay' + i) ? html`<div class="ans" lang="ja" style="font-family:var(--kyo);font-size:18px">${t.yomi.map(l => html`<div>${l}</div>`)}</div>` : ''}
    ${seenZh.has('ag' + i) ? html`<div class="ans"><p lang="ja">${t.gendai}</p><p>${t.zh}</p></div>` : ''}
    ${t.notes?.length ? html`<details open><summary>語注</summary><dl class="dl">${t.notes.map(n => html`<dt lang="ja" style="color:var(--ink);font-size:18px">${ruby(n.w, n.r)}</dt><dd><span lang="ja">${n.m}</span><br><span class="dim">${n.zh}</span></dd>`)}</dl></details>` : ''}<p class="note" lang="ja">${t.src}</p></section>`)}
  ${finish('讀完了，看日本課堂怎樣教')}`;
}
function lesson() { return html`${u.lesson.map((s, i) => html`<section style="max-width:820px;margin-bottom:34px"><h2><span lang="ja" class="${kyo(g())}">${s.h}</span>　<span class="dim" style="font-size:16px;font-weight:400">${s.z}</span></h2>${s.b.split('\n').filter(Boolean).map(p => html`<p>${p}</p>`)}${s.table ? html`<div class="scroll"><table><thead><tr>${s.table.head.map(h => html`<th lang="ja">${h}</th>`)}</tr></thead><tbody>${s.table.rows.map(r => html`<tr>${r.map(c => html`<td lang="ja">${c}</td>`)}</tr>`)}</tbody></table></div>` : ''}${s.ex?.length ? html`<div class="ans">${s.ex.map(([j, z]) => html`<p><button class="quiet vo" style="min-height:30px;padding:0 6px" data-act="say-x" data-arg="${j}" aria-label="朗讀例句">♪</button><span lang="ja" class="txt ${kyo(g())}" style="font-size:18px;line-height:1.8">${j}</span><br><span class="dim">${z}</span></p>`)}</div>` : ''}</section>`)}${finish('看板書和老師的発問')}`; }
const LV = n => `難度 ${'●'.repeat(n)}${'○'.repeat(5 - n)}`;
const ndl = title => html`<a href="https://ndlsearch.ndl.go.jp/search?keyword=${encodeURIComponent(title)}" target="_blank" rel="noopener">查日本國會圖書館館藏</a>`;
function companions() {
  return book.texts.filter(t => t.supplement && t.unit === m.id).map(t => html`<aside class="companion">
    <span class="note">${t.base ? '延伸閱讀 · 青空文庫原作' : '延伸閱讀 · 本站練習'}　${t.n.toLocaleString()} 字</span>
    <h3 lang="ja">${t.title}　<small>${t.author}</small></h3><p lang="ja">${t.q}</p>
    <a class="btn" href="#t-${t.id}">${store.prog['t-' + t.id]?.x ? '繼續閱讀' : '讀這一篇'} →</a></aside>`);
}
function guide() {
  const G = u.guide || {};
  return html`<div class="ans" style="margin-bottom:22px"><b>指定作品與版本</b><p>這裏未收錄指定版本全文。上面的延伸閱讀另選材料，課堂內容仍以指定作品為準。</p>
    <div class="row"><a class="btn" href="#paste-${m.id}">貼上自己的原文</a>${cloud.in ? html`<a class="btn" href="#photo-book">影書頁來讀</a>` : ''}${u.works ? '' : ndl(m.title.replace(/ /g, ''))}</div>
    ${Object.entries(store.notes).filter(([k,n]) => k.startsWith('paste-') && n.unit === m.id).map(([k,n]) => html`<p><a href="#paste-${m.id}--${k}">讀我的書摘 · <span lang="ja">${n.title}</span></a></p>`)}</div>
  ${G.plot ? html`<section style="max-width:820px"><h2>內容</h2><p>${G.plot}</p></section>` : ''}
  ${u.works ? html`<div>${u.works.map(w => html`<section class="q"><div class="row sp"><h3 lang="ja" style="font-size:21px">${w.t}</h3><span class="note">${LV(w.lv)}</span></div><p class="note" lang="ja">${w.a}　${w.y}　${w.p}</p><p>${w.b}</p><p><b>看點</b>　${w.s}</p>${w.u ? html`<a href="${w.u}" target="_blank" rel="noopener">官方頁面</a>` : ''}　${ndl(w.t)}</section>`)}</div>` : ''}
  <div class="cols" style="margin-top:20px"><section><h2>文體與難度</h2><p>${G.style}</p></section><section><h2>怎樣讀</h2><p>${G.next}</p>${G.where?.length ? html`<h3 style="margin-top:14px">哪裏可以讀到</h3><ul style="padding-inline-start:20px;margin:6px 0">${G.where.map(w => html`<li lang="ja">${w.u ? html`<a href="${w.u}" target="_blank" rel="noopener">${w.n}</a>` : w.n}</li>`)}</ul>` : ''}</section></div>
  <p style="margin-top:16px">${finish('看日本課堂怎樣教')}</p>`;
}
function write() {
  const w = u.write, k = 'w-' + m.id, n = store.notes[k], v = draft(k), f = n?.fb, D = drill();
  const paper = html`<label class="sr" for="w-${m.id}">作文</label><textarea id="w-${m.id}" class="genko" lang="ja" data-input="essay" data-arg="${k}" spellcheck="false">${v}</textarea><p class="note"><span id="cnt">${[...v.replace(/\n/g, '')].length}</span> 字${cloud.in ? html`<span class="dim">　寫完會自動儲存</span>` : ''}</p>
  <div class="row"><button data-act="save-essay">儲存</button>${cloud.in ? html`<a class="btn pri" href="#marking-w-${m.id}">交給老師（先只說方向）</a><button class="quiet" data-act="red-pen">直接看老師的改法</button>` : html`<button class="pri ai" data-act="red-pen">請老師批改</button>`}</div><p id="pen" class="note"></p>
  ${cloud.in ? html`<p style="margin-top:12px">老師先指出方向，你改完再交，一稿一稿改到合格。寫在紙上的，可以<a href="#photo-hand-${m.id}">影相交稿</a>。${m.y[0] === 'e' ? html`寫完還可以<a href="#enikki-${m.id}">畫成繪日記</a>。` : ''}</p>` : ''}${f ? penHtml(v, f, g()) : ''}${older(n)}`;
  const model = html`<div class="psg txt h ${kyo(g())}" style="--fs:18px" lang="ja">${w.model.split('\n').map(p => html`<p>${p}</p>`)}</div><p>${w.modelZh}</p>`, rubric = html`<table class="stack"><tbody>${w.rubric.map(([a, b]) => html`<tr><td lang="ja"><b>${a}</b></td><td>${b}</td></tr>`)}</tbody></table>`;
  return html`<div class="cols"><section><h2>${D ? '課題' : '老師出的題目'}</h2><p lang="ja" class="${kyo(g())}" style="font-size:19px;font-weight:600">${w.task}</p><p class="dim">${w.taskZh}</p><p class="note">${w.form}　${w.min}〜${w.max} 字</p><h3 style="margin-top:16px">${D ? '寫之前' : '動筆之前教甚麼'}</h3><ol style="padding-inline-start:22px;margin:6px 0">${w.plan.map(p => html`<li>${p}</li>`)}</ol></section>
  <section><h2>${D ? '可以用的句型' : '課堂上教的句型'}</h2><dl class="dl" style="grid-template-columns:minmax(0,1fr)">${w.phrases.map(([j, z]) => html`<div><span lang="ja" style="font-weight:600">${j}</span><br><span class="dim">${z}</span></div>`)}</dl></section></div>
  ${D ? html`<h2 style="margin-top:26px">原稿用紙</h2>${paper}<details style="margin-top:22px"><summary>看範文</summary>${model}</details><details><summary>評分準則</summary>${rubric}</details>` : html`<h2 style="margin-top:26px">學生寫得好是甚麼樣子</h2>${model}<h2 style="margin-top:26px">老師怎樣評</h2>${rubric}
  <details style="margin-top:22px" ${raw(v ? 'open' : '')}><summary>我也想寫：打開原稿用紙</summary>${paper}</details>${finish('看板書')}`}`;
}
const redraw = () => unitView.draw();
/** 課文頁和圖書室共用的欄：畫面上是哪一頁就重畫哪一頁 */
const repaint = () => { for (const f of pages) f(); }, pages = [redraw];
export const alsoDraw = f => { pages.push(f); };
export const unitActs = {
  finish: () => { if (!prog(m.id).rd) { setProg(m.id, { rd: Date.now() }); tally({ t: { 讀完一課: [1, 0] } }); } unitActs.tab('class'); },
  'drill-mode': a => { setPrefs({ drill: !!+a }); toast(+a ? '習題已打開：每一課多了測驗和宿題，教室有今天的時間割' : '習題已收起'); if (!+a && (tab === 'test' || tab === 'home')) unitActs.tab('text'); },
  tab: a => { tab = a; redraw(); const t = $('.tabs'); if (t && t.getBoundingClientRect().top < 60) scrollTo({ top: t.offsetTop - 60 }); if (a === 'test' || a === 'class') setProg(m.id, { [a === 'class' ? 'cls' : 'tst']: 1 }); },
  part: async a => { part = +a; data = await load(`texts/${m.text}-${part}.json`); redraw(); $('#txt')?.scrollIntoView({ block: 'start' }); },
  'open-a': a => { const k = 'a' + a; seenZh.has(k) ? seenZh.delete(k) : seenZh.add(k); redraw(); },
  'add-words': () => { const on = !prog(m.id).w; setProg(m.id, { w: on ? 1 : 0 }); toast(on ? `${u.words.length} 個詞已加入溫習` : '已由溫習移除'); redraw(); },
  word: async (a) => { const w = u.words[+a]; const { openWord } = await import('./sheet.js'); openWord({ ...w, pos: '', tail: '', title: m.title, y: m.y, ctx: '' }); },
  did: a => { const h = { ...prog(m.id).home }; if (h[a]) delete h[a]; else { h[a] = Date.now(); tally({ t: { 宿題: [1, 0] } }); } setProg(m.id, { home: h }); redraw(); },
  ondoku: () => { setProg(m.id, { ondoku: [...(prog(m.id).ondoku || []), Date.now()].slice(-60) }); tally({ t: { 音読: [1, 0] } }); redraw(); },
  'ask-q': async (a, b) => {
    const q = u.qs[+a], k = `${m.id}-q${a}`, text = live.drafts[k] || store.notes[k]?.text || ''; if (!text.trim()) { toast('先寫下你的答案'); return; } await see(k, text, { y: m.y, unit: m.id, q: q.q, model: q.a, note: q.e }, b, redraw);
  },
  'see-yaku': async (a, b) => { const k = `y-${m.id}-${a}`, text = live.drafts[k] || store.notes[k]?.text || ''; if (text.trim().length < 4) { toast('先寫下你的譯文'); return; } await see(k, text, { kind: 'yaku', y: m.y, unit: m.id, part: +a }, b, redraw); },
  'see-line': async (a, b) => { const [id, n] = a.split('--'), k = `s-${id}-${n}`, t = book.text[id], text = live.drafts[k] || store.notes[k]?.text || '', at = book.unit[t.unit]; if (!text.trim()) { toast('先寫一句'); return; } await see(k, text, { kind: 'line', y: at?.y || (t.g > 12 ? 'u2' : t.g > 9 ? 'h1' : t.g > 6 ? 'j1' : 'e' + Math.max(1, t.g)), unit: t.unit || '', book: id, part: +n, title: `${t.title}　第 ${+n + 1} 節` }, b, repaint); },
  'see-again': async (k, b) => { const S = said.get(k), text = (S?.next || '').trim(); if (!text) { toast('先寫下你的回答'); return; } await see(k, text, { ...S.o, past: S.log }, b, repaint); },
  'save-essay': () => { const k = 'w-' + m.id; soon(k, $('#' + k).value, { title: m.title, y: m.y }); keep(k); toast('已儲存'); },
  'red-pen': async (_, b) => {
    const k = 'w-' + m.id, text = $('#' + k).value; if (text.trim().length < 20) { toast('再多寫幾句'); return; } unitActs['save-essay'](); b.disabled = true; const id = m.id, w = watch('#pen', '老師正在用紅筆批改');
    try { const f = await redPen({ y: m.y, task: `${u.write.task}（${u.write.form}，${u.write.min}〜${u.write.max}字）`, rubric: u.write.rubric, text, sample: u.write.model, unit: id, signal: w.signal, onStep: w.say }), was = store.notes[k]?.u; saveItem('notes', k, { ...store.notes[k], fb: f }); if (seen[k] === was) seen[k] = store.notes[k].u; tally({ t: { 作文: [1, text.length] } }); if (m.id === id) redraw(); } catch (e) { w.fail(aiError(e)); b.disabled = false; }
  },
};
export const unitInput = { 'see-next': (v, k) => { const S = said.get(k); if (S) S.next = v; }, draft: (v, a) => { /-q\d+$|^[sy]-/.test(a) ? soon(a, v) : live.drafts[a] = v; }, essay: (v, a) => { soon(a, v, { title: m.title, y: m.y }); const c = $('#cnt'); if (c) c.textContent = [...v.replace(/\n/g, '')].length; } };
export const unitChange = { part: v => unitActs.part(v) };
