import { $, html, raw, put, dayOf, plusDays, toast } from './dom.js';
import { store, setPrefs, dayTotal, active, streak, saveItem, stage } from './store.js';
import { book, load, unitsOf, textsOf, lessonOf, yearInfo, go, live } from './live.js';
import { jaDate, kansuji, hanamaru } from './board.js';
import { prog, isDone, credit, lineBox, alsoDraw } from './unit.js';
import { body, toolbar, showLine, kyo } from './reader.js';
import { due } from './review.js';
import { table, kid, NAME } from './kanji.js';
import { openQuiz, paper } from './quiz.js';
import { find, kanjiMap } from './dict.js';
import { kanjiRow, openWord } from './sheet.js';
import { ruby, pitch } from './jp.js';
import { cloud } from './cloud.js';
import { roomVersion } from './updates.js';
// 教室（首頁）、課程、學年、圖書室、字典、生詞簿、考試、成績、字音對照
export const doneOf = y => unitsOf(y).filter(u => isDone(u.id)).length;
const nextUnit = y => unitsOf(y).find(u => !isDone(u.id)) || unitsOf(y)[0];
/** 目前學年：全部完成就建議升班 */
const cls = p => p >= 95 ? '◎' : p >= 80 ? '○' : p >= 60 ? '△' : '';
const steps = (cur, to = 'year') => html`<nav class="steps" aria-label="學年">${book.years.map(y => { const n = unitsOf(y.id).length, d = doneOf(y.id); return html`<a href="#${to}-${y.id}" ${raw(y.id === cur ? 'aria-current="page"' : '')}><b>${{ e: '小', j: '中', h: '高', u: '大' }[y.id[0]]}${y.id[1]}</b>${d}／${n}<i><span style="width:${n ? d / n * 100 : 0}%"></span></i></a>`; })}</nav>`;

// —— 教室 ——
let D = null, sho = null, adv = '';
/** 今日老師建議：登入後才下載 karte.js；內容有變才重畫。建議只是「上下一課」時黑板已經寫了，不重複 */
const advise = () => { if (!cloud.in) { adv = ''; return; } import('./karte.js').then(async k => { const a = await k.todayAdvice(), v = a && (a.plan || !a.go.startsWith('u-')) ? k.adviceView(a) : ''; if (String(v) !== String(adv)) { adv = v; room.draw(); } }).catch(() => {}); };
const gradeY = g => g <= 6 ? 'e' + Math.max(1, g) : g <= 9 ? 'j' + (g - 6) : g <= 12 ? 'h' + (g - 9) : 'u' + Math.min(4, g - 12);
export const room = {
  async enter() { D = await due('all').catch(() => ({ old: [], k: [], w: [] })); const y = book.year[store.prefs.year] || book.years[0]; const G = Math.min(7, y.g); const L = (await table()).filter(k => k.g === G); sho = L.length ? L[Math.floor(Date.now() / 86400000) % L.length] : null; },
  render() {
    const y = book.year[store.prefs.year] || book.years[0], u = nextUnit(y.id), p = prog(u?.id), uni = y.id[0] === 'u', t = dayTotal(dayOf()), words = D.old.length + D.w.length + D.k.length, all = unitsOf(y.id).every(x => isDone(x.id)), ny = book.years[book.years.indexOf(y) + 1];
    if (!u) return html`<div class="band"><p>這一年的課還未準備好。</p></div>`;
    const T = uni ? ['1限', '2限', '3限', '4限', '課外'] : y.id[0] === 'e' ? ['1時間目', '2時間目', '3時間目', '4時間目', '放課後'] : ['1限', '2限', '3限', '4限', '放課後'], H = uni ? ['9:00', '10:45', '13:15', '15:00', ''] : ['8:45', '9:40', '10:45', '11:40', ''];
    const read = textsOf(u).some(t => store.prog['t-' + t]), rows = [
      [uni ? '講読・演習' : '国語', html`<span lang="ja">${u.title}</span>`, u.mode === 'full' ? `本文${read ? '，接着上次的地方讀' : ''}` : u.mode === 'lesson' ? '講義' : u.mode === 'guide' ? '作品案內與討論' : u.mode === 'write' ? '寫作課' : '古典本文', `u-${u.id}`, p.cls],
      [uni ? '語彙' : '漢字・ことば', `溫習 ${words} 張`, D.old.length ? `${D.old.length} 張到期，${D.k.length + D.w.length} 張新的` : '生詞和漢字', 'review-all', !words && t.r > 0],
      ['書写', sho ? html`跟筆順寫「<span lang="ja">${sho.k}</span>」` : '漢字筆順練習', `${NAME[sho?.g] || ''}漢字`, sho ? 'k-' + sho.k.codePointAt(0).toString(16) : 'kanji-1', 0],
      ['テスト', html`<span lang="ja">${u.title}</span>　單元測驗`, p.best != null ? `最佳 ${p.best} 分` : '60 分合格，隨時可以重考', `u-${u.id}--test`, isDone(u.id)],
      ['宿題', '音讀和作業', t.t?.音読 ? '今天已朗讀' : '讀出聲，請家人簽名', `u-${u.id}--home`, !!t.t?.音読],
    ];
    return html`<section class="kb band"><div class="face"><div class="tate date" lang="ja">${jaDate()}<br>日直　${store.prefs.name || '（在設定填名字）'}<br>${y.name}</div>
      <a class="tate ttl" lang="ja" href="#u-${u.id}">${u.title.split(/\s+/).map((x, i) => html`${i ? '　' : ''}<span>${x}</span>`)}<small>${u.author ? u.author.split(/[・、（]/)[0].trim() : ''}</small></a>
      <div class="tate meate" lang="ja"><b>めあて</b><br>${u.meate}</div>
      <div class="cta">${all && ny ? html`<button data-act="up" data-arg="${ny.id}">升上${ny.name}</button>` : ''}<a class="btn" href="#u-${u.id}">${p.on ? '繼續上課' : '開始上課'}</a><a class="btn q" href="#year-${y.id}">${y.name}的一年</a></div></div></section>
    <div class="band"><div class="in">${roomVersion()}${cloud.in ? adv : ''}<div class="cols"><section><h2>今天的時間割</h2><ol class="jikan">${rows.map(([s, a, d, h, ok], i) => html`<li><span class="k"><b lang="ja">${T[i]}</b>${H[i]}</span><a href="#${h}" style="text-decoration:none;color:inherit"><span class="tag" lang="ja">${s}</span> <span class="s">${a}</span><p class="d">${d}</p></a><span class="ok">${ok ? '済' : ''}</span></li>`)}</ol></section>
    <section><h2>十六年走到哪裏</h2>${steps(y.id)}<p class="dim">${streak() ? `連續上課 ${streak()} 天。` : ''}已完成 ${book.years.reduce((a, x) => a + doneOf(x.id), 0)}／${book.units.length} 課。</p>
      <h2 style="margin-top:26px">隨時用得着</h2><div class="stage" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr))">${[['paste', '貼文讀解', '貼上自己電子書的段落，即時注音、點字查解釋'], ['sounds', '用廣東話推日文讀音', '粵語和韓文韻尾對應音讀的規律'], ['words', '生詞簿', `${Object.keys(store.own).length} 個詞`], ['project', '十六年課程計劃', '課程怎樣設計、要花多少時間']].map(([h, t, d]) => html`<a class="unit" href="#${h}"><span class="t">${t}</span><span class="a">${d}</span></a>`)}</div></section></div></div></div>`;
  },
  mount: advise,
};
// —— 全部課程 ——
const ST = { e: '小學校', j: '中學校', h: '高等學校', u: '大學文學部' };
const unitRow = u => { const p = prog(u.id); return html`<a class="unit" href="#u-${u.id}"><span class="t" lang="ja">${u.title}</span><span class="a"><span lang="ja">${u.author ? u.author + '　' : ''}</span><span class="tag ${u.mode === 'full' ? 'f' : ''}">${{ full: '全文', koten: '原文＋譯', guide: '作品案內', lesson: '講義', write: '寫作' }[u.mode]}</span></span><span class="st">${p.best != null ? html`<b>${cls(p.best) || '・'}</b>${p.best} 分` : p.on ? '上課中' : ''}</span></a>`; };
export const years = {
  render: () => html`<div class="band"><div class="in"><h1>十六年課程</h1><p style="max-width:44em;margin-top:10px">由小學一年級的平假名，到大學文學部的畢業論文。每個學年照日本學校的進度排，先讀原文，再上課、考試、拿通知表。不必由頭開始，想讀哪一課都可以直接打開。<a href="#project">看課程計劃</a></p>
    ${Object.entries(ST).map(([s, n]) => html`<section style="margin-top:30px"><h2>${n}</h2><div class="stage">${book.years.filter(y => y.id[0] === s).map(y => { const L = unitsOf(y.id), d = doneOf(y.id); return html`<a class="unit" href="#year-${y.id}"><span class="t">${y.name}${y.id === store.prefs.year ? html` <span class="tag f">現在</span>` : ''}</span><span class="a" lang="ja">${L.filter(u => ['full', 'guide', 'koten'].includes(u.mode)).slice(0, 4).map(u => u.title.replace(/——.*|――.*/, '')).join('、')}</span><span class="st"><b>${d === L.length && d ? '済' : ''}</b>${d}／${L.length}</span></a>`; })}</div></section>`)}</div></div>`,
};
// —— 一個學年 ——
let Y = null, info = null, toc = null;
const MON = u => { const m = +(u.when.match(/^(\d+)月/)?.[1] || 0); return m || ({ 前期: 4, 通年: 4, 後期: 10 }[u.when] || 4); };
export const year = {
  need: () => load('years.json'),
  async enter(id) { Y = book.year[id] || book.years[0]; info = await yearInfo(Y.id); toc = (await load('toc.json'))[Y.id]; },
  render() {
    const L = unitsOf(Y.id), I = info || { env: [], events: [], goals: [], day: [], eval: [], tips: [] }, X = book.exams.filter(x => x.y === Y.id), order = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3], here = Y.id === store.prefs.year;
    return html`<div class="band soft" style="padding-bottom:18px"><div class="in"><div class="row sp"><h1>${Y.name}</h1>${here ? html`<span class="tag f">你現在的學年</span>` : html`<button class="pri" data-act="up" data-arg="${Y.id}">轉到這一年</button>`}</div><p style="max-width:46em;margin-top:10px">${I.lead}</p>
      <div class="row note" style="gap:18px">${I.age ? html`<span>${I.age}</span>` : ''}${I.hours ? html`<span>國語一年 ${I.hours} 課時</span>` : ''}${I.kanji ? html`<span>新漢字 ${I.kanji} 字</span>` : ''}${I.credit ? html`<span>${I.credit}</span>` : ''}<span>${doneOf(Y.id)}／${L.length} 課完成</span></div></div></div>
    <div class="band"><div class="in">${steps(Y.id)}
    <h2 style="margin-top:20px">一年的流程</h2><p class="dim">日本的學年由四月開始。左邊是學校行事，下面是那個月上的課。</p>
    <div class="months">${order.map(mo => { const us = L.filter(u => MON(u) === mo), ev = I.events.filter(e => e.m === mo); return us.length || ev.length ? html`<b lang="ja">${kansuji(mo)}月</b><div>${ev.map(e => html`<div class="ev"><span lang="ja">${e.ja}</span><span>${e.zh}</span></div>`)}<div class="stage">${us.map(unitRow)}</div></div>` : ''; })}</div>
    <h2 style="margin-top:32px">延伸閱讀</h2><div class="stage">${book.texts.filter(t => t.supplement && t.g === Y.g).map(card)}</div>
    <h2 style="margin-top:36px">考試</h2><div class="stage">${X.map(x => { const r = store.exam[x.id]; return html`<a class="unit" href="#exam-${x.id}"><span class="t" lang="ja">${x.title}</span><span class="a"><span lang="ja">${x.kind}</span>　${x.min} 分鐘　滿分 ${x.total}</span><span class="st">${r ? html`<b>${cls(r.best / r.total * 100) || '・'}</b>${r.best}` : ''}</span></a>`; })}${Y.g <= 9 ? html`<a class="unit" href="#fifty-${Math.min(7, Y.g)}"><span class="t">漢字五十問測驗</span><span class="a">20 分鐘　滿分 100　每次題目不同</span><span class="st">${store.exam['fifty-' + Math.min(7, Y.g)]?.best ?? ''}</span></a><a class="unit" href="#kanji-${Math.min(7, Y.g)}"><span class="t">${NAME[Math.min(7, Y.g)]}漢字表</span><span class="a">筆順、音訓、粵普韓讀音</span></a>` : ''}<a class="unit" href="#report-${Y.id}"><span class="t">通知表</span><span class="a">這一年的成績</span></a></div>
    ${I.env.length ? html`<h2 style="margin-top:36px">那一年的學校</h2><div class="cols">${I.env.map(e => html`<section class="fact"><h3>${e.t}</h3><p>${e.b}</p></section>`)}</div>` : ''}
    <div class="cols" style="margin-top:30px">${I.day.length ? html`<section><h2>一天怎樣過</h2><dl class="dl">${I.day.map(([t, j, z]) => html`<dt>${t}</dt><dd><b lang="ja">${j}</b>　<span class="dim">${z}</span></dd>`)}</dl></section>` : ''}
    ${I.timetable ? html`<section><h2>時間割</h2><div class="scroll"><table class="tt" lang="ja"><thead><tr><th></th>${I.timetable.head.map(h => html`<th>${h}</th>`)}</tr></thead><tbody>${I.timetable.rows.map((r, i) => html`<tr><th>${i + 1}</th>${r.map(c => html`<td class="${/国語|書写|現代の国語|言語文化|論理国語|文学国語|国語表現|古典|文学|日本語|演習|講読|卒/.test(c) ? 'ko' : ''}">${c}</td>`)}</tr>`)}</tbody></table></div><p class="note" style="margin-top:8px">${I.timetable.note || '典型例子，各校不同。'}黃底是與國語有關的課。</p></section>` : ''}</div>
    <div class="cols" style="margin-top:30px">${I.goals.length ? html`<section><h2>學習指導要領要求甚麼</h2>${I.goals.map(g => html`<p><b lang="ja">${g.k}</b><br>${g.b}</p>`)}</section>` : ''}${I.eval.length ? html`<section><h2>怎樣評分</h2>${I.eval.map(g => html`<p><b>${g.t}</b><br>${g.b}</p>`)}</section>` : ''}${I.tips.length ? html`<section><h2>給你的建議</h2><ul style="padding-inline-start:20px;margin:0">${I.tips.map(t => html`<li>${t}</li>`)}</ul></section>` : ''}</div>
    ${toc ? html`<details style="margin-top:26px"><summary>光村圖書《国語》${Y.name}的完整目錄</summary><p class="note">來源：<a href="https://www.mitsumura-tosho.co.jp/kyokasho/${Y.id[0] === 'e' ? 's' : 'c'}-kokugo/material${Y.id[1]}nen" target="_blank" rel="noopener noreferrer">光村圖書出版　教材別資料一覽</a>（2026 年 12 月查閱）。課文本身仍受版權保護的，只能買教科書或原書讀。</p><dl class="dl" lang="ja">${toc.map(([mo, goal, t]) => html`<dt>${mo.replace(/［|］/g, '')}</dt><dd>${goal ? html`<b>${goal}</b><br>` : ''}${t.join('　／　')}</dd>`)}</dl></details>` : ''}
    ${I.src?.length ? html`<details><summary>資料來源</summary><ul style="padding-inline-start:20px">${I.src.map(([n, u]) => html`<li>${/^https:/.test(u) ? html`<a href="${u}" target="_blank" rel="noopener noreferrer">${n}</a>` : n}</li>`)}</ul></details>` : ''}</div></div>`;
  },
};
// —— 圖書室 ——
let lf = '';
const LG = [['小學', t => t.g <= 6], ['中學', t => t.g > 6 && t.g <= 9], ['高校', t => t.g > 9 && t.g <= 12], ['大學一、二年次', t => t.g === 13 || t.g === 14], ['大學三、四年次', t => t.g >= 15]];
export const library = {
  render: () => html`<div class="band"><div class="in"><div class="row sp"><h1>圖書室</h1>${cloud.in ? html`<div class="row"><a class="btn pri" href="#photo-book">影書頁來讀</a><a class="btn" href="#paste">貼上文字</a></div>` : html`<a class="btn pri" href="#paste">貼文讀解：讀自己的書</a>`}</div><p style="max-width:44em;margin-top:10px">${book.texts.filter(t => t.base).length} 篇文學原作及 ${book.texts.filter(t => !t.base).length} 篇本站練習，共 ${Math.round(book.texts.reduce((a, t) => a + t.n, 0) / 10000)} 萬字。點字就能查讀音和解釋。</p>
    ${resume()}
    <label class="sr" for="lq">搜尋作品</label><input type="search" id="lq" data-input="libq" value="${lf}" placeholder="作品、作者或配套課名">
    <div id="lib">${shelf()}</div></div></div>`,
};
function resume() {
  const last = book.texts.filter(t => { const p = store.prog['t-' + t.id]; return p && (p.part > 0 || p.x > 0) && !p.read?.[t.parts.length - 1]; })
    .sort((a,b) => (store.prog['t-' + b.id]?.u || 0) - (store.prog['t-' + a.id]?.u || 0))[0];
  return last ? html`<aside class="companion"><b>繼續閱讀</b>${card(last)}</aside>` : '';
}
const card = t => {
  const p = store.prog['t-' + t.id], r = Object.keys(p?.read || {}).length;
  return html`<a class="unit" href="#t-${t.id}"><span class="t" lang="ja">${t.title}</span>
    <span class="a">${!t.base ? '練習 · ' : ''}<span lang="ja">${t.author}</span>　${t.n.toLocaleString()} 字</span>
    <span class="st">${r >= t.parts.length ? html`<b>読</b>` : p && (p.part > 0 || p.x > 0) ? Math.min(99, Math.round(100 * ((p.part || 0) + (p.x || 0)) / t.parts.length)) + '%' : ''}</span></a>`;
};
const shelf = () => LG.map(([n, f]) => { const L = book.texts.filter(t => f(t) && (!lf || (t.title + t.author + (book.unit[t.unit]?.title || '')).replace(/\s/g, '').includes(lf.replace(/\s/g, '')))); return L.length ? html`<section style="margin-top:28px"><h2>${n}</h2><div class="stage">${L.map(card)}</div></section>` : ''; });
export const libInput = { libq: v => { lf = v.trim(); put($('#lib'), html`${shelf()}`); } };
let T = null, td = null, tp = 0, jump = null;
export const text = {
  async enter(a) { const [id, n, at] = a.split('--'); jump = at ?? null; T = book.text[id]; if (!T) { td = null; go('library'); return; } const rawP = n != null && n !== '' ? +n : store.prog['t-' + id]?.part || 0; tp = Math.max(0, Math.min(T.parts.length - 1, Number.isFinite(rawP) ? Math.trunc(rawP) : 0)); td = await load(`texts/${id}-${tp}.json`); },
  render() {
    if (!T || !td) return '';
    const u = book.unit[T.unit || T.near]; return html`<div class="band"><div class="in"><p><a href="#library">← 圖書室</a></p><h1 lang="ja">${T.title}</h1><p class="dim" lang="ja" style="margin:4px 0">${T.author}</p>${u ? html`<p class="note">${T.supplement ? (T.base ? '延伸閱讀 · 青空文庫原作' : '本站練習') : T.near ? '相關課程' : '配套課程'}　<a href="#${lessonOf(T) || 'u-' + u.id}">${book.year[u.y].name}「${u.title}」</a></p>` : ''}
    ${T.q ? html`<p lang="ja">${T.q}</p>` : ''}
    ${toolbar(T.id, T.parts.length > 1 ? html`<label class="sr" for="tpart">章節</label><select id="tpart" data-change="tpart">${T.parts.map((p, i) => html`<option value="${i}" ${raw(i === tp ? 'selected' : '')}>${i + 1}／${T.parts.length}${p[0] ? `　${p[0]}` : ''}</option>`)}</select>` : '')}
    ${body(td, { id: T.id, part: tp, title: T.title, g: Math.min(12, T.g), y: u?.y || gradeY(T.g) })}
    <div class="row sp" style="margin-top:12px">${tp ? html`<a class="btn" href="#t-${T.id}--${tp - 1}">上一節</a>` : html`<span></span>`}${tp < T.parts.length - 1 ? html`<a class="btn pri" href="#t-${T.id}--${tp + 1}">下一節</a>` : html`<a class="btn" href="#library">返回圖書室</a>`}</div>${T.q ? html`<aside class="companion"><p lang="ja">${T.q}</p><details><summary>讀後提示</summary><p>${T.hint}</p></details><a href="#u-${T.unit}">返回課堂 →</a></aside>` : ''}${lineBox(T, tp)}${credit(T)}</div></div>`;
  },
  mount: () => { if (jump != null) { showLine(jump); jump = null; } },
};
alsoDraw(() => text.draw());
export const textChange = { tpart: v => go(`t-${T.id}--${v}`) };
// —— 字典 ——
let dq = '', dr = null, dt = 0, dk = null;
export const dict = {
  async enter() { dk = await kanjiMap(); },
  render: () => html`<div class="band"><div class="in" style="max-width:860px"><h1>字典</h1><form data-submit="dict" class="row" style="margin-top:14px;flex-wrap:nowrap"><label class="sr" for="dq">查字典</label><input type="search" id="dq" value="${dq}" data-input="dictq" autocomplete="off" autocapitalize="off" placeholder="漢字、假名、羅馬字、中文、英文、韓文"><button class="pri">查</button></form><p class="note" style="margin-top:8px">可以打香港字形（學校、讀書），也可以打活用形（拭えず、行かなければ）。</p><div id="dres">${results()}</div></div></div>`,
};
const results = () => {
  if (dr === null) return html`<div class="cols" style="margin-top:20px"><section><h3>這本字典有甚麼</h3><p>19 萬個日文詞的讀音、詞性、英文解釋和聲調；課文裏出現的詞另有中文和韓文解釋。每個漢字列出日文音訓、粵拼、普通話、韓文讀音和舊字體。</p></section><section><h3>隨手可查的地方</h3><p>所有課文、試卷、板書以外的日文正文都可以直接點字。自己的書就用<a href="#paste">貼文讀解</a>。</p></section></div>`;
  if (dr === 'wait') return html`<p class="think" style="margin-top:16px">查字典</p>`;
  const ks = [...new Set(dq)].map(c => dk.get(c)).filter(Boolean).slice(0, 6);
  return html`${ks.length && dq.length <= 8 ? html`<div style="margin-top:14px">${ks.map(kanjiRow)}</div>` : ''}${dr.length ? dr.map((e, i) => html`<div class="q"><div class="row sp"><button class="quiet" style="padding:0;color:inherit;font-size:25px;line-height:1.8" lang="ja" data-act="dw" data-arg="${i}">${ruby(e.k[0] || e.r[0], e.r[0])}</button><span class="note">${e.p >= 0 ? pitch(e.r[0], e.p) : ''}</span></div>${e.zh ? html`<b>${e.zh}</b>${e.ko ? html`　<span lang="ko">${e.ko}</span>` : ''}` : ''}<ol lang="en" style="margin:4px 0;padding-inline-start:20px">${e.s.slice(0, 4).map(s => html`<li>${s[0] ? html`<span class="tag" lang="ja">${s[0]}</span> ` : ''}${s[1]}${s[2] ? html` <span class="tag" lang="ja">${s[2] === 'uk' ? 'かな書き' : s[2]}</span>` : ''}</li>`)}</ol>${e.k.length > 1 ? html`<p class="note" lang="ja">ほかの表記　${e.k.slice(1).join('　')}</p>` : ''}</div>`) : html`<p style="margin-top:18px">找不到「${dq}」。試試只打前面兩三個字，或者改用假名。</p>`}`;
};
async function search(v) { dq = v.trim(); const me = ++dt; if (!dq) { dr = null; put($('#dres'), html`${results()}`); return; } dr = 'wait'; put($('#dres'), html`${results()}`); try { const r = await find(dq); if (me === dt) { dr = r; put($('#dres'), html`${results()}`); } } catch { if (me === dt) { dr = []; put($('#dres'), html`<p>字典檔載入不到，檢查網絡後再試。</p>`); } } }
export const dictInput = { dictq: v => { clearTimeout(dictInput.t); dictInput.t = setTimeout(() => search(v), 350); } };
export const dictSubmit = { dict: () => { clearTimeout(dictInput.t); search($('#dq').value); } };
export const dictActs = { dw: a => { const e = dr[+a]; openWord({ w: e.k[0] || e.r[0], r: e.r[0], zh: e.zh, ko: e.ko, en: e.s.slice(0, 3).map(s => s[1]).join('；'), p: e.p, pos: e.s[0]?.[0], tail: '', title: '字典' }); }, up: a => { setPrefs({ year: a }); toast(`現在是${book.year[a].name}`); go('room'); } };
// —— 生詞簿 ——
export const words = {
  render() { const L = Object.entries(store.own).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)); return html`<div class="band"><div class="in"><div class="row sp"><h1>生詞簿</h1><button class="pri" data-act="go" data-arg="review-words">溫習生詞</button></div>${L.length ? html`<table class="stack" style="margin-top:16px"><thead><tr><th>詞</th><th>意思</th><th>出處</th><th></th></tr></thead><tbody>${L.map(([id, w]) => html`<tr><td lang="ja" style="font-size:22px;min-width:120px">${ruby(w.w, w.r)}</td><td><b>${w.zh}</b> <span lang="ko">${w.ko}</span><div class="note" lang="en">${w.en}</div>${w.n ? html`<div class="note">${w.n}</div>` : ''}</td><td class="note"><span lang="ja">${w.src}</span>${w.ctx ? html`<div lang="ja">${w.ctx}</div>` : ''}</td><td><span class="tag">${{ new: '未溫', learn: '學習中', firm: '記牢', done: '已識', off: '擱置' }[stage(id)]}</span> <button class="quiet" data-act="del-word" data-arg="${id}">移除</button></td></tr>`)}</tbody></table>` : html`<p style="margin-top:16px;max-width:40em">還未有生詞。讀課文時點一下不識的字，再按「加入生詞簿」。整課的語句可以在每一課的「語句」分頁一次過加入。</p>`}</div></div>`; },
};
// —— 考試 ——
let E = null;
export const exam = {
  async enter(id) { E = (await load('exams.json')).find(x => x.id === id); if (!E) { go('years'); return; } openQuiz({ id: 'x-' + id, title: E.title, sub: `${E.kind}　${E.min} 分`, y: E.y, g: book.year[E.y].g, total: E.total, min: E.min, parts: E.parts }, r => { const o = store.exam[id], b = !o || r.score >= o.best; saveItem('exam', id, { best: Math.max(r.score, o?.best || 0), last: r.score, total: r.total, v: b ? r.v : o.v, at: r.at, n: (o?.n || 0) + 1 }); }); },
  render: () => !E ? '' : html`<div class="band"><div class="in" style="max-width:880px"><p><a href="#year-${E.y}">← ${book.year[E.y].name}</a></p><h1 lang="ja" style="margin-bottom:10px">${E.title}</h1><p>${E.intro}</p>${E.real ? html`<details><summary>真實的考試是怎樣的</summary><p>${E.real}</p></details>` : ''}<div style="margin-top:14px">${paper()}</div></div></div>`,
};
// —— 通知表 ——
let ry = 'e1', kd = 0;
export const report = {
  async enter(a) { ry = book.year[a] ? a : book.year[store.prefs.year] ? store.prefs.year : 'e1'; const G = Math.min(7, book.year[ry].g), L = (await table()).filter(k => k.g === G); kd = L.length ? L.filter(k => ['firm', 'done', 'learn'].includes(stage(kid(k.k)))).length / L.length : 0; },
  render() {
    const y = book.year[ry], s = y.id[0], L = unitsOf(ry), sum = { 知: [0, 0], 思: [0, 0] }, add = v => { for (const k of ['知', '思']) if (v?.[k]) { sum[k][0] += v[k][0]; sum[k][1] += v[k][1]; } };
    L.forEach(u => add(prog(u.id).v)); book.exams.filter(x => x.y === ry).forEach(x => add(store.exam[x.id]?.v)); if (y.g <= 9) add(store.exam['fifty-' + Math.min(7, y.g)]?.v);
    const pc = k => sum[k][1] ? sum[k][0] / sum[k][1] * 100 : null, hw = L.reduce((a, u) => a + Object.keys(prog(u.id).home || {}).length + (prog(u.id).ondoku?.length || 0) + (prog(u.id).cls ? 1 : 0), 0), att = L.some(u => prog(u.id).on) ? Math.min(100, hw / (L.length * 2.5) * 100) : null;
    const abc = p => p == null ? '' : s === 'e' ? p >= 85 ? 'よくできる' : p >= 60 ? 'できる' : 'もうすこし' : s === 'u' ? p >= 90 ? 'S' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : 'D' : p >= 80 ? 'A' : p >= 50 ? 'B' : 'C';
    const K = [['知識・技能', pc('知'), '漢字、語句、文法、古典知識'], ['思考・判断・表現', pc('思'), '讀解、記述、作文'], ['主体的に学習に取り組む態度', att, '上課、宿題、音讀的次數']], ok = K.filter(k => k[1] != null), avg = ok.length ? ok.reduce((a, k) => a + k[1], 0) / ok.length : null, five = avg == null ? '' : avg >= 88 ? 5 : avg >= 75 ? 4 : avg >= 55 ? 3 : avg >= 40 ? 2 : 1, d = doneOf(ry), fin = d === L.length && d > 0;
    const days = Array.from({ length: 28 }, (_, i) => plusDays(i - 27)), sho = avg == null ? 'これから一緒に学びましょう。' : avg >= 85 ? '本文をよく読み、根拠をもって答えることができました。この調子で続けましょう。' : avg >= 60 ? 'こつこつと学習に取り組んでいます。記述問題では、本文の言葉を使うことを意識しましょう。' : 'まずは音読から始めましょう。声に出すと、言葉のつながりが見えてきます。';
    return html`<div class="band"><div class="in" style="max-width:860px">${steps(ry, 'report')}
    <div class="tsu" style="margin-top:12px"><h2>${s === 'u' ? '成績通知書' : '通知表'}</h2><p style="text-align:center" lang="ja">${y.name}　国語　氏名　${store.prefs.name || '＿＿＿＿＿＿'}</p>
    <table><thead><tr><th lang="ja">観点</th><th>評價</th></tr></thead><tbody>${K.map(([k, p, z]) => html`<tr><td><b lang="ja">${k}</b><div class="note">${z}${p != null ? `　${Math.round(p)}%` : ''}</div></td><td class="m" lang="ja" style="${s === 'e' ? 'font-size:16px;width:130px' : ''}">${abc(p)}</td></tr>`)}${s === 'j' || s === 'h' ? html`<tr><td><b lang="ja">評定</b><div class="note">五段階，三個觀點合計</div></td><td class="m">${five}</td></tr>` : s === 'u' ? html`<tr><td><b lang="ja">修得単位</b><div class="note">每科 2 單位，60 分以上取得</div></td><td class="m">${d * 2}</td></tr>` : ''}</tbody></table>
    <p style="margin-top:16px"><b lang="ja">先生から</b><br><span lang="ja" class="kyo" style="font-size:18px">${sho}</span>${cloud.in ? html`<br><a href="#karte">看老師每星期寫的所見和計劃</a>` : ''}</p>${fin ? html`<div class="row" style="justify-content:center;gap:20px;border-top:1.5px solid var(--ink);padding-top:16px">${hanamaru}<p lang="ja" style="font-size:20px;line-height:2;margin:0">${y.id === 'e6' || y.id === 'j3' || y.id === 'h3' || y.id === 'u4' ? '卒業証書' : '修了証'}<br>${y.name}の課程を修了したことを証する</p></div>` : ''}</div>
    <h2 style="margin-top:30px">各課成績</h2><div class="bars">${L.map(u => { const p = prog(u.id); return html`<div style="grid-template-columns:minmax(120px,240px) 1fr 52px"><a href="#u-${u.id}" lang="ja">${u.title}</a><i><span style="width:${p.best || 0}%"></span></i><span>${p.best ?? '—'}</span></div>`; })}</div>
    ${y.g <= 9 ? html`<p style="margin-top:18px">這一年的漢字，已開始學或記牢的有 ${Math.round(kd * 100)}%。</p>` : ''}
    <h2 style="margin-top:28px">最近四星期</h2><p class="dim">連續上課 ${streak()} 天。</p><div class="heat" role="img" aria-label="最近二十八日有上課的有 ${days.filter(x => active(dayOf(x + 1))).length} 日">${days.map(x => { const a = active(dayOf(x + 1)), lv = a > 40 ? 3 : a > 10 ? 2 : a ? 1 : 0; return html`<span class="h${lv}" title="${dayOf(x + 1)}：${a} 項"></span>`; })}</div></div></div>`;
  },
};
