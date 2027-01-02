import { $, html, raw, toast, uid, announce, ago, day } from './dom.js';
import { store, saveItem, grade, isNew, state, tally } from './store.js';
import { book, go } from './live.js';
import { respond } from './oai.js';
import { cloud } from './cloud.js';
import { noteKarte, saveWork, listWork, getWork, dropWork, karteStats } from './karte-core.js';
import { TOOLS, runTool } from './works.js';
import { CITE_RULE, verify, segHtml, liveText } from './cite.js';
import { ownId } from './sheet.js';
import { recentUnits } from './unit.js';
import { ruby, sameReading } from './jp.js';
import { say } from './voice.js';
import { DATA } from './ai.js';
import { AWAY, STUDENT, aiNote, delBtn, doing, errBox, fence, job, oops, twice, waiting } from './ai-kit.js';
import { CHOICE, NAMES, make, blank, readSentence, rebox, told, unbox, dueBox, share, writes } from './drill-make.js';
// 補習班：按病歷出十題，逐題作答、即時講解；錯的詞入生詞簿，其他錯題隔幾日再考。

const MANY = 10, LETTER = ['ア', 'イ', 'ウ', 'エ'];
let D = null, i = 0, view = 'home', on = new Set(NAMES), unit = '', only = false, past = [], stats = [], again = 0, msg = '', input = '', asking = null, noted = new Set(), reading = null, sorry = ''; // reading：老師正在看的一句短文 {n, D, ac}；sorry：看不到的原因
const redraw = () => page.draw?.(), work = job(redraw), kid = () => (book.year[store.prefs.year]?.g || 9) <= 6 ? 'kyo' : '';
const cur = () => D.items[i], ans = (n = i) => D.a[n], live = () => D.items.filter((_, n) => !ans(n)?.void), right = () => D.items.filter((_, n) => ans(n)?.ok && !ans(n).void).length;
const save = () => saveWork('drill', D.id, (({ id, ...x }) => x)(D));

// —— 開始 ——
async function begin() {
  const types = NAMES.filter(t => on.has(t)); msg = ''; view = 'making'; const s = work.start('準備中');
  try {
    const r = await make({ unit: only ? unit : '', types, n: MANY, say: work.say, signal: s }); if (!work.done(s)) return; const now = Date.now();
    D = { id: uid(), at: now, title: `補習 ${day(now)}${r.focus.length ? `（${r.focus.join('、')}）` : ''}`, unit: only ? unit : '', items: r.items, a: {}, done: false, made: r.made, dropped: r.dropped }; i = 0; input = ''; noted.clear(); view = 'ask'; await save();
    location.hash.startsWith('#drill') ? redraw() : toast('補習題準備好了', { act: 'go', arg: 'drill', label: '去做' });
  } catch (e) { if (work.done(s)) { msg = oops(e); view = 'home'; redraw(); } }
}
async function home() { [past, stats] = [await listWork('drill'), await karteStats(28)]; again = (await dueBox()).length; }

// —— 作答 ——
/** 錯了：詞入生詞簿並且今日再溫；其他題型留起來再考 */
async function remember(q) {
  if (!q.w) return await rebox(q, false) ? '這一題明天會再考一次。' : ''; const known = q.card && (store.own[q.card] || q.card.startsWith('w:')) ? q.card : '', id = known || ownId(q.w, q.r);
  if (!known && !store.own[id]) saveItem('own', id, { w: q.w, r: q.r, zh: q.zh || '', en: q.en || '', ko: q.ko || '', n: '', ctx: q.s.slice(0, 160), src: q.src?.title || '補習班', at: Date.now() });
  if (!isNew(id) && (state(id)?.[0] ?? 0) < 8) tally(grade(id, 1).t); return known ? `「${q.w}」已排到今日再溫。` : `「${q.w}」已加入生詞簿。`;
}
async function judge(v) {
  const q = cur(), n = i, me = D; if (ans() || !q || reading?.D === D && reading.n === i) return; const ok = v !== '' && (q.t === '讀音' ? [q.a, ...q.alt].some(a => sameReading(v, a)) : v === q.a);
  D.a[n] = { v, ok, t: Date.now() }; input = ''; redraw(); announce(ok ? '正確' : `不對，答案是 ${q.a}`); $('#dr-res')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (ok) await rebox(q, true); else { const t = await remember(q); if (t) me.a[n].kept = t; } await save(); if (D === me && i === n) redraw();
}
/** 短文：交給老師看，看完才算作答；失敗的話寫好的字仍在欄內 */
async function judgeText(v) {
  const q = cur(), n = i, me = D; if (!q || ans() || reading?.D === me && reading.n === n) return; reading?.ac.abort(); const ac = new AbortController(); reading = { n, D: me, ac }; sorry = ''; input = v; redraw(); const here = () => D === me && i === n;
  try {
    const fb = await readSentence(q, v, { signal: ac.signal, onStep: x => { const e = here() && $('#dr-read'), t = doing(x); if (e && t) e.textContent = t; } }), ok = fb.mark !== '△'; me.a[n] = { v, ok, fb, t: Date.now() }; if (here()) input = ''; if (reading?.ac === ac) reading = null; if (here()) { redraw(); announce(`老師給了 ${fb.mark}`); $('#dr-res')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    if (ok) await rebox(q, true); else { const t = await remember(q); if (t) me.a[n].kept = t; } if (D === me) await save(); if (here()) redraw();
  } catch (e) { if (reading?.ac === ac) reading = null; if (here()) { sorry = oops(e); redraw(); } }
}
/** 寫回病歷：每題錯處一條；全對的類別合成一條進步 */
function report() {
  if (!D) return; const L = D.items.map((q, n) => ({ q, n, a: ans(n) })).filter(x => x.a && !x.a.void && !noted.has(x.n) && !x.a.noted), P = [];
  for (const { q, a } of L) if (!a.ok && a.fb) P.push({ k: q.k, what: `短文${q.w ? `「${q.w}」` : '（漢語改和語）'}：${a.fb.hear || a.fb.why}`, quote: a.v, fix: a.fb.better, ok: false }); else if (!a.ok && q.t !== '短文') P.push({ k: q.k, what: `補習題（${q.t}）：${q.pt}`, quote: a.v, fix: q.t === '讀音' ? `${q.g}（${q.a}）` : q.a, ok: false });
  if (D.done) for (const k of new Set(L.map(x => x.q.k))) { const M = L.filter(x => x.q.k === k); if (M.length > 1 && M.every(x => x.a.ok)) P.push({ k, what: `補習題 ${M.length} 題全對`, quote: '', fix: '', ok: true }); }
  for (const x of L) { noted.add(x.n); x.a.noted = true; } if (P.length) noteKarte({ kind: 'drill', unit: D.unit, points: P });
}
function finish() { D.done = true; report(); tally({ t: { 補習: [1, right()] } }); view = 'done'; save(); redraw(); scrollTo(0, 0); }

async function askMore() {
  const q = cur(), a = ans(), n = i, me = D, t = ($('#dr-q')?.value || '').trim(); if (asking) return; const ac = asking = new AbortController(); a.want = t; redraw(); const out = () => D === me && i === n && $('#dr-more');
  try {
    const r = await respond({ task: 'drill', model: 'best', effort: 'low', signal: ac.signal, tools: [TOOLS.lookup, TOOLS.search_works], onTool: runTool, onText: ({ text }) => { const e = out(); if (e) { e.classList.remove('think'); e.textContent = liveText(text); } }, onStep: v => { const e = out(), t = doing(v); if (e?.classList.contains('think') && t) e.textContent = t; },
      system: `你是日本補習班的國語科講師，學生剛做完一題，看了講解仍然不明白。${STUDENT}先針對他想錯的地方解釋（由他選的答案推斷他怎樣想），再給一個對照：把正確的和他選的放在兩個短句裏比較。需要例句就用工具找作品裏的真實句子。講讀音、聲調之前先查字典。200 字以內，短段落。${CITE_RULE}${DATA}`,
      input: `${fence('題目', `${told(q).ja}\n${blank(q)}\n${q.o.join('／')}`)}\n原句：${q.s}\n${q.t === '短文' ? `老師的評語：${a.fb ? `${a.fb.mark} ${a.fb.why} ${a.fb.better}` : '（學生沒有寫）'}` : `正確答案：${q.a}\n已給的講解：${q.why}`}\n${fence('學生的答案', a.v || '（說不知道）')}\n${fence('學生的問題', t || '還是不明白，請用另一個方法解釋')}` });
    a.more = { q: t, segs: await verify(r.text, { text: q.src?.text, own: `${q.s}\n${q.o.join('\n')}\n${a.v}`, cites: r.cites }) }; delete a.err; save();
  } catch (e) { a.err = oops(e); } asking = null; if (D === me && i === n) redraw();
}

// —— 畫面 ——
const gap = (q, a) => { if (q.t === '短文') return q.wago || !q.g ? html`${q.s}` : (([x, ...y]) => html`${x}<u class="ln">${q.g}</u>${y.join(q.g)}`)(q.s.split(q.g)); const [x, y] = q.s.split(q.g), mark = q.t === '讀音' || q.t === '同形異義', b = q.b ? html`<small class="dim">（${q.b}）</small>` : ''; return html`${x}${mark ? html`<u class="ln">${q.g}</u>` : q.t === '改錯' ? a ? html`<s class="dim">${q.x}</s><b class="red">${q.g}</b>` : html`<u class="ln">${q.x}</u>` : a ? html`<b class="red">${q.g}</b>` : html`<span class="gap" role="img" aria-label="空格"></span>`}${a ? '' : b}${y}`; };
const source = q => q.src ? html`<p class="note" lang="ja">${q.src.author}「<a href="${q.src.unit ? '#u-' + q.src.text : `#t-${q.src.text}--${q.src.part}--${q.src.line}`}">${q.src.title}</a>」</p>` : html`<p class="note">你以前寫過、老師改過的句子</p>`;
function question() {
  const q = cur(), a = ans(), zh = q.t === '同形異義', n = D.items.length;
  return html`<div class="band"><div class="in drill"><p class="row sp"><a href="#drill" data-act="drill.home">← 補習班</a><span class="note">${right()} 題對</span></p><div class="paper"><div class="row sp"><b><span class="n">第 ${i + 1}／${n} 題</span>　<span class="tag f">${q.t}</span>${q.box ? html` <span class="tag">錯題再考</span>` : ''}</b>${a ? html`<b class="mk" aria-label="${a.void ? '不計分' : a.ok ? '正確' : '不對'}">${a.void ? '—' : a.fb ? a.fb.mark : a.ok ? '○' : '／'}</b>` : ''}</div>
    <p lang="ja" class="${kid()}" style="margin:10px 0 2px">${told(q).ja}</p><p class="note">${told(q).zh}</p>
    ${q.t === '短文' && !q.wago ? html`<p style="margin:14px 0 0"><b lang="ja" style="font-size:26px">${ruby(q.w, q.r)}</b>　${q.zh}</p><p class="note" style="margin:8px 0 0">作品裏這樣用</p>` : ''}<p class="ju ${kid()}" lang="ja" ${raw(q.t === '短文' && !q.wago ? 'style="font-size:18px;margin-top:0"' : '')}>${gap(q, a)}</p>
    ${q.t === '短文' ? html`${q.wago ? html`<p class="note">要換的詞：<span lang="ja">${q.ws.join('、')}</span></p>` : ''}${a ? html`<p>你寫的　<span lang="ja" class="${a.v ? '' : 'dim'}" style="font-size:18px">${a.v || '（沒有寫）'}</span></p>` : reading?.D === D && reading.n === i ? html`<p lang="ja" style="font-size:18px">${input}</p>${waiting('老師在看你寫的一句', 'drill.unread', { id: 'dr-read' })}` : html`<form data-submit="drill.write"><label class="sr" for="dr-w">寫一句</label><textarea id="dr-w" lang="ja" rows="3" data-input="drill.kana" placeholder="一文で書く">${input}</textarea>${errBox(sorry)}<button class="pri" style="margin-top:8px">交給老師</button></form>`}`
      : q.t === '讀音' ? a ? html`<p>你的答案　<span lang="ja" class="${a.ok ? '' : 'dim'}">${a.v || '（不知道）'}</span></p>` : html`<form data-submit="drill.kana" class="row" style="flex-wrap:nowrap;max-width:420px"><label class="sr" for="dr-in">讀音</label><input type="text" id="dr-in" lang="ja" data-input="drill.kana" value="${input}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ひらがな（可打羅馬字）"><button class="pri">交</button></form>`
      : q.o.map((o, k) => html`<button class="op ${a ? o === q.a ? 'good' : o === a.v ? 'bad' : '' : ''}" ${zh ? '' : raw('lang="ja"')} data-act="drill.pick" data-arg="${k}" ${raw(a ? 'disabled' : '')}><span class="ab" lang="ja">${LETTER[k]}</span><span>${o}</span></button>`)}
    ${a ? result(q, a) : html`<div class="row" style="margin-top:12px"><button class="quiet" data-act="drill.pass">不知道，看答案</button></div>`}</div>
    ${a ? html`<div class="row sp" style="margin-top:16px"><button class="pri" data-act="drill.next">${i < n - 1 ? '下一題' : '看成績'}</button><button class="quiet" data-act="drill.flag">${a.void ? '照樣計分' : '這題有問題，不計分'}</button></div>` : ''}</div></div>`;
}
function result(q, a) {
  if (q.t === '短文') return html`<div class="ans" id="dr-res">${a.fb ? html`<p><b class="red" style="font-size:22px">${a.fb.mark}</b>　${a.fb.part ? html`<span lang="ja">「${a.fb.part}」</span>　` : ''}${a.fb.why}</p>${a.fb.hear ? html`<p><b>聽的人會以為</b>　${a.fb.hear}</p>` : ''}<p><b>更自然的說法</b>　<b class="red" lang="ja">${a.fb.better}</b></p>` : ''}${q.wago ? html`<p><b>另一種寫法</b>　<span lang="ja">${q.a}</span></p>` : source(q)}${a.kept ? html`<p class="note">${a.kept}</p>` : ''}${a.v ? more(a) : ''}${errBox(a.err)}${aiNote('評語和改寫由 AI 寫，不肯定的地方可以再問。')}</div>`;
  const mine = q.traps.find(x => x.o === a.v), rest = q.traps.filter(x => x !== mine);
  return html`<div class="ans" id="dr-res"><p><b class="red">${q.t === '讀音' ? html`<span lang="ja">${q.a}${q.alt.length ? `（${q.alt.join('、')} 也可以）` : ''}</span>` : html`<span ${q.t === '同形異義' ? '' : raw('lang="ja"')}>${q.a}</span>`}</b>${q.t === '讀音' ? html` <button class="quiet vo" data-act="drill.say">讀出來</button>` : ''}</p><p>${q.why}</p>${!a.ok && mine ? html`<p><b>你選的「<span lang="ja">${mine.o}</span>」</b>　${mine.why}</p>` : ''}
    ${q.tip ? html`<p><b>下次怎樣判斷</b>　${q.tip}</p>` : ''}${rest.length ? html`<details><summary>其他選項為甚麼不對</summary>${rest.map(x => html`<p>「<span lang="ja">${x.o}</span>」　${x.why}</p>`)}</details>` : ''}${source(q)}${a.kept ? html`<p class="note">${a.kept}</p>` : ''}
    ${more(a)}${errBox(a.err)}
    ${aiNote('句子和讀音已由程式核對原文和字典，講解可能有錯。')}</div>`;
}
/** 再問老師 */
const more = a => html`${a.more ? html`<div class="yaku said">${a.more.q ? html`<p class="dim">${a.more.q}</p>` : ''}${segHtml(a.more.segs)}</div>` : ''}${asking ? waiting('老師在想怎樣解釋', 'drill.hush', { id: 'dr-more' }) : html`<details ${raw(a.want != null && !a.more ? 'open' : '')}><summary>${a.more ? '再問一次' : '還是不明白'}</summary><label class="sr" for="dr-q">哪裏不明白</label><textarea id="dr-q" rows="2" placeholder="哪裏不明白？可以留空">${a.more ? '' : a.want || ''}</textarea><button data-act="drill.ask" style="margin-top:8px">請老師再解釋</button></details>`}`;
function done() {
  const L = live(), bad = D.items.map((q, n) => ({ q, n, a: ans(n) })).filter(x => x.a && !x.a.ok && !x.a.void), kinds = NAMES.map(t => { const M = D.items.map((q, n) => ({ q, a: ans(n) })).filter(x => x.q.t === t && x.a && !x.a.void); return M.length ? [t, M.filter(x => x.a.ok).length, M.length] : null; }).filter(Boolean);
  return html`<div class="band"><div class="in drill"><p><a href="#drill" data-act="drill.home">← 補習班</a></p><h1>${right()}／${L.length} 題對</h1><p class="note">${D.title}</p>
    <table style="margin:14px 0"><tbody>${kinds.map(([t, a, b]) => html`<tr><td>${t}</td><td class="num">${a}／${b}</td><td class="red" style="text-align:center;font:600 22px var(--kyo)">${a === b ? '◎' : a * 2 >= b ? '○' : '△'}</td></tr>`)}</tbody></table>
    ${bad.length ? html`<h2 style="margin-top:24px">要記住的</h2>${bad.map(({ q, n, a }) => html`<div class="q"><p class="ju ${kid()}" lang="ja" style="font-size:19px">${gap(q, a)}</p><p>${a.fb ? html`<b class="red" lang="ja">${a.fb.better}</b>　` : q.t === '讀音' ? html`<b class="red" lang="ja">${q.a}</b>　` : q.t === '同形異義' ? html`<b class="red">${q.a}</b>　` : ''}${a.fb?.why || q.tip || q.why}</p><p class="note">${a.kept || ''}</p><button class="quiet" data-act="drill.see" data-arg="${n}" style="padding:0">看講解</button></div>`)}` : html`<p>這一份全部答對。下一份會換一批句子。</p>`}
    <div class="row" style="margin-top:22px"><button class="pri" data-act="drill.begin">再做一份</button>${bad.some(x => x.q.w) ? html`<a class="btn" href="#review-words">溫習生詞</a>` : ''}<a class="btn" href="#karte">看病歷</a></div>${bad.length ? '' : html`<p style="margin-top:16px"><button class="quiet" data-act="drill.see" data-arg="0" style="padding:0">重看題目</button></p>`}</div></div>`;
}
function start() {
  const bad = stats.filter(x => x.bad), T = NAMES.filter(t => on.has(t)), W = writes(T, MANY), plan = [...share(CHOICE.filter(t => on.has(t)), MANY - W - Math.min(3, again), stats), ['短文', W]].filter(([, n]) => n), u = book.unit[unit], open = past.filter(x => !x.data.done), old = past.filter(x => x.data.done);
  return html`<div class="band"><div class="in drill"><h1>補習班</h1><p style="margin-top:8px;max-width:44em">一份十題，句子取自圖書室的真實作品，按你的病歷和溫習記錄出題。最後兩題要自己寫一句，由老師看。錯的詞入生詞簿，錯的文法隔幾日再考。</p>
    ${open[0] ? html`<div class="ans row sp"><span>上次的一份做到第 ${Object.keys(open[0].data.a || {}).length} 題，共 ${open[0].data.items.length} 題。</span><button class="pri" data-act="drill.open" data-arg="${open[0].id}">繼續做</button></div>` : ''}
    <h2 style="margin-top:26px">今次出甚麼</h2>${bad.length ? html`<p>近四週：${bad.slice(0, 4).map((x, k) => html`${k ? '、' : ''}<b>${x.k}</b>錯 ${x.bad} 次`)}。這幾類會多出。</p>` : html`<p>病歷還未有記錄，所以各種題型平均出。</p>`}${again ? html`<p class="note">以前錯過的題目有 ${again} 題到期，會先考 ${Math.min(3, again)} 題。</p>` : ''}
    <div class="row pick" role="group" aria-label="題型">${NAMES.map(t => html`<button data-act="drill.type" data-arg="${t}" aria-pressed="${on.has(t)}">${t}${on.has(t) ? html`<small>${(plan.find(p => p[0] === t) || [0, 0])[1]} 題</small>` : ''}</button>`)}</div>
    ${u ? html`<label class="row" style="min-height:44px;flex-wrap:nowrap"><input type="checkbox" id="dr-only" data-change="drill.only" ${raw(only ? 'checked' : '')}><span>只用這一課的句子和生詞（<span lang="ja">${u.title}</span>）</span></label>` : ''}
    ${errBox(msg)}<button class="pri" data-act="drill.begin" ${raw(on.size ? '' : 'disabled')} style="margin-top:8px">出十題</button><p class="note" style="margin-top:8px">約需一至兩分鐘。出題後由另一位老師不看答案做一次，答案不一致的不用。</p>
    ${old.length ? html`<h2 style="margin-top:32px">以前的補習</h2><ul class="rows lk">${old.slice(0, 20).map(x => html`<li><a href="#drill-open-${x.id}" class="grow">${x.title}<span class="note">${ago(x.at)}　${Object.values(x.data.a || {}).filter(a => a.ok && !a.void).length}／${x.data.items.length} 題對</span></a>${delBtn('drill.del', x.path)}</li>`)}</ul>` : ''}</div></div>`;
}
const page = {
  async enter(arg) {
    const P = String(arg || '').split('--').map(x => x.replace(/^-+/, '')).filter(Boolean), id = P[0]?.startsWith('open-') && P[0].slice(5); if (work.on && !id) { view = 'making'; return; }
    if (id) { const d = await getWork('drill', id); if (d?.items?.length) { D = { ...d, id, a: d.a || {} }; noted.clear(); i = Math.max(0, D.items.findIndex((_, n) => !D.a[n])); view = D.done ? 'done' : 'ask'; return; } toast('找不到這一份'); }
    const u = P.find(x => book.unit[x]), t = P.filter(x => NAMES.includes(x)); unit = u || recentUnits(x => x.mode === 'full')[0]?.id || ''; only = !!u; if (t.length) on = new Set(t); if (view !== 'ask' || D?.done || P.length) view = 'home'; if (view === 'home') await home();
  },
  render: () => view === 'making' && work.on ? html`<div class="band"><div class="in drill"><h1>補習班</h1>${work.view('drill.stop', AWAY)}</div></div>` : view === 'ask' && D ? question() : view === 'done' && D ? done() : start(),
  leave() { asking?.abort(); asking = null; if (!cloud.in) { reading?.ac.abort(); work.stop(); D = null; view = 'home'; past = []; stats = []; return; } report(); if (D && !D.done && Object.keys(D.a).length) save(); },
  acts: {
    begin, stop: () => { work.stop(); view = 'home'; redraw(); }, type: t => { on.has(t) ? on.delete(t) : on.add(t); redraw(); },
    home: async (_, b, e) => { e.preventDefault(); report(); view = 'home'; await home(); if (location.hash !== '#drill') history.replaceState(null, '', '#drill'); redraw(); scrollTo(0, 0); },
    open: id => go('drill-open-' + id), pick: k => judge(cur().o[+k]), pass: () => judge(''), see: n => { i = +n; view = 'ask'; redraw(); scrollTo(0, 0); },
    next: () => { asking?.abort(); asking = null; if (D.done) { view = 'done'; redraw(); scrollTo(0, 0); return; } const k = D.items.findIndex((_, n) => n > i && !ans(n)), n = k < 0 ? D.items.findIndex((_, n) => !ans(n)) : k; if (n < 0) finish(); else { i = n; redraw(); scrollTo(0, 0); } },
    flag: () => { const a = ans(), q = cur(); a.void = !a.void; if (a.void && !a.ok) unbox(q); save(); redraw(); toast(a.void ? '這題不計分，也不寫入病歷' : '已照樣計分'); }, say: () => say(cur().a, { id: 'word' }).catch(() => {}),
    unread: () => reading?.ac.abort(), ask: askMore, hush: () => asking?.abort(),
    del: async (p, b) => { if (!twice(b)) return; await dropWork(p); await home(); redraw(); toast('已刪除'); },
  },
  input: { kana: v => { input = v; } }, change: { only: (v, a, el) => { only = el.checked; } },
  submit: { write: () => { const v = $('#dr-w').value.trim(); if (v.length < 4) { toast('先寫一句'); $('#dr-w').focus(); return; } judgeText(v); }, kana: () => { const v = $('#dr-in').value.trim(); if (v) judge(v); else $('#dr-in').focus(); } },
};
export default page;
addEventListener('pagehide', () => { if (view === 'ask' && D && !D.done) report(); });
addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey || view !== 'ask' || !D || !location.hash.startsWith('#drill') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || $('#sheet')?.open) return; const q = cur(), a = ans(); if (!a && '1234'.includes(e.key) && q.o[+e.key - 1]) judge(q.o[+e.key - 1]); else if (a && e.key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') page.acts.next(); });
