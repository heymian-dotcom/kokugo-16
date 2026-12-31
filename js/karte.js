import { html, raw, toast, dayOf, plusDays, ago, day } from './dom.js';
import { store, dayTotal, waiting } from './store.js';
import { book, unitsOf } from './live.js';
import { prog, isDone } from './unit.js';
import { due } from './review.js';
import { mergeDoc, dropDoc, listDocs, cloud } from './cloud.js';
import { KINDS, karteNotes, karteStats, dropNote, thisWeek, saveWork, listWork } from './karte-core.js';
import { checked, obj, list, s, int, one } from './checked.js';
import { DATA } from './ai.js';
import { AWAY, STUDENT, aiNote, delBtn, errBox, fence, job, oops, twice } from './ai-kit.js';
import { NAMES as DRILLS } from './drill-make.js';
// 面談：病歷近況、每週一次的所見和計劃、教室首頁的「今日老師建議」。計劃裏的每件事都連結到真的存在的頁，由程式核對。

let notes = [], stats = [], W = null, old = [], works = [], advice = null, msg = '', show = '';
const redraw = () => page.draw?.(), work = job(redraw), FROM = { tutor: '雙師練習', see: '課堂発問', live: '語音課', coach: '朗讀老師', mark: '批改', marking: '批改', essay: '作文批改', photo: '影相', drill: '補習班', seminar: 'ゼミ', seidoku: '精讀', enikki: '繪日記', radio: '電台' };

// —— 頁面清單：計劃只可以由這裏選 ——
const TABS = ['text', 'class', 'words', 'test', 'home'], PLAIN = ['review', 'review-words', 'review-kanji', 'drill', 'photo', 'radio', 'enikki', 'paste', 'sounds', 'seminar', 'live', 'library', 'dict', 'karte', 'ai'], WITH = ['coach', 'live', 'seminar', 'drill', 'narrate', 'enikki', 'seidoku', 'radio'];
/** 這個網址（不連 #）是不是真的存在 */
export function exists(h) {
  if (PLAIN.includes(h)) return true; const [a, b] = String(h || '').split('--'), i = a.indexOf('-'), k = a.slice(0, i), id = a.slice(i + 1); if (i < 1 || !id) return false;
  if (k === 'u') return !!book.unit[id] && (b === undefined || TABS.includes(b)); if (k === 't') return !!book.text[id] && (b === undefined || /^\d+$/.test(b) && +b < book.text[id].parts.length); if (k === 'exam') return !!book.exam[id] && b === undefined;
  if (k === 'kanji' || k === 'fifty') return /^[1-7]$/.test(id) && b === undefined; return WITH.includes(k) && b === undefined && (!!book.unit[id] || k === 'drill' && DRILLS.includes(id));
}
function menu() {
  const L = new Map(), add = (go, t) => { if (!L.has(go) && exists(go)) L.set(go, t); }, y = book.year[store.prefs.year], name = u => `${book.year[u.y].name}「${u.title}」`, near = Object.entries(store.prog).filter(([k, v]) => book.unit[k] && v.on && !isDone(k)).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).map(([k]) => book.unit[k]).slice(0, 5), next = unitsOf(y.id).filter(u => !isDone(u.id)).slice(0, 7), after = book.years[book.years.indexOf(y) + 1], us = [...new Set([...near, ...next, ...(next.length < 4 && after ? unitsOf(after.id).slice(0, 4) : [])])];
  add('review-words', `溫習生詞（到期的先出）`); if (y.g <= 9) add('review-kanji', '溫習漢字'); add('drill', '補習班：按病歷出十題'); for (const t of DRILLS) add('drill-' + t, `補習班：只出「${t}」`);
  for (const u of us) { add('u-' + u.id, `上課：${name(u)}`); add(`u-${u.id}--class`, `答老師的発問：${name(u)}`); add(`u-${u.id}--test`, `單元測驗：${name(u)}${prog(u.id).best != null ? `，最佳 ${prog(u.id).best} 分` : ''}`); if (u.mode === 'full') add('coach-' + u.id, `讀給老師聽：${name(u)}`); add('live-' + u.id, `即時語音課：${name(u)}`); if (u.y[0] === 'u') add('seminar-' + u.id, `ゼミ發表：${name(u)}`); if (u.y === 'e1' || u.y === 'e2') add('enikki-' + u.id, `繪日記：${name(u)}`); }
  for (const [k, v] of Object.entries(store.prog).filter(([k]) => k.startsWith('t-') && book.text[k.slice(2)]).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).slice(0, 4)) { const t = book.text[k.slice(2)]; if (Object.keys(v.read || {}).length < t.parts.length) add(`t-${t.id}--${v.part || 0}`, `接着讀：${t.author}「${t.title}」第 ${(v.part || 0) + 1}／${t.parts.length} 節`); }
  for (const x of book.exams.filter(x => x.y === y.id && !store.exam[x.id]).slice(0, 3)) add('exam-' + x.id, `考試：${x.title}（${x.min} 分鐘）`); if (y.g <= 9) { add('fifty-' + Math.min(7, y.g), '漢字五十問測驗'); add('kanji-' + Math.min(7, y.g), '跟筆順寫漢字'); }
  add('sounds', '用廣東話推日文讀音的規律'); add('photo', '影低手寫的作文、漢字練習，請老師批改'); add('radio', '通勤電台：聽一集'); add('paste', '貼文讀解：讀自己的書'); return L;
}

// —— 每週一次的所見和計劃 ——
const SHOKEN = obj({
  ja: s('通知表「所見」：日文（です・ます）四至五句。先寫具體做到了甚麼，再寫要注意的一點和怎樣做；像日本班主任那樣寫，但要有這位學生自己的事實'), zh: s('所見的中文'),
  sum: s('給其他老師看的近況，中文 200–350 字：反覆出現的錯處和背後的原因、已經穩定的地方、教他時甚麼做法有效。只寫有記錄支持的'),
  weak: list(obj({ k: one(KINDS, '類別'), why: s('這些錯處共同的原因，中文一兩句，不要只重複錯了甚麼'), ids: list(s(), 6, '作為根據的記錄編號，例如 n3'), how: s('怎樣改：一個可以馬上做的方法，中文一句') }), 3, '最值得處理的，最多三項'),
  good: list(obj({ k: one(KINDS, '類別'), what: s('比以前進步的地方，中文一句，要說出比較的根據'), ids: list(s(), 4) }), 3, '有根據的進步；沒有就空陣列'),
  plan: list(obj({ go: s('頁面編號，由「可以選的頁面」照抄'), what: s('做甚麼，中文，要有份量和做法，例如「聽示範後讀第二節兩次，第二次錄音」'), why: s('為甚麼是這件事：指出病歷或進度的哪一點，中文一句'), min: int('大約幾分鐘', { minimum: 5, maximum: 90 }) }), 5, '下一週的五件事，按重要程度排'),
});
function diary() {
  const t = { 溫習: 0, 記得: 0, 新詞: 0 }, more = {}, days = []; for (let i = -6; i <= 0; i++) { const d = dayOf(plusDays(i) + 1), x = dayTotal(d); t.溫習 += x.r; t.記得 += x.ok; t.新詞 += x.n; for (const [k, a] of Object.entries(x.t)) more[k] = (more[k] || 0) + a[0]; if (x.r || Object.keys(x.t).length) days.push(d.slice(5)); }
  const P = Object.entries(store.prog).filter(([k, v]) => book.unit[k] && (v.u || 0) > Date.now() - 8 * 86400000).sort((a, b) => b[1].u - a[1].u).slice(0, 10).map(([k, v]) => `「${book.unit[k].title}」${v.best != null ? `測驗最佳 ${v.best} 分` : '未測驗'}${v.ondoku?.length ? `，音讀 ${v.ondoku.length} 次` : ''}`);
  return `有學習的日子：${days.join('、') || '沒有'}\n溫習 ${t.溫習} 張，記得 ${t.記得} 張，新詞 ${t.新詞} 張\n其他：${Object.entries(more).map(([k, n]) => `${k} ${n} 次`).join('、') || '沒有'}\n上過的課：${P.join('；') || '沒有'}`;
}
async function write() {
  msg = ''; const week = thisWeek(), g = work.start('老師正在翻看這一週的病歷和進度，寫所見和下星期的計劃');
  try {
    const M = menu(), N = notes.slice(0, 140), id = new Map(N.map((x, i) => ['n' + (i + 1), x])), prev = W, S7 = await karteStats(7);
    const { json: j, bad } = await checked({
      task: 'karte', model: 'best', effort: 'high', schema: SHOKEN, name: 'shoken', signal: g,
      system: `你是日本學校的國語科班主任，每週為一位學生寫一次「通知表所見」，並定下一週的學習計劃。${STUDENT}
做法：
1. 先由記錄找出反覆出現的同一類錯，推斷背後的原因（例如把中文的說法直譯、長短音沒有分、只看關鍵詞作答），不要逐條複述。
2. 每一個判斷都要有記錄支持，並列出編號；只出現過一次的，不可以說成習慣。記錄太少就直接說資料未夠，不要湊數。
3. 計劃五件事，由「可以選的頁面」揀，go 照抄編號，五件不可以重複；做得完（全部加起來一星期約三至五小時），先處理最影響理解的弱點，最少一件是開聲或寫字的，最少一件是接着讀正在讀的作品。上次的計劃有做不到的，縮細再排，不要責備。
4. 所見要像真的班主任寫的：具體、溫和、直接。不寫「很努力」「繼續加油」這種誰都適用的話。
${DATA}`,
      input: [fence('這一週的學習記錄', diary()), fence('各類別最近七日（錯／對），括號是再之前七日錯的次數', S7.map(x => `${x.k} ${x.bad}／${x.good}（${x.was}）`).join('\n') || '沒有'), fence('病歷（新的在前）', N.map((x, i) => `n${i + 1}｜${dayOf(x.at)}｜${FROM[x.kind] || x.kind}｜${x.k}｜${x.ok ? '做到' : '錯'}｜${x.what}${x.quote ? `｜學生：${x.quote}` : ''}${x.fix ? `｜正確：${x.fix}` : ''}`).join('\n') || '沒有'),
        prev ? fence(`上次（${prev.id}）的整理和計劃`, `${prev.data.sum || ''}\n${(prev.data.plan || []).map((p, i) => `${finished(p, i, prev) ? '已做' : '未做'}：${p.what}`).join('\n')}`) : '這是第一次面談。', fence('可以選的頁面', [...M].map(([k, t]) => `${k}｜${t}`).join('\n'))].join('\n\n'),
    }, j => { const bad = [], G = j.plan.map(p => p.go); if (j.plan.length !== 5) bad.push('plan 要剛好五件'); for (const x of G) if (!M.has(x)) bad.push(`沒有「${x}」這個頁面，只可以由清單照抄`); if (new Set(G).size !== G.length) bad.push('五件事的頁面不可以重複'); for (const x of [...j.weak, ...j.good]) { if (!x.ids.length || x.ids.some(i => id.get(i)?.k !== x.k)) bad.push(`「${x.k}」的根據編號不對，要用同一類別的記錄`); } return bad; });
    if (!work.done(g)) return; const real = x => ({ ...x, eg: x.ids.map(i => id.get(i)).filter(n => n?.k === x.k).slice(0, 3).map(({ what, quote, fix }) => ({ what, quote, fix })), ids: undefined }), plan = [], used = new Set(); for (const p of j.plan) if (M.has(p.go) && !used.has(p.go)) { used.add(p.go); plan.push({ ...p, name: M.get(p.go) }); }
    if (bad.length) for (const go of ['drill', 'review-words', ...M.keys()]) if (plan.length < 5 && !used.has(go) && M.has(go)) { used.add(go); plan.push({ go, name: M.get(go), what: M.get(go), why: '老師選的一件事找不到對應的頁面，改排這一件。', min: 15 }); }
    await saveWork('shoken', week, { title: `所見　${day(Date.now())}`, ja: j.ja, zh: j.zh, sum: j.sum, weak: j.weak.map(real).filter(x => x.eg.length), good: j.good.map(real).filter(x => x.eg.length), plan, done: {} }); await mergeDoc('ai/karte', { sum: { at: Date.now(), text: j.sum }, week }); await load(); if (location.hash === '#karte') redraw(); else toast('老師寫好這星期的所見和計劃', { act: 'go', arg: 'karte', label: '去看' });
  } catch (e) { if (work.done(g)) { msg = oops(e); redraw(); } }
}
/** 這件事做了沒有：自己打勾，或者程式看得到做過 */
function finished(p, i, w = W) {
  if (w.data.done?.[i]) return true; if (w.data.done?.[i] === 0) return false; const t = w.at, [a, b] = p.go.split('--'), k = a.split('-')[0], id = a.slice(k.length + 1);
  if (k === 'u') return b === 'test' && (prog(id).at || 0) > t; if (k === 'exam') return (store.exam[id]?.at || 0) > t; if (k === 'review') { for (let d = 0; plusDays(d) > t; d--) if (dayTotal(dayOf(plusDays(d) + 1)).r > 9) return true; return false; } return works.some(x => x.type === k && x.at > t && (!book.unit[id] || !x.unit || x.unit === id) && (k !== 'drill' || x.data.done));
}

// —— 今日老師建議 ——
/** → {t 做甚麼, why 為甚麼, go 頁面, label 按鈕} 或 null。只看已有的記錄，不會呼叫 AI。給教室首頁和職員室用 */
export async function todayAdvice() {
  if (!cloud.in || waiting()) return null; if (!store.prefs.drill) return readNext(); works = await listWork(); const D = await due('all').catch(() => null), n = D?.old.length || 0, open = works.find(x => x.type === 'drill' && !x.data.done && Object.keys(x.data.a || {}).length), w = works.find(x => x.type === 'shoken'), fresh = w && w.at > Date.now() - 9 * 86400000, S = await karteStats(28), today = x => dayOf(x.at) === dayOf();
  if (n >= 30) return { t: `先溫習到期的 ${n} 張`, why: '到期的詞拖得愈久，要重新記的愈多。做完十張再決定要不要繼續。', go: 'review', label: '開始溫習' };
  if (open) return { t: `做完上次的補習，還有 ${open.data.items.length - Object.keys(open.data.a).length} 題`, why: '題目由你的病歷選出來，趁還記得做完。', go: 'drill-open-' + open.id, label: '繼續做' };
  if (fresh) { const i = w.data.plan.findIndex((p, i) => exists(p.go) && !finished(p, i, w)); if (i >= 0) { const p = w.data.plan[i]; return { t: p.what, why: p.why, go: p.go, label: `去做（約 ${p.min} 分鐘）`, plan: [i + 1, w.data.plan.length] }; } }
  if (S.reduce((a, x) => a + x.bad + x.good, 0) >= 5 && w?.id !== thisWeek()) return { t: '和老師面談一次', why: `病歷已有 ${S.reduce((a, x) => a + x.bad + x.good, 0)} 條近況，老師會寫下所見和一星期的計劃。`, go: 'karte', label: '去面談' };
  const k = S.find(x => x.bad >= 3 && DRILL[x.k]); if (k && !works.some(x => x.type === 'drill' && x.data.done && today(x))) return { t: `練「${k.k}」：補習十題`, why: `近四週錯了 ${k.bad} 次${k.last?.what ? `，最近一次是：${k.last.what}` : ''}。`, go: 'drill-' + DRILL[k.k], label: '去補習班' };
  if (n) return { t: `溫習到期的 ${n} 張`, why: '每日清掉到期的，新詞才記得牢。', go: 'review', label: '開始溫習' };
  const y = store.prefs.year, u = unitsOf(y).find(u => prog(u.id).on && !isDone(u.id)) || unitsOf(y).find(u => !isDone(u.id)); return u ? { t: `上「${u.title}」`, why: prog(u.id).on ? '這一課上到一半，未做測驗。' : `${book.year[y].name}的下一課。`, go: 'u-' + u.id, label: '去上課' } : null;
}
/** 習題收起時：接着讀到一半的，否則是這一年下一篇未讀的課文 */
function readNext() {
  const t = book.texts.filter(t => { const p = store.prog['t-' + t.id]; return p && (p.x > 0 || p.part > 0) && !p.read?.[t.parts.length - 1]; }).sort((a, b) => store.prog['t-' + b.id].u - store.prog['t-' + a.id].u)[0]; if (t) return { t: `接着讀「${t.title}」`, why: t.parts.length > 1 ? `上次讀到第 ${(store.prog['t-' + t.id].part || 0) + 1} 節，共 ${t.parts.length} 節。` : `上次讀了 ${Math.round(100 * (store.prog['t-' + t.id].x || 0))}%。`, go: 't-' + t.id, label: '繼續讀' };
  const y = store.prefs.year, u = unitsOf(y).find(u => ['full', 'koten', 'guide'].includes(u.mode) && !isDone(u.id)); return u ? { t: `讀「${u.title}」`, why: `${book.year[y].name}的下一篇。`, go: 'u-' + u.id, label: '開始讀' } : null;
}
/** 建議的一段；沒有就是空白。給首頁用時外面自己包 */
export const adviceView = a => !a ? '' : html`<div class="osusume"><p class="note" style="margin:0">今日老師建議${a.plan ? `　這星期計劃的第 ${a.plan[0]} 件，共 ${a.plan[1]} 件` : ''}</p><p class="big1">${a.t}</p><p class="dim">${a.why}</p><a class="btn pri" href="#${a.go}">${a.label}</a></div>`;
const DRILL = { 讀音: '讀音', 長音促音: '讀音', 助詞: '助詞', 活用: '活用', 敬語: '活用', 古文: '活用', 和語: '填空', 語域: '填空', 漢語同形異義: '同形異義', 句子結構: '改錯' };
/** 某一類別可以怎樣練：[頁面, 說明] */
function practice(k) { if (DRILL[k]) return ['drill-' + DRILL[k], '做一份補習']; const u = unitsOf(store.prefs.year).find(u => u.mode === 'full' && !isDone(u.id)) || book.units.find(u => u.mode === 'full'); return { 聲調語調: ['coach-' + u.id, '讀給老師聽'], 論證: ['seminar', '去ゼミ發表'], 讀解根據: ['u-' + u.id + '--class', '答老師的発問'], 漢字寫法: ['photo', '影低練字給老師看'] }[k]; }

// —— 畫面 ——
const eg = x => html`<p style="margin:6px 0 0">${x.quote ? html`<span lang="ja">「${x.quote}」</span>` : ''}${x.quote && x.fix ? ' → ' : ''}${x.fix ? html`<b class="red" lang="ja">${x.fix}</b>` : ''}${x.quote || x.fix ? html`<br>` : ''}<span class="dim">${x.what}</span></p>`;
const kindRow = x => { const L = notes.filter(n => n.k === x.k).slice(0, 6), P = practice(x.k), d = x.was - x.bad; return html`<details class="kind" ${raw(show === x.k ? 'open' : '')}><summary data-act="karte.kind" data-arg="${x.k}"><b class="grow">${x.k}</b><span class="num">${x.bad ? html`<b class="red">錯 ${x.bad}</b>` : '沒有錯'}${x.good ? `　做到 ${x.good}` : ''}</span></summary><div style="padding-bottom:12px">${x.was || x.bad ? html`<p class="note">${d > 0 ? `比再之前四週少錯 ${d} 次` : d < 0 ? x.was ? `比再之前四週多錯 ${-d} 次` : '再之前四週沒有記錄' : '和再之前四週一樣'}</p>` : ''}
  ${L.map(n => html`<div class="yaku">${eg(n)}<p class="row sp note" style="margin:2px 0 0"><span>${n.ok ? '做到　' : ''}${FROM[n.kind] || n.kind}　${ago(n.at)}${book.unit[n.unit] ? html`　<a href="#u-${n.unit}" lang="ja">${book.unit[n.unit].title}</a>` : ''}</span>${delBtn('karte.del', n.id, '老師看錯了')}</p></div>`)}${P && exists(P[0]) ? html`<a class="btn" href="#${P[0]}" style="margin-top:12px">${P[1]}</a>` : ''}</div></details>`; };
const planRow = (p, i) => { const ok = finished(p, i); return html`<li><button class="tick" data-act="karte.tick" data-arg="${i}" aria-pressed="${ok}" aria-label="${ok ? '做完了' : '未做'}：${p.what}">${ok ? '済' : ''}</button><div class="grow"><a href="#${p.go}"><b>${p.what}</b></a><span class="note">${p.name}　約 ${p.min} 分鐘</span><span class="note">${p.why}</span></div></li>`; };
const letter = (d, full) => html`<div class="tsu"><h2 lang="ja">所見</h2><p lang="ja" class="kyo" style="font-size:19px;line-height:2">${d.ja}</p><p class="dim">${d.zh}</p>${d.weak.length ? html`<h3 style="margin-top:14px">先處理這${d.weak.length > 1 ? '幾' : '一'}樣</h3>${d.weak.map(x => html`<div class="yaku"><p><b>${x.k}</b>　${x.why}</p>${x.eg.map(eg)}<p style="margin-top:8px"><b>做法</b>　${x.how}</p></div>`)}` : ''}${d.good.length ? html`<h3 style="margin-top:14px">進步了</h3>${d.good.map(x => html`<p><b>${x.k}</b>　${x.what}</p>`)}` : ''}${aiNote(`每個判斷都對照過病歷的記錄。${full ? '' : `${day(d.at)}寫`}`)}</div>`;
async function load() { [notes, stats, works] = await Promise.all([karteNotes(), karteStats(28), listWork()]); old = works.filter(x => x.type === 'shoken'); W = old[0] || null; advice = await todayAdvice(); }
const fresh = () => notes.filter(x => x.at > (W?.at || 0)).length;
const page = {
  async enter() { msg = ''; await load(); }, // 不自動請老師寫：打開來可能只是想看病歷，寫一次要用最貴的模型，又會送出最近的錯處
  render() {
    const quiet = KINDS.filter(k => !stats.some(x => x.k === k)), done = W ? W.data.plan.filter((p, i) => finished(p, i)).length : 0;
    return html`<div class="band"><div class="in" style="max-width:860px"><h1>面談</h1>${work.on ? '' : adviceView(advice)}
      ${work.on ? work.view('karte.stop', AWAY) : ''}${errBox(msg)}
      ${W ? html`<h2 style="margin-top:28px">這星期的五件事 <small class="dim">${done}／${W.data.plan.length}</small></h2><ol class="rows plan">${W.data.plan.map(planRow)}</ol>${letter(W.data)}` : work.on ? '' : html`<p style="margin-top:20px">老師每星期看一次你的病歷，寫下所見和一星期的計劃。${notes.length < 5 ? '現在的記錄還很少，先上一課語音課、交一篇作文，或者做一份補習，老師才看得出你的習慣。' : ''}</p>`}
      ${work.on ? '' : html`${W?.id !== thisWeek() && fresh() >= (W ? 3 : 5) ? html`<p style="margin-top:20px">這星期未有所見。老師會看最近的病歷和進度，約需一分鐘。</p>` : ''}<div class="row" style="margin-top:14px"><button class="${W?.id === thisWeek() ? '' : 'pri'}" data-act="karte.write" ${raw(notes.length ? '' : 'disabled')}>${W?.id === thisWeek() ? '重新寫這星期的所見' : '請老師寫這星期的所見'}</button>${W && fresh() ? html`<span class="note">上次之後有 ${fresh()} 條新記錄</span>` : ''}</div>`}
      <h2 style="margin-top:34px">病歷</h2>${stats.length ? html`<p class="note">近四週。按一下看老師記下的句子。</p>${stats.map(kindRow)}${quiet.length ? html`<p class="note" style="margin-top:12px">未有記錄：${quiet.join('、')}</p>` : ''}` : html`<p>還未有記錄。每次批改、語音課、朗讀和補習之後，老師會把錯處和進步記在這裏。</p>`}
      ${old.length > 1 ? html`<h2 style="margin-top:34px">以前的所見</h2>${old.slice(1, 12).map(x => html`<details><summary>${x.data.title}</summary>${letter(x.data, 1)}</details>`)}` : ''}
      ${notes.length ? html`<p class="note" style="margin-top:30px">共 ${notes.length} 條記錄，最多保留四百條，只存在你自己的後端。其他老師上課時會讀到摘要。</p><button class="quiet" data-act="karte.clear" style="padding:0">清空病歷</button>` : ''}</div></div>`;
  },
  leave() { if (!cloud.in) { work.stop(); notes = []; stats = []; W = advice = null; old = []; works = []; } },
  acts: {
    write, stop: () => { work.stop(); redraw(); }, kind: (k, el, e) => { e.preventDefault(); show = show === k ? '' : k; redraw(); },
    tick: async i => { const ok = finished(W.data.plan[+i], +i); (W.data.done ||= {})[i] = ok ? 0 : Date.now(); redraw(); await mergeDoc(W.path, { done: { [i]: ok ? 0 : Date.now() } }); advice = await todayAdvice(); redraw(); },
    del: async (id, b) => { if (!twice(b)) return; await dropNote(notes.find(x => x.id === id)); await load(); redraw(); toast('已由病歷刪除'); },
    clear: async (_, b) => { if (!twice(b, '所見和計劃也會一併刪除，不能還原。', '確定清空')) return; for (const d of await listDocs('ai/karte')) await dropDoc(d.path); for (const x of old) await dropDoc(x.path); await load(); redraw(); toast('病歷已清空'); },
  },
};
export default page;
