import { $, $$, html, raw, put, toast, ago, uid, hash } from './dom.js';
import { store, tally } from './store.js';
import { book, load, unitFull, textsOf, go } from './live.js';
import { cloud, onCloud } from './cloud.js';
import { WHO, DATA, quote } from './ai.js';
import { AWAY, aiNote, delBtn, doing, errBox, oops, twice, waiting } from './ai-kit.js';
import { askView } from './ask-box.js';
import { checked, s, int, bool, one, list, obj } from './checked.js';
import { TOOLS, runTool, findQuote, examples, inText, flat, catalogue } from './works.js';
import { citeActs, parasIn, parasOf, quoteLink, turnHtml } from './cite.js';
import { AHEAD, noteKarte, karteSummary, readUpto, saveWork, listWork, getWork, dropWork, POINTS } from './karte-core.js';
import { rb, plainOf, furiClass, kyo, firstSeen, shown } from './reader.js';
import { look } from './dict.js';
import { hasKanji, pitch, ruby, toHira, CHUNK, ENDS } from './jp.js';
import { tokenize } from './tok.js';
import { say, speaking, hush } from './voice.js';
import { unlock } from './player.js';
import { isHist, kotenSay, sayPlain, sayTokens, yomiReady } from './yomi.js';
// 精讀與提問。#seidoku（清單和貼文）、#seidoku-<課 id 或 t-課文 id>--<節>--<句>（選句）、#seidoku-s-<存檔>、#seidoku-c-<對話>
// 一次精讀分三個請求同時做：甲＝翻譯和骨架，乙＝難點，丙＝語感與對照；各自核對，各自出現，可以離開再回來。

// —— 提示詞和格式 ——
const ROLES = ['主語', '主題', '述語', '目的語', '連用修飾', '連体修飾', '並立', '接続語', '独立語'];
const OMIT = ['主語', '目的語', '述語', '其他'], KIND = ['文法', '助詞', '省略', '語彙', '敬語', '修辭', '古文文法'];
const BREAK = list(obj({ s: s('原文的字面，逐字'), r: s('現代假名讀音'), pos: s('品詞，例如 動詞、形容詞、助動詞、係助詞、格助詞、連体詞'), conj: s('活用の種類和活用形，例如「ラ行四段・連用形」；不活用就留空'), base: s('終止形；不活用就留空'), mean: s('這裏的意思或用法，例如「過去・詠嘆」「主格」，中文或日文短語') }), 0, '品詞分解：全句逐詞，助詞和助動詞也要分開，標點不用列');
const S1 = (old, mine) => obj({
  ...(mine ? { mine: obj({ verdict: one(['讀對了', '大致讀對', '有誤解']), why: s('對照原文的哪幾個字，說明他讀對或讀錯了甚麼，兩三句'), points: POINTS }) } : {}),
  literal: s('直譯：貼住日文次序，補上的字放在（ ）'), natural: s('自然中譯，香港書面語'),
  sentences: list(obj({ chunks: list(obj({ n: int('文節編號，由 0 起'), ja: s('文節，逐字照抄，標點歸前一個文節'), role: one(ROLES), to: int('修飾哪一個文節的編號；最後的述語、獨立語寫 -1') })), omitted: list(obj({ what: one(OMIT), who: s('略去的是誰或甚麼（日文）'), why: s('根據哪個字看得出，中文一句') }), 3) })),
  ...(old ? { words: BREAK } : {}),
});
const P1 = old => `任務：學生選中一段，請做精讀的第一部分：翻譯和句子骨架。
一、literal 直譯：貼住日文的次序和結構，讓學生看到每一塊對應哪裏，生硬也不要緊；日文沒有說出來的主語、賓語放在（ ）裏補上。
二、natural 自然中譯：香港書面語，保留說話人的語氣、敬語顯示的關係和視點，不加原文沒有的意思。
三、sentences 句子骨架：每一句分開寫。先切成文節（可以加「ね」停頓的單位；「〜ている」「〜てしまう」「〜かもしれない」這類補助成分和前面合成一個文節）。chunks 要逐字照抄，全句接起來和原文一字不差。to 寫這個文節修飾（係る）哪一個文節：主語、目的語、連用修飾係向述語，連体修飾係向它修飾的名詞；日文一般向後修飾，倒裝句除外，不要造成循環。「〜は」提示主題寫「主題」，「〜が」等寫「主語」。
四、omitted：這一句略去了誰。用敬語、授受動詞、て形的主語是否轉換、上文來判斷，寫出根據；沒有略去就空陣列。
${old ? '五、words 品詞分解：按學校文法逐詞拆開，助動詞寫明意味和活用形（例如「けり」：過去・詠嘆、終止形）。同形的助詞助動詞（に、なり、ぬ、る・れ）要判斷是哪一個，在 mean 寫明。有「本站讀法」時讀音照它。\n' : ''}如果附有學生自己的理解，先判斷他讀對了沒有，指出是原文哪幾個字，再翻譯；他用詞不同而意思對，就算讀對。
不確定的地方在譯文後用（或作……）寫出另一個讀法，不要裝作肯定。
${AHEAD}附在後面的「後文」只供你判斷句子的意思，不要說出來。${DATA}`;
const S2 = obj({
  points: list(obj({ target: s('句中的字，逐字抄錄'), kind: one(KIND), what: s('這裏是甚麼意思，中文'), why: s('為甚麼用它：用這一句的內容說明，不要只報文法名稱'), swap: s('換成最易混淆的另一個說法，意思會怎樣變；沒有可比就留空'), word: s('kind 是語彙時寫辭書形，其他留空'), reading: s('該詞的平假名讀音；其他留空'), sure: bool('有把握就 true') }), 6),
  task: obj({ q: s('一條可以馬上做的小練習：用這段學到的一點改寫或造句，或判斷換了助詞之後的意思'), a: s('參考答案和一句說明') }),
});
const P2 = `任務：學生選中一段，請挑出真正難的地方逐個講解。
對象已有 N1，識漢字：不要講他早就識的單詞和基本文法。優先次序：一、令整句意思讀錯的地方（主語轉換、修飾範圍、否定的範圍、省略）；二、助詞為甚麼是這一個；三、書面語或舊式文法；四、和中文同形而意思或語感不同的漢語；五、和語動詞的準確意思。最多六點，寧少勿濫，沒有難處就少寫。
每一點的 target 要逐字抄自選中的段落。why 要用這一句的內容說明，例如「用『に』不用『を』，因為……」。swap 只寫最值得比較的一個。
讀音、聲調、詞義先用 lookup 查字典；需要前後文就用 get_text。沒有把握的 sure 寫 false 並在 what 寫明不確定甚麼。
${AHEAD}附在後面的「後文」只供你判斷句子的意思，不要說出來。${DATA}`;
const S3 = obj({
  tone: list(obj({ target: s('句中的用詞或寫法，逐字抄錄'), alt: s('換成的另一個說法（日文）'), diff: s('語感有甚麼分別：語域、遠近、感情、書面還是口語，中文兩三句'), seen: list(obj({ quote: s('作品中的真實例句，逐字抄自工具結果'), note: s('這句說明了甚麼，中文一句') }), 3) }), 4),
  contrast: list(obj({ lang: one(['粵語', '韓語', '中文書面語']), point: s('對照怎樣幫助理解，中文兩句以內') }), 3),
});
const P3 = `任務：學生選中一段，請講語感。
一、tone：選二至四個最能看出作者選詞的地方，說明換成另一個意思相近的說法，語氣會怎樣變。每一處先用 search_works 找這個詞和對照的說法在其他作品的真實用例（同一作者或同時代的優先），抄一至三句放在 seen。seen 的句子必須和工具結果一字不差，網頁會逐字核對；找不到合適的就空陣列，不要自己作句子。
二、contrast：只在真的能幫他看懂時，才和粵語、中文書面語或韓語對照（例如同形異義的漢詞、「は」和韓語「은/는」、粵語句末助詞和日文終助詞）；沒有幫助就空陣列，不要勉強。
target 要逐字抄自選中的段落。語感的判斷要說出根據，不肯定就寫不肯定。
${AHEAD}${DATA}`;

// —— 程式核對 ——
const bare = x => flat(x).replace(/[、。,.!?！？「」()（）…\-~・:;]/g, '');
export function checkBones(json, text) {
  const bad = [], all = json.sentences.map(x => x.chunks.map(c => c.ja).join('')).join(''); if (bare(all) !== bare(text)) bad.push(`sentences 的 chunks 接起來和原文不同。原文：「${text}」；你寫的：「${all}」`);
  json.sentences.forEach((x, i) => {
    const N = x.chunks.map(c => c.n), S = new Set(N), at = `第 ${i + 1} 句`; if (!N.length) return bad.push(at + '沒有文節'); if (S.size !== N.length) bad.push(at + '的編號重複');
    for (const c of x.chunks) { if (c.to !== -1 && !S.has(c.to)) bad.push(`${at}「${c.ja}」的 to 是不存在的編號 ${c.to}`); if (c.to === c.n) bad.push(`${at}「${c.ja}」指向自己`); }
    if (!x.chunks.some(c => c.to === -1)) bad.push(at + '沒有最後的述語（to 為 -1）'); else for (const c of x.chunks) { let k = c, n = 0; while (k && k.to !== -1 && n++ <= N.length) k = x.chunks.find(y => y.n === k.to); if (n > N.length) { bad.push(at + '的修飾關係成了循環'); break; } }
  });
  if (json.words && bare(json.words.map(w => w.s).join('')) !== bare(text)) bad.push(`words 接起來和原文不同：「${json.words.map(w => w.s).join('')}」`); return bad;
}
const lost = (L, text) => L.filter(x => !inText(x.target, text) && !text.includes(x.target)).map(x => `target「${x.target}」不在選中的段落裏，請逐字抄錄`);
/** 讀音以課文的注音和字典為準；同時取聲調 */
async function dictFix(points, marks = []) {
  const segs = marks.flatMap(m => [...m.matchAll(/\{([^{}:;]+)[:;]([^{}]+)\}/g)].map(x => [x[1], toHira(x[2])]));
  for (const p of points) {
    if (!p.word) continue; const said = toHira(p.reading || ''), near = segs.find(([b]) => p.word.startsWith(b)), fits = r => !near || toHira(r).startsWith(near[1]); const L = await look(p.word).catch(() => []), all = L.flatMap(e => e.r.map(r => ({ r, p: e.p })));
    const e = all.find(x => toHira(x.r) === said && fits(x.r)) || all.find(x => fits(x.r)) || (near?.[0] === p.word ? { r: near[1], p: -1 } : all.find(x => toHira(x.r) === said) || all[0]); if (!e) continue; if (said && toHira(e.r) !== said) p.was = p.reading; p.reading = e.r; p.p = e.p;
  } return points;
}
/** 語感一層的例句：核對到的附出處，核對不到的丟掉 */
async function realOnly(tone) { for (const t of tone) { const L = []; for (const x of t.seen) { const r = await findQuote(x.quote, { all: true }).catch(() => null); if (r?.ok) L.push({ quote: r.exact, note: x.note, w: r.where }); } t.seen = L; } return tone; }

// —— 狀態 ——
let view = 'home', src = null, S = [], sel = null, cur = null, saved = [], ac = null, busy = '', free = { text: '', title: '', old: false }, chat = null, jump = false;
const gradeOf = y => book.year[y]?.g || 9, draw = () => page.draw?.(), fresh = c => cur === c && view === 'read' && /^#seidoku/.test(location.hash);
const keep = c => saveWork('read', c.id, { at: c.at, title: c.title, unit: c.unit, src: c.src, text: c.text, m: c.m || null, rub: c.rub || null, yomi: c.yomi || null, before: c.before, after: c.after, old: c.old, mine: c.mine, hint: c.hint, r1: c.r1 || null, r2: c.r2 || null, r3: c.r3 || null, off: c.off || null, chat: c.chat || [] });
onCloud(() => { if (!cloud.in) { ac?.abort(); cur = null; saved = []; chat = null; view = 'home'; } });
/** 由其他頁帶一句過來：startWith({text, ctx, title, unit, y, old}) */
export function startWith({ text, ctx = '', title = '', unit = '', y = '', old = false }) { const i = ctx.indexOf(text); begin({ text, before: i > 0 ? ctx.slice(0, i) : '', after: i >= 0 ? ctx.slice(i + text.length) : '', unit, old, src: { title, y: y || book.unit[unit]?.y || '' } }); go('seidoku-new'); }
/** 課文頁上看得見的第一句 → 精讀的網址 */
function hereLink() {
  const [a, n] = location.hash.slice(1).split('--'), id = a.replace(/^[ut]-/, ''), box = $('#txt') || $('.txt'), line = box ? firstSeen(box) : 0;
  if (!/^[ut]-/.test(a) && shown()) { openOwn(shown(), line); return 'seidoku-own'; } // 自己的書：貼文、影相
  const u = book.unit[id], now = shown()?.id; if (u && now !== u.text && textsOf(u).includes(now)) return `seidoku-t-${now}--${$('#part')?.value || 0}--${line}`; /* 兩篇對讀的課，看的是第二篇 */ const part = a[0] === 't' ? n ?? store.prog['t-' + id]?.part ?? 0 : u?.mode === 'koten' ? '' : store.prog['t-' + u?.text]?.part ?? 0; return `seidoku-${a[0] === 't' ? 't-' : ''}${id}--${part}--${line}`;
}
function begin(o) { cur = { id: uid(), at: Date.now(), title: o.text.replace(/\s/g, '').slice(0, 28), mine: '', hint: '', chat: [], state: 'ask', ...o }; view = 'read'; }

/** 一節原文 → 句子。S[i] = {m, s, para, line, head} */
const SENT = /[^。！？]*[。！？]+[」』）]*|[^。！？]+$/g;
async function openText(id, part, line) {
  const u = book.unit[id], koten = u?.mode === 'koten', tid = koten ? id : u ? u.text : id; const t = koten ? null : book.text[tid]; if (!koten && !t) return false;
  const full = koten ? (await unitFull(id)).text : null, n = koten ? full.length : t.parts.length; if (koten && part == null && line != null) { let k = 0; part = Math.max(0, full.findIndex(x => (k += x.ja.length) > line)); } part = Math.max(0, Math.min(n - 1, part || 0)); const P = await parasOf(tid, part), y = u?.y || book.unit[t?.unit]?.y || (t?.g > 12 ? 'u2' : 'h1');
  src = { id: tid, arg: koten || u ? id : 't-' + id, part, n, koten, unit: u ? id : t?.unit || '', y, title: koten ? u.title : t.title, head: koten ? full[part].t : t.parts[part]?.[0] || '', heads: koten ? full.map(x => x.t) : t.parts.map((p, i) => `${i + 1}／${n}${p[0] ? '　' + p[0] : ''}`), author: koten ? u.author : t.author, notes: koten ? full[part].notes || [] : [], back: koten || u ? '#u-' + id : `#t-${id}--${part}`, old: koten || tid === 'maihime' };
  fill(P, line, koten ? full.slice(0, part).reduce((a, x) => a + x.ja.length, 0) : 0, koten); return true;
}
/** 段落 → 可以選的句子，並選中 line 那一句。k：第一句的編號 */
function fill(P, line, k = 0, koten = false) {
  S = []; let want = -1;
  P.forEach((p, pi) => { if (!p.s) { if (koten) k++; return; } const L = koten ? [p.m] : p.m.match(SENT) || [p.m]; for (const m of L) { const b = plainOf(m); if (!b.trim()) continue; const lines = koten ? 0 : (m.match(CHUNK) || [m]).filter(c => ENDS.test(c)).length; if (line != null && want < 0 && k + Math.max(1, lines) > line) want = S.length; S.push({ m, s: b, para: pi, line: k, yomi: p.yomi, h: p.h }); k += lines; } k++; });
  sel = want >= 0 ? [want, want] : null; jump = !!sel; view = 'pick';
}
/** 畫面上自己的書（貼文讀解、影相）→ 選句 */
function openOwn(x, line) { src = { id: '', arg: 'own', part: 0, n: 1, koten: false, unit: '', y: x.y || 'u3', title: x.title, head: '', heads: [], author: '', notes: [], back: location.hash, old: false }; fill(parasIn(x.data), line); }

const page = {
  async enter(arg) {
    const [a, p, l] = arg.split('--'); if (!a) { view = 'home'; free.unit = ''; saved = [...await listWork('read'), ...await listWork('talk')].sort((x, y) => y.at - x.at); return; }
    if (a === 'own') { if (src?.arg !== 'own') go('seidoku'); else view = 'pick'; return; }
    if (a === 'new') { if (!cur) { go('seidoku'); } else view = 'read'; return; }
    if (a.startsWith('s-')) { const id = a.slice(2); if (cur?.id !== id) { const d = await getWork('read', id); if (!d) { toast('這份精讀已經刪除'); go('seidoku'); return; } cur = { ...d, id, state: 'done' }; } view = 'read'; return; }
    if (a.startsWith('c-')) { const d = await getWork('talk', a.slice(2)); if (!d) { toast('這段對話已經刪除'); go('seidoku'); return; } chat = { ...d, id: a.slice(2) }; view = 'talk'; return; }
    if (!await openText(a.replace(/^t-/, ''), p == null || p === '' ? book.unit[a]?.mode === 'koten' ? null : store.prog['t-' + (book.unit[a]?.text || a.replace(/^t-/, ''))]?.part : +p, l == null ? null : +l)) { if (!book.unit[a]) { go('seidoku'); return; } view = 'home'; free.unit = a; free.title ||= book.unit[a].title; saved = (await listWork('read')).filter(x => x.unit === a); }
  },
  render: () => html`<div class="band"><div class="in" style="max-width:820px">${VIEW[view]()}</div></div>`,
  mount() { $$('.sd-bone').forEach(arcs); if (view === 'pick') { bar(); if (jump) { jump = false; setTimeout(() => $('.sd-sen.on')?.scrollIntoView({ block: 'center' })); } } for (const e of $$('[role=button][data-act]')) e.onkeydown = k => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); e.click(); } }; },
  leave() { if (speaking() === 'seidoku') hush(); },
  input: { mine: v => { if (cur) cur.mine = v; }, free: v => { free.text = v; }, title: v => { free.title = v; } },
  change: { part: v => go(`seidoku-${src.arg}--${v}`), old: (v, a, e) => { free.old = e.checked; }, bd: (v, a, e) => { cur.old = e.checked; } },
  submit: {},
};
export default page;

// —— 畫面 ——
const nameOf = x => [x.author, x.title].filter(Boolean).join('　');
const VIEW = {
  home: () => html`${free.unit ? html`<p><a href="#u-${free.unit}">← ${book.unit[free.unit].title}</a></p>` : ''}<h1>精讀與提問</h1><p style="margin:10px 0 18px;max-width:46em">選一句或一小段，老師會拆開來講：怎樣譯、骨架怎樣、難在哪裏、為甚麼用這個詞。課文和作品可以在閱讀頁按「精讀」；手上的書可以貼在這裏，只存在你自己的帳戶。</p>
    <label for="free">貼上日文（一次最多 400 字）</label><textarea id="free" lang="ja" rows="4" data-input="seidoku.free" placeholder="例）下人の行方は、誰も知らない。">${free.text}</textarea>
    <label for="ftitle" style="display:block;margin-top:10px">出自（可留空）</label><input type="text" id="ftitle" data-input="seidoku.title" value="${free.title}" placeholder="作者、書名"><label class="row" style="margin:10px 0"><input type="checkbox" data-change="seidoku.old" ${raw(free.old ? 'checked' : '')}><span>是古文，要品詞分解</span></label><button class="pri" data-act="seidoku.paste">精讀</button>
    <h2 style="margin-top:34px">讀過的</h2>${saved.length ? html`<ul class="rows lk">${saved.map(x => html`<li><a href="#seidoku-${x.type === 'talk' ? 'c' : 's'}-${x.id}" class="grow"><span lang="ja">${x.title || '（沒有標題）'}</span><span class="note">${x.type === 'talk' ? '問老師的對話' : '精讀'}　${x.data?.src?.title || book.unit[x.unit]?.title || ''}　${ago(x.at)}</span></a>${delBtn('seidoku.drop', x.path)}</li>`)}</ul>` : html`<p class="note">還未有精讀過的句子。</p>`}`,
  pick: () => html`<p><a href="${src.back}">← ${src.title}</a></p><h1 lang="ja">${src.head && src.koten ? src.head : src.title}</h1><p class="dim" lang="ja" style="margin:4px 0">${src.author}</p>
    ${src.n > 1 ? html`<label class="sr" for="spart">章節</label><select id="spart" data-change="seidoku.part">${src.heads.map((h, i) => html`<option value="${i}" ${raw(i === src.part ? 'selected' : '')}>${h}</option>`)}</select>` : ''}
    <p class="note" style="margin-top:10px">按一句選中；再按另一句，就選中兩句之間的整段。一次最多五句或 400 字。</p>
    <div class="txt h ${kyo(gradeOf(src.y))} ${furiClass()} pickt" style="--fs:19px" lang="ja">${groups().map(L => html`<p class="${L[0][1].h ? 'h' : ''}">${L.map(([i, x]) => html`<span class="sd-sen ${hit(i) ? 'on' : ''}" role="button" tabindex="0" aria-pressed="${hit(i)}" data-act="seidoku.pick" data-arg="${i}">${raw(rb(x.m, gradeOf(src.y)))}</span>`)}</p>`)}</div><div class="sd-bar" id="pickbar"></div>`,
  read: () => reading(),
  talk: () => html`<p><a href="#seidoku">← 精讀與提問</a></p><h1 lang="ja">${chat.title}</h1><p class="note">問老師的對話　${ago(chat.at)}</p><div class="chat">${(chat.turns || []).map(t => html`${t.who ? html`<small class="who">${{ gpt: 'GPT', claude: 'Claude' }[t.who]}</small>` : ''}${turnHtml(t)}`)}</div>${aiNote('引文已和原文逐字核對，其餘可能有錯。')}<div class="row" style="margin-top:18px">${book.unit[chat.unit] ? html`<a class="btn" href="#u-${chat.unit}--class">回到這一課再問</a>` : ''}${delBtn('seidoku.drop', 'ai/talk-' + chat.id)}</div>`,
};
const groups = () => { const o = []; S.forEach((x, i) => { const l = o[o.length - 1]; l && l[0][1].para === x.para ? l.push([i, x]) : o.push([[i, x]]); }); return o; };
const hit = i => !!sel && i >= sel[0] && i <= sel[1], picked = () => sel ? S.slice(sel[0], sel[1] + 1) : [];
function bar() { const L = picked(), n = L.reduce((a, x) => a + [...x.s.trim()].length, 0); put($('#pickbar'), L.length ? html`<span>已選 ${L.length} 句，${n} 字</span><span class="row"><button data-act="seidoku.clear">取消</button><button class="pri" data-act="seidoku.take">精讀這段</button></span>` : html`<span class="dim">未選句子</span>`); }
const wait = (k, t) => html`<p class="think" role="status">${busy && cur.step?.[k] || t}</p>`, head = (n, t, z) => html`<h2 style="margin-top:34px"><span lang="ja">${n}</span>　${t}</h2>${z ? html`<p class="note">${z}</p>` : ''}`;
const layer = (k, f, t) => cur[k] ? f(cur[k]) : cur.err?.[k] ? errBox(cur.err[k], html`<button data-act="seidoku.again" data-arg="${k}">再試這一部分</button>`) : cur.state === 'run' ? wait(k, t) : html`<button data-act="seidoku.again" data-arg="${k}">請老師講這一部分</button>`;
function reading() {
  const c = cur, v = c.src || {}, g = gradeOf(v.y), link = v.id ? `#seidoku-${v.arg}--${v.part}--${v.line}` : v.arg === 'own' && src?.arg === 'own' ? '#seidoku-own' : c.unit ? '#u-' + c.unit : '#seidoku';
  return html`<p><a href="${link}">← ${v.id || v.arg ? '選另一句' : '返回'}</a>　<a href="#seidoku">讀過的</a></p>
  <div class="txt h ${kyo(g)} ${furiClass('all')}" style="--fs:22px;margin:0;max-width:none" lang="ja">${c.m ? c.m.map(m => html`<p>${raw(rb(m, 0))}</p>`) : c.rub ? html`<p>${c.rub.map(x => ruby(x.a, x.b))}</p>` : html`<p>${c.text}</p>`}</div><p class="note" lang="ja">${nameOf(v)}</p>
  <div class="row"><button class="vo" data-act="seidoku.say">${speaking() === 'seidoku' ? '停止' : '讀出來'}</button>${c.state !== 'ask' && c.state !== 'run' ? html`${delBtn('seidoku.drop', 'ai/read-' + c.id)}` : ''}</div>
  ${c.state === 'ask' ? html`<h2 style="margin-top:26px">先說說你怎樣理解</h2><p class="note">用中文寫一兩句就可以，老師會告訴你讀對了沒有。也可以留空，直接看講解。</p><label class="sr" for="mine">我的理解</label><textarea id="mine" rows="3" data-input="seidoku.mine">${c.mine}</textarea><label class="row" style="margin:10px 0"><input type="checkbox" data-change="seidoku.bd" ${raw(c.old ? 'checked' : '')}><span>附古文品詞分解</span></label><button class="pri" data-act="seidoku.start">開始精讀</button>` : html`
  ${c.state === 'run' ? waiting('三位老師分頭在做，做好一部分就出一部分', 'seidoku.stop', { note: AWAY }) : ''}
  ${c.mine ? html`<h2 style="margin-top:26px">你的理解</h2><p style="white-space:pre-wrap">${c.mine}</p>${c.r1?.mine ? html`<div class="ans"><p><b class="red">${c.r1.mine.verdict}</b>　${c.r1.mine.why}</p></div>` : ''}` : ''}
  ${head('一', '直譯與自然中譯')}${layer('r1', r => html`<dl class="dl" style="grid-template-columns:3.2em minmax(0,1fr)"><dt>直譯</dt><dd>${r.literal}</dd><dt>中譯</dt><dd style="font-size:18px">${r.natural}</dd></dl>`, '老師在翻譯')}
  ${head('二', '句子骨架', c.r1 ? '箭嘴由修飾的部分指向被修飾的部分。' : '')}${layer('r1', bones, '老師在拆句子')}
  ${c.old ? html`${head('附', '品詞分解')}${layer('r1', words, '老師在逐詞分解')}` : ''}
  ${head('三', '難點')}${layer('r2', hard, '老師在找難點')}
  ${head('四', '語感')}${layer('r3', tone, '老師在作品裏找例句')}
  ${c.r3?.contrast?.length ? html`${head('五', '和你識的語言對照')}${c.r3.contrast.map(x => html`<p><b>${x.lang}</b>　${x.point}</p>`)}` : ''}
  ${c.r2?.task?.q ? html`<h2 style="margin-top:34px">輪到你</h2><p>${c.r2.task.q}</p><details><summary>看參考答案</summary><p>${c.r2.task.a}</p></details>` : ''}
  <div style="margin-top:20px">${aiNote('作品例句已和原文逐字核對，讀音以字典為準；語感的解釋可能有偏差。')}</div>
  <h2 style="margin-top:34px">就這段再問老師</h2>${askView(asking(c))}`}`;
}
/** 骨架：資料 → 文節清單，弧線在 mount 時按實際位置畫 */
export function bones(r) {
  if (r.noBone) return html`<p class="note">這一句的骨架和原文對不上，為免誤導不顯示。可以在下面直接問老師主語和述語是哪個。</p>`;
  return html`${r.sentences.map((x, i) => {
    const by = new Map(x.chunks.map((c, k) => [c.n, k])), root = x.chunks.find(c => c.to === -1 && c.role === '述語') || x.chunks.find(c => c.to === -1), core = x.chunks.filter(c => c !== root && c.to === root.n && ['主語', '主題', '目的語'].includes(c.role));
    return html`<section style="margin-bottom:22px">${r.sentences.length > 1 ? html`<h3>第 ${i + 1} 句</h3>` : ''}<p class="sd-core" lang="ja">${x.omitted.filter(o => o.what === '主語').map(o => html`<span class="gone">（${o.who}）</span>`)}${core.map(c => html`<span>${c.ja}</span>`)}<b>${root.ja}</b></p>
    <div class="sd-bone" data-to="${x.chunks.map(c => c.to === -1 ? -1 : by.get(c.to)).join(',')}"><ol>${x.chunks.map(c => html`<li class="${{ 主語: 'sj', 主題: 'sj', 述語: 'pr', 目的語: 'ob' }[c.role] || ''}"><span class="ro" lang="ja">${c.role}</span><span lang="ja">${c.ja}</span></li>`)}</ol><svg aria-hidden="true"></svg></div>
    ${x.omitted.length ? html`<ul class="tips">${x.omitted.map(o => html`<li>略去${o.what}：<b lang="ja">${o.who}</b>　${o.why}</li>`)}</ul>` : ''}</section>`;
  })}`;
}
/** 弧線：短的在內，長的在外，互不重疊 */
export function levels(to) {
  const A = to.map((t, i) => [i, t]).filter(([, t]) => t >= 0).map(([i, t]) => ({ i, t, a: Math.min(i, t), b: Math.max(i, t) })).sort((x, y) => (x.b - x.a) - (y.b - y.a)), done = [];
  for (const x of A) { let l = 1; for (const y of done) if (y.a < x.b && x.a < y.b && !(y.t === x.t && y.a >= x.a && y.b <= x.b && false)) l = Math.max(l, y.l + 1); x.l = l; done.push(x); } return done;
}
function arcs(box) {
  const li = [...box.querySelectorAll('li')], svg = $('svg', box), L = levels(box.dataset.to.split(',').map(Number)), max = Math.max(1, ...L.map(x => x.l)), gap = Math.min(11, Math.floor(110 / max)), W = 16 + max * gap, H = box.offsetHeight; box.style.gridTemplateColumns = `minmax(0,1fr) ${W}px`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H); const mid = e => e.offsetTop + e.offsetHeight / 2, into = {}; let out = '';
  for (const x of L) { const c = li[x.i].className || 'md', n = into[x.t] = (into[x.t] || 0) + 1, y1 = mid(li[x.i]) + 5, y2 = mid(li[x.t]) - 7 + Math.min(n - 1, 3) * 3, X = 10 + x.l * gap; out += `<path class="${c}" d="M1 ${y1}H${X - 4}Q${X} ${y1} ${X} ${y1 + (y2 > y1 ? 4 : -4)}V${y2 + (y2 > y1 ? -4 : 4)}Q${X} ${y2} ${X - 4} ${y2}H7"/><path class="${c} tip" d="M8 ${y2 - 4}L1 ${y2}L8 ${y2 + 4}Z"/>`; }
  svg.innerHTML = out;
}
let rs = 0; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => $$('.sd-bone').forEach(arcs), 200); });
const words = r => r.noWords ? html`<p class="note">這次的分解和原文對不上，沒有顯示。</p>` : html`<table class="sd-bun"><thead><tr><th>語</th><th>品詞・活用</th><th>意思</th></tr></thead><tbody>${r.words.map(w => html`<tr><td lang="ja">${ruby(w.s, w.r)}</td><td lang="ja">${w.pos}${w.conj ? html`<br><span class="dim">${w.conj}</span>` : ''}${w.base && w.base !== w.s ? html`<br><span class="dim">終止形 ${w.base}</span>` : ''}</td><td>${w.mean}</td></tr>`)}</tbody></table>`;
const hard = r => r.points.length ? r.points.map(p => html`<section class="q"><h3><span lang="ja">「${p.target}」</span> <span class="tag">${p.kind}</span>${p.sure ? '' : html` <span class="tag">老師不肯定</span>`}</h3>${p.word ? html`<p class="note"><span lang="ja">${p.word}</span>　${p.p >= 0 ? pitch(p.reading, p.p) : html`<span lang="ja">${p.reading}</span>`}${p.was ? '　（讀音已按字典更正）' : ''}</p>` : ''}<p>${p.what}</p><p>${p.why}</p>${p.swap ? html`<p><b>換一個說法</b>　${p.swap}</p>` : ''}</section>`) : html`<p>這段沒有特別難的地方。</p>`;
const tone = r => r.tone.length ? r.tone.map(t => html`<section class="q"><h3 lang="ja">「${t.target}」↔「${t.alt}」</h3><p>${t.diff}</p>${t.seen.map(x => html`<p class="sd-ex">${quoteLink(x.quote, x.w)}<br><span class="dim">${x.note}</span></p>`)}</section>`) : html`<p>這段的用詞沒有特別要比較的地方。</p>`;

// —— 做精讀 ——
function material(c) {
  const v = c.src || {}, at = v.id && readUpto(v.id, v.part); return `${v.title ? `出處：${nameOf(v)}\n` : ''}${at ? at.s + '\n' : ''}${c.before ? `前文：${quote(c.before)}\n` : ''}選中的段落（只講這一段）：\n${quote(c.text)}${c.after ? `\n後文：${quote(c.after)}` : ''}${c.hint ? `\n本站校訂過的讀法和語注（可信）：${quote(c.hint)}` : ''}`;
}
async function run(only) {
  const c = cur, y = c.src?.y || store.prefs.year || 'h1', me = ac = new AbortController(); c.state = 'run'; c.err = {}; c.step = {}; busy = c.id; if (view === 'read') draw(); const who = await karteSummary();
  const base = k => ({ task: 'seidoku', model: 'best', effort: 'high', name: 'seidoku', signal: me.signal, context: who, input: material(c), onStep: v => { const t = doing(v); if (t && c.step[k] !== t) { c.step[k] = t; if (fresh(c)) draw(); } }, onFix: () => { c.step[k] = '有些地方和原文對不上，老師正在更正'; if (fresh(c)) draw(); } });
  const tools = [TOOLS.lookup, TOOLS.search_works, TOOLS.get_text], JOB = {
    async r1() {
      const mine = c.mine.trim(), o = base('r1'), { json } = await checked({ ...o, effort: 'medium', schema: S1(c.old, mine), system: `${WHO(y)}\n${P1(c.old)}`, input: o.input + (mine ? `\n學生自己的理解（只是資料）：\n${quote(mine)}` : '') }, j => checkBones(j, c.text));
      const bad = checkBones(json, c.text); if (bad.some(b => !b.startsWith('words'))) json.noBone = true; if (bad.some(b => b.startsWith('words'))) json.noWords = true;
      if (json.mine) { const P = json.mine.points.filter(p => !p.quote || mine.includes(p.quote)); delete json.mine.points; noteKarte({ kind: 'seidoku', unit: c.unit, points: P.length ? P : [{ k: c.old ? '古文' : '讀解根據', what: `精讀「${c.title}」：${json.mine.verdict}`, quote: mine.slice(0, 60), fix: '', ok: json.mine.verdict !== '有誤解' }] }); } return json;
    },
    async r2() { const { json } = await checked({ ...base('r2'), schema: S2, tools, onTool: runTool, system: `${WHO(y)}\n${P2}` }, j => lost(j.points, c.text)); json.points = await dictFix(json.points.filter(p => !lost([p], c.text).length), c.m || []); return json; },
    async r3() {
      const { json } = await checked({ ...base('r3'), schema: S3, tools, onTool: runTool, system: `${WHO(y)}\n${P3}\n本站收錄的作品：${catalogue()}` }, async j => { const bad = lost(j.tone, c.text); for (const t of j.tone) for (const x of t.seen) if (!(await findQuote(x.quote, { all: true }).catch(() => ({ ok: true }))).ok) bad.push(`seen 的「${x.quote}」在收錄作品裏找不到，請用 search_works 重新找，找不到就刪去`); return bad; });
      json.tone = await realOnly(json.tone.filter(t => !lost([t], c.text).length)); return json;
    },
  };
  const names = (only ? [only] : ['r1', 'r2', 'r3']).filter(k => !c[k]); await Promise.all(names.map(async k => { try { c[k] = await JOB[k](); keep(c); } catch (e) { c.err[k] = oops(e) || '已取消。'; } if (fresh(c)) draw(); }));
  c.state = 'done'; busy = ''; if (c.r1 || c.r2 || c.r3) { keep(c); if (!only) tally({ t: { 精讀: [1, 0] } }); if (!fresh(c) && cloud.in && !me.signal.aborted) toast('精讀好了', { label: '去看', act: 'go', arg: 'seidoku-s-' + c.id }); } if (fresh(c)) draw();
}
/** 選中的一段 → 逐句交給朗讀的文字：照課文的注音，舊假名改成現代假名；貼上的文字照一般規則 */
async function toSay(c) { await yomiReady(); if (!c.m) return Promise.all((c.text.match(/[^。！？\n]+[。！？]*[」』）]*/g) || [c.text]).map(x => sayPlain(x))); const hist = isHist([c.before, c.text, c.after].join('')), d = c.yomi || !book.text[c.src?.id] ? null : await load(`texts/${c.src.id}-${c.src.part || 0}.json`).catch(() => null), fix = d?.fix && new Set(d.fix); return c.m.map((m, i) => c.yomi?.[i] ? kotenSay(m, c.yomi[i]) : sayTokens([m], { hist, fix })); } // fix：這篇課文核對過、一定照讀的字
const kana = t => tokenize(t).then(L => L.map(x => ({ a: x.s, b: hasKanji(x.s) ? x.r : '' }))).catch(() => null);
/** 就這一段再問老師：給 ask-box.js 的一份 */
const asking = c => ({
  key: 'read-' + c.id, turns: c.chat, draw, save: () => keep(c), hint: '用中文或日文問都可以，也可以交「輪到你」的答案',
  ask() {
    const u = book.unit[c.unit], sum = [c.r1 && `老師的中譯：${c.r1.natural}`, c.r2?.points?.length && `已講過的難點：${c.r2.points.map(p => p.target).join('、')}`, c.r2?.task?.q && `留給學生的小練習：${c.r2.task.q}（參考答案：${c.r2.task.a}）`].filter(Boolean).join('\n');
    return { y: c.src?.y || store.prefs.year || 'h1', keep: false, about: `學生正在精讀這一段，問題都是關於它：\n${material(c)}\n${sum}`, unit: u ? { ...u, id: '', meate: null, text: u.text || (u.mode === 'koten' ? u.id : '') } : { id: '', title: c.src?.title || '學生貼上的一段', author: c.src?.author || '', text: c.src?.id || '' } };
  },
});
function take(L) {
  const text = L.map(x => x.s.trim()).join(src.koten ? '\n' : ''), a = sel[0], b = sel[1], near = (from, step, n) => { let o = ''; for (let i = from; S[i] && o.length < n; i += step) o = step < 0 ? S[i].s + o : o + S[i].s; return step < 0 ? o.slice(-n) : o.slice(0, n); };
  const hint = src.koten ? [...L.filter(x => x.yomi).map(x => x.yomi), ...src.notes.filter(n => text.includes(n.w)).map(n => `${n.w}（${n.r}）：${n.m}／${n.zh}`)].join('\n').slice(0, 2500) : '';
  begin({ text, before: near(a - 1, -1, 400), after: near(b + 1, 1, 200), unit: src.unit, old: src.old, hint, src: { id: src.id, arg: src.arg, part: src.part, line: L[0].line, title: src.koten ? src.head : src.title, author: src.author, y: src.y } }); cur.m = L.map(x => x.m.trim()); if (src.koten) cur.yomi = L.map(x => x.yomi || x.s); go('seidoku-new');
}
page.acts = {
  ...citeActs,
  here: () => go(hereLink()), // 課文頁工具列的「精讀」
  ctx: a => { const o = JSON.parse(a); if (o.text) startWith(o); }, // 詞語卡的「精讀這一句」：data-arg 是 {text, title, unit, y}
  pick(a) {
    const i = +a; if (!sel) sel = [i, i]; else if (sel[0] === sel[1]) sel = sel[0] === i ? null : [Math.min(sel[0], i), Math.max(sel[0], i)]; else sel = [i, i];
    if (sel && (sel[1] - sel[0] > 4 || picked().reduce((n, x) => n + x.s.length, 0) > 400) && sel[0] !== sel[1]) { toast('一次最多五句或 400 字，已改為只選這一句'); sel = [i, i]; }
    $$('.sd-sen').forEach((e, k) => { e.classList.toggle('on', hit(k)); e.setAttribute('aria-pressed', hit(k)); }); bar();
  },
  clear() { sel = null; $$('.sd-sen').forEach(e => { e.classList.remove('on'); e.setAttribute('aria-pressed', false); }); bar(); },
  take() { if (sel) take(picked()); },
  paste() { const t = free.text.replace(/\r/g, '').trim(); if (!t) { toast('先貼上一句日文'); return; } if (!/[ぁ-ゖァ-ヺ一-龯]/.test(t)) { toast('這段好像不是日文'); return; } if ([...t].length > 400) { toast('一次最多 400 字，先選一小段'); return; } startWith({ text: t, title: free.title.trim(), unit: free.unit, old: free.old }); free.text = ''; const c = cur; kana(t).then(r => { if (r) { c.rub = r; if (fresh(c)) draw(); } }); },
  start: () => { run(); }, again: a => { if (!busy) run(a); }, stop: () => ac?.abort(),
  say: async () => { if (speaking() === 'seidoku') { hush(); return; } const c = cur; unlock(); const L = await toSay(c).catch(() => null); if (cur === c) say(L || [c.text], { id: 'seidoku' }).catch(() => {}); }, // unlock 要在手勢內先叫，之後才可以等
  async drop(path, b) { if (!twice(b)) return; await dropWork(path); saved = saved.filter(x => x.path !== path); toast('已刪除'); if (view === 'home') draw(); else { cur = chat = null; go('seidoku'); } },
  usage: (a, b) => { const [w, r] = a.split('|'), card = b.closest('#sheet'); let o = $('#use-out'); if (!o) { o = document.createElement('div'); o.id = 'use-out'; b.closest('.row').after(o); } o.dataset.w = w; usage(o, { w, r, ctx: b.dataset.ctx || '', card: b.dataset.card || (card && JSON.stringify({ w, r })) }); },
};

// —— 詞語卡：這個詞在作品裏怎樣用 ——
const SU = obj({ core: s('這個詞的核心意思和語感，中文一兩句'), groups: list(obj({ n: list(int('例句編號'), 5), sense: s('這幾句裏的意思，中文短語'), note: s('由例句的哪幾個字看出來，和其他幾句有甚麼分別') }), 4), pair: s('常見的搭配，日文，用「／」分開；例句看不出就留空'), mix: list(obj({ word: s('易混淆的近義詞（日文）'), diff: s('分別，中文一句') }), 2), here: s('學生遇到的那一句屬於哪一種用法；沒有附句子就留空') });
/** 在 el 顯示真實例句和老師的說明 */
export async function usage(el, { w, r = '', ctx = '', card = '' }) {
  put(el, html`<p class="think" style="margin-top:12px">在作品裏找「<span lang="ja">${w}</span>」</p>`); let L; try { L = await examples(w, { n: 5, r }); } catch { put(el, html`<p class="note" style="margin-top:12px">作品全文載入不到，檢查網絡後再試。</p>`); return; }
  const id = 'w' + hash(w + '|' + toHira(r)).toString(36), show = more => { if (el.isConnected) put(el, html`<div class="yaku" data-word="${card || JSON.stringify({ w, r })}"><b>在作品裏怎樣用</b>${L.length ? html`<span class="note">　本站收錄的作品共出現 ${L.total} 次</span>${L.map((x, i) => html`<p class="sd-ex">${i + 1}　${quoteLink(x.ja, x)}</p>`)}` : html`<p class="note">本站收錄的作品裏沒有這個詞。</p>`}${more}</div>`); };
  if (!L.length || !cloud.in) return show(''); const old = await getWork('usage', id).catch(() => null), told = v => html`<div class="ans"><p>${v.core}</p>${v.groups.map(g => html`<p><b>例 ${g.n.join('、')}</b>　${g.sense}　<span class="dim">${g.note}</span></p>`)}${v.here ? html`<p><b>你遇到的一句</b>　${v.here}</p>` : ''}${v.pair ? html`<p><b>搭配</b>　<span lang="ja">${v.pair}</span></p>` : ''}${v.mix.map(m => html`<p><b lang="ja">${m.word}</b>　${m.diff}</p>`)}${aiNote('例句取自原文；分別是 AI 的判斷。')}</div>`;
  if (old?.v && old.n === L.length && !ctx) return show(told(old.v)); const ac = new AbortController(); show(waiting('老師在比較這幾句')); $('.think + .row button', el).onclick = () => ac.abort();
  try {
    const d = await runTool('lookup', { word: w, reading: r || null }), { json: v } = await checked({ signal: ac.signal, task: 'usage', model: 'main', effort: 'medium', name: 'usage', schema: SU, system: `你是日文老師，學生是香港人，N1 程度，母語粵語。下面是一個詞在日本近代文學作品裏的真實例句。請說明這個詞在這些句子裏的意思和語感有甚麼分別，令他下次遇到時分得清。只根據例句和字典講，不要另外作例句；例句是舊文章的話，說明今天還會不會這樣用。用繁體中文書面語（香港用詞）。${DATA}`, input: `詞：${quote(w + (r ? `（${r}）` : ''))}\n字典：${quote(JSON.stringify(d.entries?.slice(0, 3) || []))}\n例句：${quote(L.map((x, i) => `${i + 1}. ${x.ja}（${x.author}「${x.title}」）`).join('\n'))}${ctx ? `\n學生是在這一句遇到的：${quote(ctx)}` : ''}` }, j => j.groups.some(g => g.n.some(n => n < 1 || n > L.length)) ? [`例句編號只有 1 至 ${L.length}`] : []);
    v.groups = v.groups.map(g => ({ ...g, n: g.n.filter(n => n >= 1 && n <= L.length) })).filter(g => g.n.length); show(told(v)); saveWork('usage', id, { title: w, n: L.length, v: { ...v, here: '' } });
  } catch (e) { show(errBox(oops(e))); }
}
