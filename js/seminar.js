import { $, html, raw, toast, uid, ago, day } from './dom.js';
import { store, saveText, flushNow, textNow } from './store.js';
import { book, unitFull, unitsOf, textsOf, go } from './live.js';
import { respond } from './oai.js';
import { cloud } from './cloud.js';
import { POINTS, noteKarte, karteSummary, saveWork, listWork, getWork, dropWork } from './karte-core.js';
import { TOOLS, runTool, findQuote, inText } from './works.js';
import { verify, segHtml, quoteLink, citeList, liveText } from './cite.js';
import { checked, obj, list, s, int, one } from './checked.js';
import { DATA } from './ai.js';
import { STUDENT, aiNote, delBtn, errBox, fence, job, oops, talkIn, twice } from './ai-kit.js';
// ゼミ：學生發表，兩個同學（一個重視本文，一個重視理論和背景）和教授輪流質疑，學生答辯，最後教授按大學演習的準則講評。

const WHO = {
  a: { n: '北川さん', d: '重視本文', role: '大學院生的北川。立場：一切由本文的字句出發。專挑學生的主張裏本文支持不到的地方、讀漏了的語句、同一句可以有的另一種讀法。不談理論，也不信作者自己的說明。' },
  b: { n: '南さん', by: 'claude', d: '重視理論與背景', role: '大學院生的南。立場：讀小說離不開語り、時代、社會、文類和讀者。質疑學生沒有說明的前提和概念的定義，問「為甚麼這個角度才看得見」。和北川意見不同，間中直接反駁北川剛才的說法。' },
  p: { n: '教授', d: '主持', role: '主持演習的教授。立場：不偏幫任何一方。指出問い是否立得穩、論證哪裏跳了一步、結論可以說到多遠，把討論帶回學生自己的主張。' },
};
const ORDER = { 3: ['a', 'b', 'p'], 6: ['a', 'b', 'p', 'b', 'a', 'p'] }, ME = '發表者';
let S = null, U = null, M = null, L = [], stage = 'pick', msg = '', open = new Set(), draft = '', seenU = 0, busyWeb = false, webText = '';
const redraw = () => page.draw?.(), work = job(redraw), mic = talkIn(redraw), key = () => 'sem-' + M.id;
const save = () => saveWork('seminar', S.id, (({ id, ...x }) => x)(S));
const mine = () => [S.resume, ...S.turns.filter(t => t.who === 'me').map(t => t.ja)].join('\n'), left = () => (ORDER[S.n] || ORDER[3]).length - S.turns.filter(t => t.who !== 'me').length;
const TEMPLATE = '【問い】\n\n【先に確認しておきたい読み】\n\n【本文の根拠】\n\n【主張】\n\n【まだ分からないこと】\n';
/** 正在讀的一篇；兩篇對讀的課，進度要寫明是哪一篇 */
const textId = () => S?.read.text || M.text, uptoOf = (id, done, part) => { const P = book.text[id]?.parts.length || 0, two = textsOf(M).length > 1; return !P ? '' : done || P < 2 && !two ? '全文' : (two ? `「${book.text[id].title}」` : '') + (P < 2 ? '，另一篇未讀完' : `第 ${part + 1} 節為止，共 ${P} 節`); };
const isGuide = () => M.mode === 'guide', mystery = () => /keigo|entame|ranpo|shinri/.test(M.id);

// —— 提示詞 ——
function scope() {
  const r = S.read, end = r.done ? '學生已經讀完，可以談結局。' : '學生未讀完：之後的情節、結局、真相、手法一律不提，也不要暗示後面有轉折；學生自己說起也只在他說過的範圍回應。';
  if (isGuide()) return `這一課的作品仍受著作權保護，本站沒有原文。不可以背誦或大段引用原文，也不要憑記憶寫出「原文」；引文只可以取自學生提供的段落。學生讀過的範圍：${fence('讀過', r.upto || '沒有說明')}\n只討論他讀過的作品和部分。${end}`;
  return M.mode === 'full' ? `本文收錄在本站，可以用 get_text（id：${textsOf(M).join('、')}）取原文核對，引文必須逐字取自原文。學生讀到：${r.upto || '全文'}。${r.done ? '可以談結局。' : end}` : '這一課是講義，沒有單一的本文。可以用 get_text 取講義內容；本文的例子用 search_works 找，不要憑記憶引用。';
}
const lesson = () => `課題：「${M.title}」${M.author ? `（${M.author}）` : ''}　${book.year[M.y].name}\n本課目標：${U.meate.ja}\n要求：${U.points.join('；')}\n課堂上的發問（供參考，不要照抄）：${(U.qs || []).slice(0, 5).map(q => q.q).join('　')}`;
const HONEST = '不可以編造論文、書名、學者、年份、版本或者作者的發言。沒有把握就只說研究的方向，不說「某某指出」。';
const TURN = obj({
  react: s('先用一兩句日文回應學生剛才的話：哪一點接受、哪一點仍然不夠。第一次發言就回應レジュメ'), quote_me: s('你要追究的那句話：由學生的レジュメ或答辯逐字抄錄，10–60 字，不可以改一個字'),
  quote_text: s('支持你質疑的本文：逐字抄錄，10–80 字；沒有原文可引就留空，不要憑記憶寫'), ask: s('一個問題，日文，只問一件事，要具體到學生知道應該回去看哪裏或者補甚麼'),
  zh: s('把 react 和 ask 的意思用繁體中文寫一次'), hint: s('學生答不到時的提示：可以由哪一處、用哪個角度想，中文一兩句，不給答案'),
});
/** 引文不是逐字的，叫模型更正；再錯就標明 */
async function wrongTurn(j) {
  const bad = []; if (!inText(j.quote_me, mine())) bad.push('quote_me 不是學生逐字說過的話，請由レジュメ或答辯重新抄錄'); if (j.quote_text && !await textAt(j.quote_text)) bad.push('quote_text 在本文找不到，請用工具核對後重抄，或者留空'); if (S.turns.some(t => t.ask === j.ask)) bad.push('這個問題已經問過'); return bad;
}
/** 引文在哪裏：學生貼的段落 → 'own'；本站原文 → 位置；找不到 → null */
async function textAt(q) { if (S.read.paste && inText(q, S.read.paste)) return 'own'; const r = await findQuote(q, { text: M.id, all: M.mode === 'lesson' }).catch(() => null); return r?.ok ? r.where : null; }
const record = () => `${fence('學生的レジュメ', S.resume)}${S.read.paste ? '\n' + fence('學生提供的作品段落', S.read.paste) : ''}${S.turns.length ? '\n' + fence('到目前為止的質疑和答辯', S.turns.map(t => `${t.who === 'me' ? ME : WHO[t.who].n}：${t.ja || `${t.react} ${t.ask}`}`).join('\n\n')) : ''}`;
async function next() {
  const who = ORDER[S.n][S.turns.filter(t => t.who !== 'me').length], me = S; if (!who) return judge(); msg = ''; const g = work.start(`${WHO[who].n}正在看你的發表，翻查根據`);
  try {
    const { json: j, bad, by } = await checked({
      by: WHO[who].by, task: 'seminar', model: 'best', effort: 'medium', schema: TURN, name: 'turn', signal: g, tools: [TOOLS.get_text, TOOLS.search_works, TOOLS.lookup], onTool: runTool, onStep: ({ name }) => work.say(name === 'get_text' ? `${WHO[who].n}正在翻本文` : `${WHO[who].n}正在查證`), context: await karteSummary(),
      system: `你在日本大學文學部的演習（ゼミ）裏扮演一個人，向發表的學生提出一個質疑。${STUDENT}
${lesson()}
${scope()}
在場的人：北川（重視本文）、南（重視理論與背景）、教授（主持）。三人立場不同，不會互相附和。
做法：
1. 先看學生最近一次的話有沒有真的回答上一條問題；避開了就直接指出。答得好就承認，然後推進到更深一步，不要為質疑而質疑。
2. 必須引用學生自己的話（quote_me），再指出它和本文、或者和他自己另一句話之間的距離。
3. 每次只問一條。問題要令他回到本文或者把概念說清楚，不問「你怎樣看」這種空泛的題目，也不問只有背景知識才答得到的冷知識。
4. 語氣是研究室裏認真而有禮的日文（です・ます），長度共四句以內。
5. 學生這次用中文答，就先回應內容，再在 react 最後用一句日文示範他的主張可以怎樣說（「〜ということですね」）；內容不因此看低。
${HONEST}${DATA}`,
      input: `${record()}\n\n你現在扮演：${WHO[who].role}\n${left() === 1 ? '這是今日最後一條問題，問最重要的一點。' : ''}`,
    }, wrongTurn); if (!work.done(g) || S !== me) return;
    const at = j.quote_text ? await textAt(j.quote_text) : null; S.turns.push({ who, react: j.react, ask: j.ask, zh: j.zh, hint: j.hint, qm: inText(j.quote_me, mine()) ? j.quote_me : '', qt: j.quote_text, at, off: bad.length ? 1 : 0, ...(by === 'claude' ? { by } : {}), t: Date.now() }); await save(); redraw(); $('.za:last-of-type')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (e) { if (work.done(g)) { msg = oops(e); redraw(); } }
}

// —— 講評 ——
const CRIT = ['問いの設定', '本文の根拠', '論証の筋道', '質疑への応答', '日本語の表現'], CZ = { 問いの設定: '問題是否清楚、值得問、範圍合適', 本文の根拠: '引用是否準確，能否支持主張', 論証の筋道: '由根據到結論有沒有跳步', 質疑への応答: '有沒有正面回答，能否因應質疑修正', 日本語の表現: '學術日文的準確、語域、簡潔' };
const JUDGE = obj({
  items: list(obj({ k: one(CRIT, '準則'), quote: s('作為根據的學生原話，逐字抄錄，10–60 字'), why: s('為甚麼給這個分數，中文一兩句，先說根據'), score: int('0–20', { minimum: 0, maximum: 20 }), next: s('下一次怎樣做得更好：一個具體動作，中文一句') }), 5, '五項準則各一次，按準則表的次序'),
  best: obj({ quote: s('今日最好的一句或一段，學生原話逐字'), why: s('好在哪裏，中文一句') }), weak: obj({ quote: s('最弱的一次回應，學生原話逐字'), why: s('弱在哪裏，中文一兩句'), better: s('示範：保留學生的立場，怎樣回答會更有力（日文，三句以內）') }),
  ja: s('教授在課堂最後說的總評，日文三至四句'), zh: s('總評的中文'), next: list(s('下一步要做的事，中文一句，要能今日開始'), 3),
  ways: list(obj({ t: s('可以發展成論文的方向，中文一句；只寫方向，不寫任何論文、書名、人名'), how: s('第一步怎樣做，中文一句'), words: s('在 CiNii、國立國會圖書館搜尋用的日文關鍵詞，兩三個，用空格分開') }), 3), points: POINTS,
});
/** 第二次評分：先逐條看質疑有沒有答到，準則次序倒轉，不寫評語 */
const JUDGE2 = obj({ replies: list(obj({ ask: s('三位的一條質疑，日文短句'), done: one(['正面回答', '部分回答', '沒有回答']), why: s('中文一句') }), 6, '按次序，每條質疑一項'), items: list(obj({ k: one([...CRIT].reverse(), '準則'), quote: s('作為根據的學生原話，逐字抄錄，10–60 字'), why: s('為甚麼給這個分數，中文一兩句，先說根據'), score: int('0–20', { minimum: 0, maximum: 20 }) }), 5, '五項準則各一次，按準則表的次序') });
/** 學生說的話之中，日文佔多少：一句之內有兩個假名就當作日文 → {ja 比例, zh 主要用中文的次數, n 發言次數} */
function mixed() { const share = t => { const S = String(t).match(/[^。！？!?\n]+/g) || [], n = S.reduce((a, x) => a + x.length, 0); return n ? S.filter(x => (x.match(/[ぁ-ゖ]/g) || []).length > 1).reduce((a, x) => a + x.length, 0) / n : 1; }, L = [S.resume, ...S.turns.filter(t => t.who === 'me').map(t => t.ja)]; return { ja: share(L.join('\n')), zh: L.filter(t => share(t) < 0.5).length, n: L.length }; }
const FAKE = /『[^』]+』|[（(]\s*[12]\d{3}\s*年?\s*[）)]|[12]\d{3}\s*年?\s*の?(?:論文|著|出版|刊)|(?:論文|著書|研究書)[「《]|(?:氏|教授|博士)(?:は|の|が|指出|認為)/;
async function judge() {
  const me = S; msg = ''; const g = work.start('教授正在重看今日的發表和答辯，分兩次評分再寫講評，約需一至兩分鐘');
  try {
    const mix = mixed(), own = mine(), base = { task: 'seminar', model: 'best', effort: 'high', signal: g, tools: M.mode === 'full' ? [TOOLS.get_text] : undefined, onTool: runTool, input: `${record()}\n程式量度（準確）：學生共發言 ${mix.n} 次，主要用中文的有 ${mix.zh} 次；日文約佔全部字數的 ${Math.round(mix.ja * 100)}%。` };
    const sys = order => `你是日本大學文學部主持演習的教授，現在為一次學生發表評分。${STUDENT}
${lesson()}
${scope()}
準則（每項 20 分）：${order.map(k => `${k}：${CZ[k]}`).join('；')}。
尺度：18–20 可以拿去學會發表；15–17 本科演習的優秀水平；12–14 合格，有明顯可以改善的地方；8–11 根據或論證不足；7 或以下未達到演習的要求。按真實的大學標準，不因為他是外國人或自學而放寬；日文小錯不影響理解的，只在「日本語の表現」扣分。
畫面准許他一時想不到日文就先用中文答：中文寫的部分，內容、根據、應對照評；「日本語の表現」只看日文部分，並在 why 寫明有幾次用了中文，日文少於一半時最高 10 分。`, end = `${HONEST}${DATA}`;
    const five = L => [...(new Set(L.map(x => x.k)).size !== 5 ? ['五項準則要各出現一次'] : []), ...L.filter(x => !inText(x.quote, own)).map(x => `「${x.quote.slice(0, 30)}」不是學生的原話`)];
    const [one1, two1] = await Promise.allSettled([checked({ ...base, schema: JUDGE, name: 'judge', system: `${sys(CRIT)}\n先為每項找學生的原話做根據，再定分。沒有回答到的問題要指出是哪一條。${end}` }, j => { const bad = five([...j.items, { k: j.items[0]?.k, ...j.best }, { k: j.items[0]?.k, ...j.weak }]); for (const w of j.ways) if (FAKE.test(w.t + w.how)) bad.push('ways 只可以寫研究方向，不可以寫論文、書名、年份或學者'); return bad; }),
      checked({ ...base, by: 'claude', schema: JUDGE2, name: 'judge_again', system: `${sys([...CRIT].reverse())}\n另有一位教授會獨立評分，你不會知道他的結果。先逐條列出三位的質疑和學生有沒有正面回答（replies），再為每項找學生的原話做根據，最後定分。${end}` }, j => five(j.items))]);
    if (one1.status === 'rejected') throw one1.reason; if (two1.reason?.code === 'cancelled') throw two1.reason;
    if (!work.done(g) || S !== me) return; const j = one1.value.json, k2 = two1.value?.json, cap = (k, n) => k === '日本語の表現' && mix.ja < 0.5 ? Math.min(10, n) : n, clean = x => ({ ...x, quote: inText(x.quote, own) ? x.quote : '' }), items = CRIT.map(k => j.items.find(x => x.k === k)).filter(Boolean).map(x => { const fit = y => cap(x.k, Math.max(0, Math.min(20, Math.round(+y.score || 0)))), y = k2?.items.find(y => y.k === x.k), a = fit(x), b = y ? fit(y) : a; return { ...clean(x), score: Math.round((a + b) / 2), ...(Math.abs(a - b) >= 5 ? { two: [{ score: a, why: x.why }, { score: b, why: y.why }] } : {}) }; }), total = Math.round(items.reduce((a, x) => a + x.score, 0) * 5 / Math.max(1, items.length));
    S.result = { ...j, items, total, twice: !!k2, duo: two1.value?.by === 'claude', best: clean(j.best), weak: clean(j.weak), ways: j.ways.filter(w => !FAKE.test(w.t + w.how)), points: undefined, at: Date.now() }; S.stage = 'done'; S.title = `${M.title}　${total} 分`; noteKarte({ kind: 'seminar', unit: M.id, points: j.points.filter(p => !p.quote || inText(p.quote, own)) }); await save(); redraw(); $('#koho')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (e) { if (work.done(g)) { msg = oops(e); redraw(); } }
}
const rank = n => n >= 90 ? 'S' : n >= 80 ? 'A' : n >= 70 ? 'B' : n >= 60 ? 'C' : 'D';
/** 上網找真的存在的研究：每一項都要有連結，沒有就說找不到 */
async function search() {
  const me = S; busyWeb = true; webText = ''; redraw(); const g = work.start('正在網上找真實存在的研究和資料');
  try {
    const r = await respond({ task: 'seminar', model: 'main', effort: 'medium', tools: [TOOLS.web], signal: g, onText: ({ text }) => { webText = liveText(text); const e = $('#sem-web'); if (e) e.textContent = webText; }, max: 6000,
      system: `你是大學圖書館的參考館員，替學生找先行研究。用網上搜尋，優先 CiNii、J-STAGE、大學機構典藏、國立國會圖書館、出版社。只列出你在搜尋結果裏真的見到的論文或書，最多五項，每項寫成：[標題](網址)　作者、年份（頁面有寫才寫）　和這個發表有甚麼關係，一句。找不到合適的就直接說找不到，並建議換甚麼關鍵詞。用繁體中文，標題保留日文。${DATA}`,
      input: `作品或課題：${M.title}${M.author ? `（${M.author}）` : ''}\n${fence('學生的發表', S.resume.slice(0, 1500))}\n可用的關鍵詞：${S.result.ways.map(w => w.words).join('／')}` });
    if (S !== me) return; S.refs = { segs: await verify(r.text, { cites: r.cites }), cites: r.cites, at: Date.now() }; await save();
  } catch (e) { msg = oops(e); } work.done(g); busyWeb = false; redraw();
}

// —— 流程 ——
async function start() {
  const text = draft.trim(), upto = $('#sem-upto')?.value.trim() ?? S.read.upto; S.read.upto = upto; if (text.replace(/【[^】]*】|\s/g, '').length < 40) { toast('先寫下問い、根據和主張，至少幾句'); return; } if (isGuide() && !upto) { toast('先寫下你讀過哪些作品、讀到哪裏'); $('#sem-upto')?.focus(); return; }
  mic.stop(); keep(); S.resume = text; S.stage = 'talk'; S.at = Date.now(); await save(); history.replaceState(null, '', '#seminar-open-' + S.id); scrollTo(0, 0); next();
}
function answer() { const t = draft.trim(); if (!t) { toast('先寫下你的回答'); $('#sem-a')?.focus(); return; } mic.stop(); S.turns.push({ who: 'me', ja: t, t: Date.now() }); draft = ''; S.draft = ''; save(); redraw(); left() > 0 ? next() : judge(); }
let nap; function keep() { clearTimeout(nap); if (S?.stage === 'prep' && M && draft !== TEMPLATE && (draft.trim() || store.notes[key()])) seenU = saveText(key(), draft, { title: M.title + '　レジュメ', y: M.y }, seenU); else if (S?.stage === 'talk' && S.draft !== draft) { S.draft = draft; save(); } }
const typed = v => { draft = v; clearTimeout(nap); nap = setTimeout(keep, 1500); };
const flush = () => { if (S && ['prep', 'talk'].includes(S.stage)) { keep(); flushNow(); } }; addEventListener('pagehide', flush);
const words = () => [M.title, M.author, ...U.words.slice(0, 20).map(w => w.w)].filter(Boolean);

// —— 畫面 ——
const turnHtml = (t, i) => t.who === 'me' ? html`<div class="za me"><b>你</b><div><p lang="ja" class="said">${t.ja}</p></div></div>`
  : html`<div class="za"><b lang="ja">${WHO[t.who].n}<small lang="zh-Hant-HK">${WHO[t.who].d}${t.by ? '・Claude' : ''}</small></b><div><p lang="ja">${t.react}</p>${t.qm ? html`<p class="dim">你說：「<span lang="ja">${t.qm}</span>」</p>` : ''}${t.qt ? html`<p>${t.at && t.at !== 'own' ? quoteLink(t.qt, t.at) : html`<span class="cite ${t.at ? '' : 'bad'}"><span lang="ja">「${t.qt}」</span><small>${t.at ? '你提供的段落' : '未能在本文找到，不可當作原文'}</small></span>`}</p>` : ''}<p lang="ja"><b>${t.ask}</b></p>
    <div class="row">${[['zh', '中文', '收起中文'], ['hint', '給我提示', '收起提示']].map(([k, on, off]) => html`<button class="quiet" data-act="seminar.see" data-arg="${k + i}" aria-expanded="${open.has(k + i)}">${open.has(k + i) ? off : on}</button>`)}</div>${open.has('zh' + i) ? html`<p class="dim">${t.zh}</p>` : ''}${open.has('hint' + i) ? html`<p class="dim"><b>提示</b>　${t.hint}</p>` : ''}</div></div>`;
const head = () => html`<p><a href="#seminar" data-act="seminar.list">← ゼミ</a>　<a href="#u-${M.id}">${book.year[M.y].name}「<span lang="ja">${M.title}</span>」</a></p>`;
function prep() {
  const T = M.mode === 'full' ? book.text[textId()] : null, P = T?.parts.length || 0;
  return html`<div class="band"><div class="in" style="max-width:860px">${head()}<h1 lang="ja">${M.title}　ゼミ</h1><p style="margin:10px 0 4px" lang="ja">${U.meate.ja}</p><p class="dim">${U.meate.zh}</p>
    <p>先交レジュメ（或者直接說出來），然後北川、南兩位同學和教授輪流質疑，你逐條答辯，最後教授講評。用日文最好；一時想不到日文，可以用中文先答。</p>
    ${isGuide() ? html`<label for="sem-upto"><b>你讀過哪些作品、讀到哪裏</b></label><input type="text" id="sem-upto" data-input="seminar.upto" value="${S.read.upto}" placeholder="例：『ノルウェイの森』上卷讀完；〈螢〉全文"><label class="row" style="min-height:44px;flex-wrap:nowrap"><input type="checkbox" data-change="seminar.done" ${raw(S.read.done ? 'checked' : '')}><span>上面寫的已經讀完，可以談結局${mystery() ? '和真相' : ''}</span></label><details ${raw(S.read.paste ? 'open' : '')}><summary>貼上想討論的段落（可選）</summary><label class="sr" for="sem-paste">作品段落</label><textarea id="sem-paste" lang="ja" rows="4" data-input="seminar.paste">${S.read.paste}</textarea><p class="note">只存在你自己的後端，並送去 OpenAI（接上了 Claude 的話，也會送去 Anthropic）作今次討論。同學和教授只會引用這裏的文字。</p></details>`
      : T ? html`<label class="row" style="min-height:44px;flex-wrap:nowrap"><input type="checkbox" data-change="seminar.done" ${raw(S.read.done ? 'checked' : '')}><span>${textsOf(M).length > 1 ? textsOf(M).map(t => `「${book.text[t].title}」`).join('') : '全文'}已經讀完，可以談結局</span></label>${!S.read.done && P > 1 ? html`<label for="sem-part">${textsOf(M).length > 1 ? html`「<span lang="ja">${T.title}</span>」` : ''}讀到</label> <select id="sem-part" data-change="seminar.part" style="width:auto;max-width:100%">${T.parts.map((p, i) => html`<option value="${i}" ${raw(S.read.part === i ? 'selected' : '')}>第 ${i + 1}／${P} 節${p[0] ? '　' + p[0] : ''}</option>`)}</select>` : ''}` : ''}
    ${U.qs?.length ? html`<details><summary>不知道怎樣定題目</summary><ul style="padding-inline-start:20px">${U.qs.map(q => html`<li><span lang="ja">${q.q}</span><br><span class="dim">${q.z}</span></li>`)}</ul></details>` : ''}
    <label for="sem-r"><b>レジュメ</b></label><textarea id="sem-r" lang="ja" rows="14" data-input="seminar.text" spellcheck="false">${draft}</textarea><div class="row" style="margin:8px 0">${mic.view('seminar.mic')}</div>
    <div class="row pick" role="group" aria-label="長短">${[[3, '短', '3 條質疑'], [6, '標準', '6 條質疑']].map(([n, t, d]) => html`<button data-act="seminar.n" data-arg="${n}" aria-pressed="${S.n === n}">${t}<small>${d}</small></button>`)}</div><button class="pri" data-act="seminar.start" ${raw(mic.on ? 'disabled' : '')}>開始發表</button></div></div>`;
}
function talk() {
  const wait = S.turns.length && S.turns[S.turns.length - 1].who !== 'me', n = ORDER[S.n].length, k = n - left();
  return html`<div class="band"><div class="in" style="max-width:860px">${head()}<h1 lang="ja">${M.title}　ゼミ</h1><p class="note">${S.stage === 'done' ? day(S.at) : `質疑 ${k}／${n}`}　同學和教授都由 AI 扮演，引文已由程式核對</p>
    <div class="za me"><b>你<small>發表</small></b><div>${S.stage === 'done' || S.turns.length > 2 ? html`<details><summary>レジュメ</summary><p lang="ja" class="said">${S.resume}</p></details>` : html`<p lang="ja" class="said">${S.resume}</p>`}</div></div>
    ${S.turns.map(turnHtml)}${S.stage === 'done' ? verdict() : ''}${work.on && !busyWeb ? work.view('seminar.stop') : ''}${errBox(msg)}
    ${S.stage !== 'talk' || work.on ? '' : wait ? html`<div style="margin-top:14px"><label for="sem-a"><b>你的答辯</b></label><textarea id="sem-a" lang="ja" rows="5" data-input="seminar.text" spellcheck="false">${draft}</textarea><div class="row" style="margin-top:8px"><button class="pri" data-act="seminar.answer" ${raw(mic.on ? 'disabled' : '')}>回答</button>${mic.view('seminar.mic')}${k >= 2 && left() > 0 ? html`<button class="quiet" data-act="seminar.finish">到此為止，請教授講評</button>` : ''}</div></div>` : html`<button class="pri" data-act="seminar.go">${left() > 0 ? '繼續' : '請教授講評'}</button>`}</div></div>`;
}
function verdict() {
  const r = S.result; return html`<section class="paper" id="koho" style="margin-top:22px"><div class="row sp"><h2 lang="ja" style="margin:0">講評</h2><span><b class="mk">${rank(r.total)}</b>　<b>${r.total}</b>／100</span></div><p lang="ja" class="kyo red" style="font-size:19px;margin-top:10px">${r.ja}</p><p class="dim">${r.zh}</p>
    ${r.items.map(x => html`<div class="q"><div class="row sp"><b lang="ja">${x.k}</b><span class="num"><b class="red">${x.score}</b>／20</span></div>${x.quote ? html`<p class="dim">「<span lang="ja">${x.quote}</span>」</p>` : ''}<p>${x.two ? html`兩次評分相差較大。${r.duo ? 'GPT' : '一次'} ${x.two[0].score} 分：${x.two[0].why}<br>${r.duo ? 'Claude' : '另一次'} ${x.two[1].score} 分：${x.two[1].why}` : x.why}</p><p><b>下次</b>　${x.next}</p></div>`)}
    <div class="q">${r.best.quote ? html`<p><b>今日最好的一句</b>　「<span lang="ja">${r.best.quote}</span>」</p><p class="dim">${r.best.why}</p>` : ''}<p><b>可以答得更好</b>　${r.weak.quote ? html`「<span lang="ja">${r.weak.quote}</span>」` : ''}</p><p class="dim">${r.weak.why}</p><p lang="ja">${r.weak.better} <small class="tag" lang="zh-Hant-HK">AI 示範</small></p></div>
    <div class="q"><b>接着做</b><ol style="padding-inline-start:22px;margin:6px 0">${r.next.map(x => html`<li>${x}</li>`)}</ol></div>
    ${r.ways.length ? html`<div class="q"><b>可以發展的方向</b>${r.ways.map(w => html`<p style="margin:8px 0 0">${w.t}<br><span class="dim">${w.how}　搜尋：<span lang="ja">${w.words}</span></span></p>`)}</div>` : ''}
    ${aiNote(`分數和意見是 AI 的判斷，${r.twice === false ? '這次只評到一次' : r.duo ? '由 GPT 和 Claude 各自評分再取平均' : r.twice ? '分開評了兩次再取平均' : '只評了一次'}；引用你的話已逐字核對。`)}<div class="q"><b>先行研究</b>${S.refs ? html`<div class="said" style="margin-top:6px">${segHtml(S.refs.segs)}</div>${citeList(S.refs.cites)}<p class="note">連結由網上搜尋得來，引用之前要自己打開核對。</p>` : html`<p class="note">方向不等於文獻。要找真的論文，請老師上網搜尋，每一項都會附連結。</p>`}${busyWeb ? html`<div class="said" id="sem-web">${webText}</div>${work.view('seminar.stop')}` : html`<button data-act="seminar.search">${S.refs ? '再找一次' : '上網找先行研究'}</button>`}</div></section>
    <div class="row" style="margin-top:16px"><button class="pri" data-act="seminar.talk">用說話再答辯一次</button><button data-act="seminar.again">改好レジュメ再發表</button><a class="btn" href="#karte">看病歷</a></div>`;
}
const pickList = () => html`<div class="band"><div class="in"><h1>ゼミ</h1><p style="max-width:44em;margin-top:8px">大學的演習：你發表自己的讀法，兩個立場不同的同學和教授輪流質疑，你答辯，最後教授評分。</p>
  ${L.length ? html`<h2 style="margin-top:22px">以前的發表</h2><ul class="rows lk">${L.slice(0, 12).map(x => html`<li><a class="grow" href="#seminar-open-${x.id}"><span lang="ja">${x.title}</span><span class="note">${ago(x.at)}${x.data.stage === 'done' ? '' : '　未完，可以繼續'}</span></a>${delBtn('seminar.del', x.path)}</li>`)}</ul>` : ''}
  <h2 style="margin-top:22px">選一個課題</h2>${book.years.filter(y => y.id[0] === 'u').map(y => html`<details ${raw(y.id === store.prefs.year || store.prefs.year[0] !== 'u' && y.id === 'u1' ? 'open' : '')}><summary>${y.name}</summary><div class="stage">${unitsOf(y.id).filter(u => u.id !== 'u1-guidance').map(u => html`<a class="unit" href="#seminar-${u.id}"><span class="t" lang="ja">${u.title}</span><span class="a" lang="ja">${u.author}</span></a>`)}</div></details>`)}</div></div>`;
const page = {
  async enter(arg) {
    arg = String(arg || '').split('--')[0]; msg = ''; const id = arg.startsWith('open-') && arg.slice(5); if (id && S?.id === id) return;
    if (id) { const d = await getWork('seminar', id); if (d && book.unit[d.unit]) { M = book.unit[d.unit]; U = await unitFull(M.id); S = { ...d, id }; draft = S.draft || ''; open.clear(); stage = 'on'; return; } toast('找不到這一次'); }
    if (book.unit[arg]) {
      if (work.on && M?.id === arg) return; M = book.unit[arg]; U = await unitFull(arg); const n = store.notes[key()], L = textsOf(M), id = textNow(M), t = store.prog['t-' + id], done = L.length > 0 && L.every(x => Object.keys(store.prog['t-' + x]?.read || {}).length >= book.text[x].parts.length), at = t?.part || 0; seenU = n?.u; draft = n?.text || TEMPLATE; open.clear(); stage = 'on';
      S = { id: uid(), unit: M.id, title: M.title, at: Date.now(), stage: 'prep', n: 6, resume: '', turns: [], read: { upto: uptoOf(id, done, at), ...(L.length > 1 ? { text: id } : {}), part: at, done, paste: '' } }; return;
    }
    S = null; stage = 'pick'; L = await listWork('seminar');
  },
  render: () => stage === 'pick' || !S ? pickList() : S.stage === 'prep' ? prep() : talk(),
  leave() { mic.stop(); work.stop(); busyWeb = false; if (cloud.in) { flush(); return; } if (S?.stage === 'prep') keep(); S = null; stage = 'pick'; L = []; },
  acts: {
    n: n => { S.n = +n; redraw(); }, start, answer, go: next, finish: () => { mic.stop(); if (draft.trim()) S.turns.push({ who: 'me', ja: draft.trim(), t: Date.now() }); draft = S.draft = ''; judge(); }, stop: () => { work.stop(); busyWeb = false; redraw(); }, search,
    see: k => { open.has(k) ? open.delete(k) : open.add(k); redraw(); }, mic: a => mic.press(a, t => { draft = (draft.trim() ? draft.replace(/\s+$/, '') + '\n' : '') + t; typed(draft); }, words()),
    again: () => { seenU = saveText(key(), S.resume, { title: M.title + '　レジュメ', y: M.y }, store.notes[key()]?.u); go('seminar-' + M.id); }, list: (_, b, e) => { e.preventDefault(); go('seminar'); }, talk: () => import('./live-class.js').then(m => m.openLive({ unit: M.id, type: 'shimon', topic: S.resume })),
    del: async (p, b) => { if (!twice(b)) return; await dropWork(p); L = await listWork('seminar'); redraw(); toast('已刪除'); },
  },
  input: { text: typed, upto: v => { S.read.upto = v; }, paste: v => { S.read.paste = v.slice(0, 6000); } },
  change: { done: (v, a, el) => { S.read.done = el.checked; if (M.mode === 'full') S.read.upto = uptoOf(textId(), el.checked, S.read.part); redraw(); }, part: v => { S.read.part = +v; S.read.upto = uptoOf(textId(), false, +v); } },
};
export default page;
