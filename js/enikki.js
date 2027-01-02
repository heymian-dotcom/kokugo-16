import { $, html, raw, toast, hideToast, announce, ago, dayOf, uid } from './dom.js';
import { cloud, onCloud } from './cloud.js';
import { aiMessage, image, respond } from './oai.js';
import { WHO, quote as fence } from './ai.js';
import { aiNote, delBtn, errBox, twice, waiting } from './ai-kit.js';
import { list, obj, s } from './checked.js';
import { store, textNow } from './store.js';
import { book, go, live } from './live.js';
import { hanamaru, jaDate } from './board.js';
import { rb, kyo } from './reader.js';
import { POINTS, dropWork, getWork, karteSummary, listWork, noteKarte, saveWork } from './karte-core.js';
import { parasOf } from './cite.js';
import { found } from './furi.js';
import { DATA, calm, dropLoose, fetchMedia, fillPics, picture, say } from './pic-kit.js';
// 繪日記：小學作文變成一幅圖加直排文字和紅筆；本文場景圖：選一段原文，看 AI 想像的場面。
// #enikki 首頁；#enikki-new；#enikki-<課 id>（由那一課的作文開始）；#enikki-p-<影相批改 id>；#enikki-scene-<課文 id>[--第幾節[--第幾段]]；#enikki-w-<id> 一份作品。
// 4K 最高畫質一張可能要幾分鐘。要求先存檔才送出，手機鎖屏或者關掉網頁，三十分鐘內回來都可以取回同一張，不會重畫。

const BIG = '3504x2336', SMALL = '1536x1024'; // 4K（接口上限約 829 萬像素，要保持 3:2）；畫不成就退回標準大小
const LIFE = 28 * 60000, KEEP = 5; // 後端替同一個要求保留結果三十分鐘；每份最多留五個版本
const SKY = ['はれ', 'くもり', 'あめ', 'ゆき', 'かぜ'], LOOK = { crayon: ['蠟筆', 'クレヨンで描いた子どもの絵。太い輪郭、力のこもった塗り、ところどころ塗り残しがある。'], water: ['水彩', '子どもの描いた水彩画。にじみとぼかし、やわらかい色、画用紙の目が見える。'] };
let at = { k: 'home' }, on = false, works = [], tick = 0;
const runs = new Map(), busy = new Map(); // 正在畫的：id → {ac, t0, note}；其他正在想的步驟：id → {ac, step}
const draw = () => calm(() => page.draw?.());

const STYLE = '解說用繁體中文書面語（香港用詞），引用日文放在「」。不要用 Markdown 記號。不要空泛稱讚。引文逐字抄，一個字都不可以改。';

// —— 提示詞 ——
const PLAN = `你是日本小學低年級的班主任，正在教學生寫繪日記。學生是香港的成年人，日語 N1，用小學的題目練習把眼前的事寫具體；對他說話要像對成年人。
假設有一位畫家只看這篇日記、沒有見過當時的情形，要替它畫一幅圖。
- shown：日記寫了、而且畫得出的東西，最多八項。what 是中文（例如：人物、地方、動作、顏色、天氣、表情），quote 抄日記的字。
- missing：畫的時候一定要決定、日記卻沒有寫的，最多四項，最影響畫面的先寫。what 用中文說缺了甚麼；ask 用小學生聽得懂的日文問他；frame 給一個日文句子的框，要他填的地方用「＿＿＿」。不要替他想答案。日記已經夠具體就少寫。
- moment：最應該畫的一刻，抄日記的一句。
- scene：給畫家的說明，日文三至六句，只畫 moment 那一刻。日記有寫的照寫；沒有寫的要麼不提，要麼寫明「はっきり描かない」。人物只寫年紀、衣服、動作和表情。不可以寫姓名、名人、現成的角色、商標或者畫家的名字；日記提到這些，就換成外形的說明。圖裏不可以有字，招牌、書、信封都寫成沒有字。
${STYLE}
${DATA}`;
const PLAN_OUT = obj({ shown: list(obj({ what: s('中文'), quote: s('日記的原文') }), 8), missing: list(obj({ what: s('中文'), ask: s('日文問題'), frame: s('日文句子的框') }), 4), moment: s('日記的一句'), scene: s('日文') });
const PEN = `學生寫了一篇繪日記，請你用赤ペン批改。
- edits 只改真正的錯和母語者不會這樣寫的地方，最多六處，按次序；from 是日記裏逐字連續的字，to 是改成甚麼（日文），兩樣都盡量短，why 用中文一句。沒有就空陣列。不要因為他用平假名多而改成漢字。
- stamp：はなまる（寫得具體，讀得出當時的情形）、よくできました（清楚，但有一兩處可以更具體）、もうすこし（只有事情的大綱）。
- comment：老師寫在日記旁邊的一句日文，40 字以內。要接着他寫的內容回應，並提到日記裏一個具體的東西；語氣像真的班主任，不要說套話。
- best：寫得最好的一句，逐字抄；bestWhy 用中文一句說明好在哪裏。沒有特別好的就兩樣都留空。
- points：寫進學習病歷。
${DATA}`;
const PEN_OUT = obj({ edits: list(obj({ from: s('原文'), to: s('改成'), why: s('中文') }), 6), stamp: { type: 'string', enum: ['はなまる', 'よくできました', 'もうすこし'] }, best: s(''), bestWhy: s(''), comment: s('日文一句'), points: POINTS });
const SEE = `你是日本小學低年級的班主任。下面有一篇學生的繪日記，和 AI 照日記畫的一幅圖。對照兩樣，帶學生「看圖補寫」。學生是香港的成年人，日語 N1。
- letters：圖裏有沒有字、數字，或者看來像字的筆畫。
- match：最多四項，圖和日記對得上或者對不上的地方。quote 抄日記的字；ok 表示圖有沒有畫對；note 用中文說圖裏實際怎樣，不對的說明差在哪裏。
- add：最多三項，圖裏看得見、日記沒有寫、寫進去會令人更看得到那個情形的東西。see 用中文說看到甚麼；ask 用日文問他當時是不是這樣；frame 給日文句子的框，要填的用「＿＿＿」；after 抄日記的一句，新句子應該接在它後面。不要替他寫好整句。
只寫真的在圖裏看得到的。看不清就不要寫。
${STYLE}
${DATA}`;
const SEE_OUT = obj({ letters: { type: 'boolean', description: '' }, match: list(obj({ quote: s('日記的字'), ok: { type: 'boolean', description: '' }, note: s('中文') }), 4), add: list(obj({ see: s('中文'), ask: s('日文'), frame: s('日文句子的框'), after: s('日記的一句') }), 3) });
const SCENE = `你是日本國語教科書的插圖編輯。學生（香港的成年人，日語 N1）讀到一段原文，想看看那個場面，幫助記憶。你要把這一段整理成給畫家的說明。
- shown：原文寫明、畫得出的東西，最多八項：時間、地方、人物、衣服、動作、物件、光線。what 用中文，quote 逐字抄原文。
- absent：原文沒有寫、畫家要自己決定的，最多四項，中文。這是讀者容易以為原文有寫的地方。
- moment：最應該畫的一刻，抄原文的一句。
- era：年代和地方，日文，例如「明治末の東京の下宿」。原文和你的知識都確定不到，就寫「はっきりしない昔」。
- scene：給畫家的說明，日文四至七句，只畫一刻。衣服、房屋、用具要合年代和地方。人物只寫年紀、身形、衣服、動作；不可以寫作者或真實人物的樣貌，不可以寫畫家的名字，不可以沿用已出版的插圖或電影。圖裏不可以有字。
- 這一段如果有流血、屍體、自殺、虐待或者裸露，改畫同一段裏比較平靜的一刻，或者只畫景物，並在 note 用中文說明；沒有就留空。
${STYLE}
${DATA}`;
const SCENE_OUT = obj({ shown: list(obj({ what: s('中文'), quote: s('原文') }), 8), absent: list(s('中文一句'), 4), moment: s('原文的一句'), era: s('日文'), scene: s('日文'), note: s('中文，沒有就留空') });
const COMPARE = `你是日本中學的國語教師，用一幅 AI 照原文畫的圖，帶學生回到原文細讀。
- letters：圖裏有沒有字或者看來像字的筆畫。
- wrong：圖和原文不符的地方，最多四項；quote 逐字抄原文，note 用中文說圖裏畫成怎樣、原文其實怎樣。真的沒有就空陣列。
- right：圖和原文相符、讀的時候容易看漏的細節，最多三項，格式一樣。
- ask：一條日文問題，要他看圖之後回到原文找答案；askZh 是中文。
只寫真的在圖裏看得到的。
${STYLE}
${DATA}`;
const COMPARE_OUT = obj({ letters: { type: 'boolean', description: '' }, wrong: list(obj({ quote: s('原文'), note: s('中文') }), 4), right: list(obj({ quote: s('原文'), note: s('中文') }), 3), ask: s('日文'), askZh: s('中文') });
/** 模型寫的場面說明裏，不可以留下「某某風」和畫家、作品的名字 */
const cleanScene = t => String(t).replace(/[^。、\n]{0,14}(?:風の(?:絵|画風|タッチ|作風)|の画風|の作風|の挿絵のよう)[^。、\n]*[、]?/g, '').replace(/。{2,}/g, '。').replace(/^[。、\s]+/, '').trim().slice(0, 2400);
const NEVER = `【守ること】
・文字、数字、記号、吹き出し、署名、枠を一つも入れない。看板、本、手紙、箱などは無地にする。No text, no letters, no numbers, no signature, no watermark anywhere.
・場面は一つだけ。コマ割りにしない。
・人の顔は簡単に描く。実在の人物、既存のキャラクター、商標、特定の画家や作品に似せない。
・横長の画面いっぱいに描く。`;
const diaryPrompt = (v, look) => `小学校低学年の「絵日記」の、絵の部分だけを描く。\n【場面】\n${cleanScene(v.scene)}\n【天気】${v.sky}\n【描き方】${LOOK[look]?.[1] || LOOK.crayon[1]}明るく素朴で、うますぎない。\n${NEVER}\n・場面の説明にない人や大事な物を足さない。`;
const scenePrompt = v => `日本の国語の教科書にのせる挿絵を一枚描く。\n【時代と場所】${v.era}\n【場面】\n${cleanScene(v.scene)}\n【描き方】手描きの水彩。やわらかい線、落ち着いた色、紙の目が見える。子ども向けだが、かわいくしすぎない。\n${NEVER}\n・衣服、建物、道具は時代と場所に合わせる。\n・説明にない人や大事な物を足さない。`;

// —— 資料 ——
const nameOf = d => d.kind === 'scene' ? d.title : d.t.trim() || [...d.text.trim()].slice(0, 14).join('') || '繪日記';
const save = (W, more) => { Object.assign(W.d, more); return saveWork('enikki', W.id, { ...W.d, title: nameOf(W.d) }); };
/** 新的一份第一次存檔之後，網址改成它自己的，返回時才找得到 */
const settle = W => { if (on && at.W === W && !location.hash.startsWith('#enikki-w-')) history.replaceState(null, '', '#enikki-w-' + W.id); };
/** 在背景做完時，畫面上可能是同一份，也可能已經離開；兩種情形都要改到同一份資料 */
async function patch(id, f) { const W = at.W?.id === id ? at.W : { id, d: await getWork('enikki', id) }; if (!W.d) return null; f(W.d); await save(W); if (on && at.W?.id === id) draw(); return W; }
const newest = d => d.vs[d.vs.length - 1];
const shown = () => at.W.d.vs[at.v] || newest(at.W.d);
const dateJa = d => { const t = new Date(d + 'T12:00'); return isNaN(t) ? '' : jaDate(t); };
const make = more => ({ at: Date.now(), kind: 'diary', t: '', unit: '', y: 'e1', date: dayOf(), sky: 'はれ', look: 'crayon', text: '', vs: [], plan: null, ...more });
/** 正在想的一步：同一份作品同時只做一件 */
async function think(id, step, f) {
  if (busy.has(id)) return; const b = { ac: new AbortController(), step, err: '' }; busy.set(id, b); if (on && at.W?.id === id) { at.err = ''; draw(); }
  try { await f(b.ac.signal); busy.delete(id); } catch (e) { busy.delete(id); if (at.W?.id === id) at.err = aiMessage(e); } if (on && at.W?.id === id) draw();
}

// —— 繪日記 ——
const plan = W => think(W.id, '老師在想像這篇日記畫出來是怎樣', async signal => {
  const d = W.d, text = d.text.trim(), { json: v } = await respond({ task: 'enikki-plan', model: 'best', effort: 'medium', schema: PLAN_OUT, name: 'picture_plan', signal, system: PLAN, input: `日期：${d.date}　天氣：${d.sky}\n題目：${fence(d.t || '（沒有）')}\n日記：\n${fence(text)}` });
  await patch(W.id, x => { x.plan = { ...v, of: text, shown: v.shown.map(y => ({ ...y, quote: found(y.quote, text) })).filter(y => y.quote), moment: found(v.moment, text) }; });
});
const pens = new Set(), penKey = (id, n) => id + '/' + n;
const pen = (id, n) => { if (pens.has(penKey(id, n))) return; pens.add(penKey(id, n)); return (async () => {
  const d = (at.W?.id === id ? at.W.d : await getWork('enikki', id)), v = d?.vs.find(x => x.n === n); if (!v) return;
  const { json: r } = await respond({ task: 'enikki-pen', model: 'best', effort: 'high', schema: PEN_OUT, name: 'red_pen', system: `${WHO(d.y || 'e2')}\n${PEN}`, context: await karteSummary(), input: `題目：${fence(v.title || '（沒有）')}\n日記：\n${fence(v.text)}` });
  let i = 0; const edits = r.edits.filter(e => { const k = e.from && e.from !== e.to ? v.text.indexOf(e.from, i) : -1; if (k < 0) return false; i = k + e.from.length; return true; }); noteKarte({ kind: 'enikki', unit: d.unit, points: r.points.filter(p => !p.quote || found(p.quote, v.text)) });
  await patch(id, x => { const y = x.vs.find(z => z.n === n); if (y) y.pen = { edits, stamp: r.stamp, comment: r.comment, best: found(r.best, v.text), bestWhy: r.bestWhy }; });
})().catch(e => { if (at.W?.id === id) at.err = aiMessage(e); }).then(() => { pens.delete(penKey(id, n)); if (on && at.W?.id === id) draw(); }); };
/** 畫圖。先存要求再送出 */
async function paint(W, was) {
  const d = W.d, n = (newest(d)?.n || 0) + 1, scene = d.kind === 'scene', p = d.plan, prompt = scene ? scenePrompt(p) : diaryPrompt({ scene: p.scene, sky: d.sky }, d.look);
  const v = { n, at: Date.now(), text: d.text.trim(), title: (d.t || '').trim(), date: d.date, sky: d.sky, img: '', job: { prompt, size: BIG, quality: 'max', tag: `${W.id}-${n}`, at: Date.now() }, ...(was?.pen && was.text === d.text.trim() ? { pen: was.pen } : {}) }; d.vs.push(v); at.v = d.vs.length - 1;
  const old = d.vs.length > KEEP ? d.vs.splice(0, d.vs.length - KEEP) : []; if (old.length) at.v = d.vs.length - 1; at.edit = false; await save(W, { stage: 'draw' }); if (old.length) dropLoose(old.map(x => x.img).filter(Boolean)).catch(() => {}); if (!scene && !v.pen) pen(W.id, n); chase(W.id); settle(W); draw(); scrollTo(0, 0);
}
/** 手機鎖屏會斷線，但後端會繼續畫。等回到前面、連上網絡，再用同一個要求去取 */
const awake = signal => new Promise((ok, no) => { const t = setInterval(() => { if (signal.aborted) { clearInterval(t); no({ code: 'cancelled' }); } else if (!document.hidden && navigator.onLine !== false && Date.now() - from > 3000) { clearInterval(t); ok(); } }, 400), from = Date.now(); });
const chase = id => fetchPic(id).catch(() => {});
async function fetchPic(id) {
  if (runs.has(id)) return; const d = at.W?.id === id ? at.W.d : await getWork('enikki', id), v = d && newest(d); if (!v?.job || v.img) return; const { at: t0, ...job } = v.job, run = { ac: new AbortController(), t0 }; runs.set(id, run); const { signal } = run.ac;
  try {
    let img = ''; for (;;) try { img = await image({ ...job, signal }); break; } catch (e) {
      if (job.size === BIG && ['upstream_busy', 'upstream_error', 'bad_request', 'internal'].includes(e?.code)) { Object.assign(job, { size: SMALL, tag: job.tag + '-s' }); await patch(id, x => { const y = x.vs.find(z => z.n === v.n); if (y?.job) Object.assign(y.job, { size: job.size, tag: job.tag }); }); run.note = '4K 畫不成，改畫標準大小'; sec(); continue; }
      if (!['offline', 'timeout'].includes(e?.code) || Date.now() - t0 > LIFE) throw e; run.note = '連線中斷過，後端仍在畫，正在接回'; sec(); await awake(signal); }
    runs.delete(id); await patch(id, x => { const y = x.vs.find(z => z.n === v.n); if (y) { y.img = img; delete y.job; } x.stage = 'done'; }); if (on && at.W?.id === id) announce('圖畫好了'); else toast('圖畫好了', { act: 'go', arg: 'enikki-w-' + id, label: '去看' }); await look(id, v.n);
  } catch (e) {
    runs.delete(id); if (!cloud.in) return; const err = e?.code === 'cancelled' ? '' : e?.code === 'upstream_refused' ? 'OpenAI 沒有畫這個場面，可能覺得內容不適合。改寫一下，或者換一段比較平靜的文字再試。' : aiMessage(e);
    await patch(id, x => { const y = x.vs.find(z => z.n === v.n); if (y) y.fail = e?.code === 'cancelled' ? 'stop' : err || 'x'; if (y && ['upstream_refused', 'cancelled'].includes(e?.code)) delete y.job; }); if (at.W?.id === id) at.err = err; else if (err) toast(err); if (on && at.W?.id === id) draw();
  }
}
/** 看着畫好的圖，和文字對照 */
async function look(id, n) {
  if (!cloud.in) return; await think(id, '老師在看圖，和文字對照', async signal => {
    const d = at.W?.id === id ? at.W.d : await getWork('enikki', id), v = d?.vs.find(x => x.n === n); if (!v?.img) return; const b = await fetchMedia(v.img), scene = d.kind === 'scene';
    const { json: r } = await respond({ task: 'enikki-look', model: 'best', effort: 'medium', schema: scene ? COMPARE_OUT : SEE_OUT, name: 'compare', signal, system: scene ? COMPARE : SEE, input: [{ role: 'user', content: [await picture(b, 'high'), say(scene ? `作品：${fence(d.title)}\n原文：\n${fence(v.text)}` : `日記：\n${fence(v.text)}`)] }] });
    const q = L => L.map(x => ({ ...x, quote: found(x.quote, v.text) })).filter(x => x.quote), see = scene ? { letters: r.letters, wrong: q(r.wrong), right: q(r.right), ask: r.ask, askZh: r.askZh } : { letters: r.letters, match: q(r.match), add: r.add.map(x => ({ ...x, after: found(x.after, v.text) })) };
    await patch(id, x => { const y = x.vs.find(z => z.n === n); if (y) y.see = see; });
  });
}

// —— 原稿用紙 ——
const HANG = /[、。，．」』）)】〉》]/;
/** 文字 → 一格一字，直排。每段開頭空一格；句號、逗號、下引號不放在行首，和上一格同放。at 是那個字在文字裏的位置 */
export function cells(text, rows) {
  const o = [], fill = () => { while (o.length % rows) o.push({ c: '', at: -1 }); }; let i = 0;
  for (const line of text.split('\n')) { const from = i; i += line.length + 1; if (!line.trim()) continue; fill(); if (!/^[\s　「『]/.test(line)) o.push({ c: '', at: -1 }); let k = from; for (const c of line) { const last = o[o.length - 1]; if (last?.c && !last.more && (HANG.test(c) && o.length % rows === 0 || /[」』]/.test(c) && last.c === '。')) { last.more = c; last.moreAt = k; } else o.push({ c: /\s/.test(c) ? '' : c, at: k }); k += c.length; } }
  fill(); return o;
}
/** 紅筆寫在行與行之間；太長或者會疊在一起的只寫編號，下面有列表 */
function grid(v, rows) {
  const C = cells(v.text, rows), E = v.pen?.edits || [], mark = new Map(); let i = 0, last = -99;
  E.forEach((e, n) => { const a = v.text.indexOf(e.from, i); if (a < 0) return; const b = i = a + e.from.length; let first = -1; C.forEach((c, k) => { if (c.at >= a && c.at < b || c.moreAt >= a && c.moreAt < b) { if (first < 0) first = k; mark.set(k, mark.get(k) || {}); } }); if (first < 0) return; const row = first % rows, len = [...e.to].length * 0.5, room = rows - row, clear = first - last > 0; mark.get(first).t = len <= room && clear && e.to ? e.to : NUM[n]; last = first + (len <= room && clear ? Math.ceil(len) : 1); });
  return html`<div class="ek-scroll" tabindex="0" role="img" lang="ja" aria-label="${v.text}"><div class="ek-grid" style="--r:${rows}" aria-hidden="true">${C.map((c, k) => html`<span class="${mark.has(k) ? 'r' : ''}">${c.c}${c.more ? html`<small>${c.more}</small>` : ''}${mark.get(k)?.t ? html`<i>${mark.get(k).t}</i>` : ''}</span>`)}</div></div>`;
}
const NUM = '①②③④⑤⑥⑦⑧⑨';

// —— 畫面 ——
const wrap = (x, w = 860) => html`<div class="band"><div class="in" style="max-width:${w}px">${x}</div></div>`;
const top = title => html`<p style="margin-bottom:8px"><a href="#enikki">← 繪日記與插圖</a></p><h1>${title}</h1>`;
const err = () => errBox(at.err);
const pic = v => v.img ? html`<img class="ek-pic" data-m="${v.img}" width="1536" height="1024" alt="AI 按文字畫的圖">` : '';
const row = w => html`<a class="unit" href="#enikki-w-${w.id}"><span class="t" lang="ja">${w.title || '（沒有題目）'}</span><span class="a">${w.data.kind === 'scene' ? '本文場景' : '繪日記'}　${ago(w.at)}${runs.has(w.id) ? '　正在畫' : w.data.vs?.some(v => v.img) ? '' : '　未畫'}</span></a>`;
const VIEW = {
  home: () => wrap(html`<h1>繪日記與插圖</h1><p style="margin:10px 0 16px">日本的小學生由繪日記開始學寫作：上面一幅圖，下面幾句字。這裏由 AI 只按你寫的字來畫，寫得愈具體，圖愈準；圖和你記得的不同，就是文字還欠了甚麼。</p>
    <a class="btn pri" href="#enikki-new">寫一篇繪日記</a>
    ${essays().length ? html`<h2 style="margin-top:32px">用寫過的作文</h2>${essays().map(({ u, n }) => html`<a class="unit" href="#enikki-${u.id}"><span class="t" lang="ja">${u.title}</span><span class="a" lang="ja">${n.text.trim().slice(0, 40)}</span></a>`)}` : ''}
    <h2 style="margin-top:32px">本文的場面</h2><p>選一段課文，看 AI 想像的場面，再找出圖和原文不同的地方。</p><label class="sr" for="ek-text">課文</label><select id="ek-text" data-change="enikki.text"><option value="">選一篇課文</option>${book.texts.filter(t => t.base).map(t => html`<option value="${t.id}">${t.author.replace(/／.*/, '')}　${t.title}</option>`)}</select>
    ${works.length ? html`<h2 style="margin-top:32px">畫過的</h2>${works.slice(0, 12).map(row)}${works.length > 12 ? html`<details><summary>更早的 ${works.length - 12} 份</summary>${works.slice(12).map(row)}</details>` : ''}` : ''}`),
  none: () => wrap(html`${top('找不到這一份')}<p style="margin:12px 0">可能已經刪除，或者還未同步到這部裝置。</p>`),
  scene() { const S = at.S, sel = S.P.slice(S.a, S.b + 1), n = S.a < 0 ? 0 : sel.reduce((a, p) => a + p.s.length, 0); return wrap(html`${top('選一個場面')}<p style="margin:10px 0"><span lang="ja">${S.t.author}「${S.t.title}」</span></p>${S.t.parts.length > 1 ? html`<label for="ek-part">章節</label><select id="ek-part" data-change="enikki.part">${S.t.parts.map((p, i) => html`<option value="${i}" ${raw(i === S.part ? 'selected' : '')}>${i + 1}／${S.t.parts.length}${p[0] ? `　${p[0]}` : ''}</option>`)}</select>` : ''}
    <p class="note" style="margin-top:10px">按一段開始，再按另一段就選到那裏。最多約 800 字；一個場面通常一至三段就夠。</p>${err()}<div class="ek-paras" lang="ja">${S.P.map((p, i) => p.s.trim() ? html`<button class="${kyo(S.t.g)}" data-act="enikki.para" data-arg="${i}" aria-pressed="${i >= S.a && i <= S.b && S.a >= 0}">${raw(rb(p.m, S.t.g))}</button>` : '')}</div>
    <div class="ek-bar"><span class="grow">${n ? `已選 ${n} 字` : '未選'}</span>${S.busy ? html`<span class="think">老師在整理這個場面</span><button data-act="enikki.unscene">取消</button>` : html`<button class="pri" data-act="enikki.scene" ${raw(n && n <= 900 ? '' : 'disabled')}>想像這個場面</button>`}</div>`); },
  work: () => at.W.d.kind === 'scene' ? sceneView() : at.edit || !at.W.d.vs.length ? editor() : diary(),
};
const essays = () => book.units.filter(u => u.y[0] === 'e' && u.mode === 'write').map(u => ({ u, n: store.notes['w-' + u.id] })).filter(x => x.n?.text?.trim());
function editor() {
  const { d } = at.W, b = busy.get(at.W.id), p = d.plan, same = p && p.of === d.text.trim(), v = at.edit && d.vs.length ? shown() : null, n = [...d.text.replace(/\s/g, '')].length;
  return wrap(html`${top(d.vs.length ? '補寫細節' : '寫繪日記')}${v ? html`<div class="ek-side">${pic(v)}${v.see?.add?.length ? adds(v.see.add) : ''}</div>` : html`<p style="margin:10px 0 14px">只寫一件事、一個時刻。寫看到的、聽到的、當時說的話，少寫「楽しかった」。三至八句就夠。</p>`}${err()}
  <div class="ek-meta"><label>日期<input type="date" id="ek-date" value="${d.date}" data-change="enikki.set" data-arg="date"></label><label>天気<select id="ek-sky" lang="ja" data-change="enikki.set" data-arg="sky">${SKY.map(x => html`<option ${raw(x === d.sky ? 'selected' : '')}>${x}</option>`)}</select></label><label>畫法<select id="ek-look" data-change="enikki.set" data-arg="look">${Object.entries(LOOK).map(([k, x]) => html`<option value="${k}" ${raw(k === d.look ? 'selected' : '')}>${x[0]}</option>`)}</select></label></div>
  <label for="ek-title">題目</label><input type="text" id="ek-title" lang="ja" value="${d.t}" data-input="enikki.set" data-arg="t" maxlength="40"><label for="ek-body" style="display:block;margin-top:10px">日記</label><textarea id="ek-body" class="kyo" lang="ja" rows="9" data-input="enikki.set" data-arg="text" spellcheck="false" maxlength="1200" style="font-size:20px;line-height:1.9">${d.text}</textarea><p class="note"><span id="ek-n">${n}</span> 字　會自動儲存</p>
  ${b ? waiting(b.step, 'enikki.stop') : p ? html`<h2 style="margin-top:20px">只看文字，畫得出甚麼</h2>${p.shown.length ? html`<ul class="ph-list">${p.shown.map(x => html`<li>${x.what}：<span lang="ja">「${x.quote}」</span></li>`)}</ul>` : html`<p>暫時沒有畫得出的東西，只有心情或者大綱。</p>`}
    ${p.missing.length ? html`<h3 style="margin-top:16px">你沒有寫，畫的人要自己猜</h3>${p.missing.map(x => html`<div class="ans"><b>${x.what}</b><br><span lang="ja">${x.ask}</span><br><span lang="ja" class="dim">${x.frame}</span></div>`)}<p class="note" style="margin-top:8px">可以現在補寫，再看一次；也可以就這樣畫，看看猜成怎樣。</p>` : html`<p>要畫的東西都寫了。</p>`}
    <div class="row" style="margin-top:12px"><button class="pri" id="ek-paint" data-act="enikki.paint" ${raw(same ? '' : 'disabled')}>${d.vs.length ? `畫第 ${newest(d).n + 1} 版` : '畫這幅圖'}</button><button id="ek-re" data-act="enikki.plan" ${raw(same ? 'hidden' : '')}>文字改過了，再看一次</button>${d.vs.length ? html`<button data-act="enikki.unedit">不改了</button>` : ''}</div><p class="note">畫一張約需一至兩分鐘，期間可以離開這一頁。</p>`
    : html`<div class="row"><button class="pri" data-act="enikki.plan">看看畫得出甚麼</button>${d.vs.length ? html`<button data-act="enikki.unedit">不改了</button>` : ''}</div>`}
  ${d.vs.length ? '' : bin()}`, 720);
}
const adds = L => html`<h3 style="margin-top:14px">圖裏有，你沒有寫</h3>${L.map(x => html`<div class="ans"><b>${x.see}</b><br><span lang="ja">${x.ask}</span><br><span lang="ja" class="dim">${x.frame}</span>${x.after ? html`<br><span class="note">可以接在<span lang="ja">「${x.after}」</span>之後</span>` : ''}</div>`)}`;
const canvas = v => { const r = runs.get(at.W.id); return r ? html`<div class="ek-wait">${waiting(clock(r), 'enikki.nopaint', { id: 'ek-sec',  note: '可以離開這一頁，做好會通知你。鎖上手機也會繼續畫。' })}</div>` : html`<div class="ek-wait"><p>${v.fail === 'stop' ? '已停止等待。' : v.fail && v.fail !== 'x' ? v.fail : '上次未取到圖。'}</p><button class="pri" data-act="enikki.again">再畫一次</button></div>`; };
const clock = r => `${r.note || '正在畫'}（${Math.max(0, Math.round((Date.now() - r.t0) / 1000))} 秒，4K 最高畫質，可能要幾分鐘）`;
const sec = () => { const e = $('#ek-sec'), r = at.W && runs.get(at.W.id); if (e && r) e.textContent = clock(r); };
const versions = d => d.vs.length > 1 ? html`<div class="row" role="group" aria-label="版本" style="margin:0 0 12px">${d.vs.map((v, i) => html`<button data-act="enikki.ver" data-arg="${i}" aria-pressed="${v === shown()}">第 ${v.n} 版</button>`)}</div>` : '';
const bin = () => html`<div class="row" style="margin-top:28px;border-top:1px solid var(--line);padding-top:14px">${delBtn('enikki.del', '', '刪除這一份')}</div>`;
function diary() {
  const { d } = at.W, v = shown(), p = v.pen, b = busy.get(at.W.id), g = book.year[d.y]?.g ?? 2, rows = innerWidth < 560 ? 10 : 12;
  return wrap(html`${top('繪日記')}<div style="height:12px"></div>${versions(d)}${err()}
  <article class="ek-sheet"><header lang="ja" class="kyo"><span>${dateJa(v.date)}</span><span>天気　${v.sky}</span></header>${v.title ? html`<h2 lang="ja" class="kyo">${v.title}</h2>` : ''}${v.img ? pic(v) : canvas(v)}${grid(v, rows)}
  ${p ? html`<footer><div class="ek-stamp">${p.stamp === 'はなまる' ? hanamaru : html`<b lang="ja" class="kyo">${p.stamp}</b>`}</div><p lang="ja" class="red kyo">${p.comment}</p></footer>` : pens.has(penKey(at.W.id, v.n)) ? html`<p class="think" style="margin:12px">老師正在用紅筆改</p>` : html`<button style="margin:12px" data-act="enikki.pen">請老師用紅筆改</button>`}</article>
  ${aiNote(`圖只按你寫的字畫成。${v.see?.letters ? '圖裏有些筆畫看來像字，只是圖案，不是日文。' : ''}`)}
  ${p?.edits.length ? html`<h2 style="margin-top:24px">紅筆</h2><ol class="ph-list">${p.edits.map(e => html`<li><span lang="ja">「${e.from}」→「${e.to}」</span>　${e.why}</li>`)}</ol>` : p ? html`<p>字句沒有要改的地方。</p>` : ''}${p?.best ? html`<p><b>寫得最好的一句</b>　<span lang="ja">「${p.best}」</span><br><span class="dim">${p.bestWhy}</span></p>` : ''}
  ${b ? waiting(b.step, 'enikki.stop') : v.see ? html`<h2 style="margin-top:24px">圖和文字對照</h2>${v.see.match.length ? html`<ul class="ph-list">${v.see.match.map(x => html`<li><b class="${x.ok ? '' : 'red'}">${x.ok ? '○' : '×'}</b>　<span lang="ja">「${x.quote}」</span>　${x.note}</li>`)}</ul>` : ''}${v.see.add.length ? adds(v.see.add) : ''}` : v.img ? html`<button data-act="enikki.look">請老師對照圖和文字</button>` : ''}
  ${v === newest(d) && !runs.has(at.W.id) ? html`<div class="row" style="margin-top:20px"><button class="${v.img ? 'pri' : ''}" data-act="enikki.edit">補寫細節，再畫一次</button></div>` : ''}${d.unit ? html`<p class="note" style="margin-top:12px">作文原稿仍在<a href="#u-${d.unit}--text">那一課</a>，這裏的改動不會改到它。</p>` : ''}${bin()}`, 720);
}
function sceneView() {
  const { d } = at.W, p = d.plan, v = d.vs.length ? shown() : null, b = busy.get(at.W.id);
  return wrap(html`${top(html`<span lang="ja">${d.title}</span>`)}<div style="height:12px"></div>${versions(d)}${err()}
  ${v ? v.img ? html`<figure class="ek-fig">${pic(v)}<figcaption>${aiNote(`按這一段文字想像的場景，不是原書的插圖。${v.see?.letters ? '圖裏像字的筆畫只是圖案。' : ''}`)}</figcaption></figure>` : canvas(v) : ''}
  <div class="psg txt h ${kyo(book.text[d.text0]?.g ?? 9)}" lang="ja" style="--fs:19px">${d.marks.map(m => html`<p>${raw(rb(m, book.text[d.text0]?.g ?? 9))}</p>`)}</div>
  ${v?.img ? b ? waiting(b.step, 'enikki.stop') : v.see ? html`<h2>找出不同</h2><p>先自己對照：圖裏哪些地方和原文不同？</p>${at.open ? html`${v.see.wrong.length ? html`<ul class="ph-list">${v.see.wrong.map(x => html`<li><span lang="ja">「${x.quote}」</span><br>${x.note}</li>`)}</ul>` : html`<p>老師找不到不符的地方。</p>`}${v.see.right.length ? html`<h3 style="margin-top:14px">畫對了，讀的時候容易看漏</h3><ul class="ph-list">${v.see.right.map(x => html`<li><span lang="ja">「${x.quote}」</span><br>${x.note}</li>`)}</ul>` : ''}` : html`<button data-act="enikki.open">看老師找到的</button>`}${v.see.ask ? html`<p class="ans" style="margin-top:14px"><span lang="ja" style="font-weight:600">${v.see.ask}</span><br><span class="dim">${v.see.askZh}</span></p>` : ''}` : html`<button data-act="enikki.look">請老師對照圖和原文</button>` : ''}
  ${p ? html`<h2 style="margin-top:24px">原文寫了甚麼</h2><p class="note"><span lang="ja">${p.era}</span></p><ul class="ph-list">${p.shown.map(x => html`<li>${x.what}：<span lang="ja">「${x.quote}」</span></li>`)}</ul>${p.absent.length ? html`<h3 style="margin-top:14px">原文沒有寫，畫的人自己決定</h3><ul class="ph-list">${p.absent.map(x => html`<li>${x}</li>`)}</ul>` : ''}${p.note ? html`<p class="note">${p.note}</p>` : ''}` : ''}
  <div class="row" style="margin-top:18px">${runs.has(at.W.id) ? '' : v ? v.img ? html`<button data-act="enikki.again">再畫一次</button>` : '' : html`<button class="pri" data-act="enikki.paint">畫這個場面</button>`}<a class="btn" href="#enikki-scene-${d.text0}--${d.part}">選另一段</a><a class="btn" href="#t-${d.text0}--${d.part}">回到原文</a></div>${v ? '' : html`<p class="note">畫一張約需一至兩分鐘，期間可以離開這一頁。</p>`}${bin()}`, 760);
}
async function openScene(id, part, para) { const t = book.text[id]; if (!t) return { k: 'none' }; part = Math.min(t.parts.length - 1, Math.max(0, part || 0)); const P = await parasOf(id, part); return { k: 'scene', S: { t, part, P, a: P[para]?.s ? para : -1, b: P[para]?.s ? para : -1 } }; }
/** 由一段原文整理出場面，存成一份作品 */
async function scene() {
  const S = at.S, me = at, L = S.P.slice(S.a, S.b + 1).filter(p => p.s.trim()), text = L.map(p => p.s).join('\n'), before = S.P.slice(0, S.a).map(p => p.s).join('\n').slice(-1200); S.busy = new AbortController(); at.err = ''; draw();
  try {
    const { json: v } = await respond({ task: 'enikki-scene', model: 'best', effort: 'medium', schema: SCENE_OUT, name: 'scene_plan', signal: S.busy.signal, system: SCENE, input: `作品：${fence(`${S.t.author}「${S.t.title}」`)}\n${before ? `之前的內容（只供理解人物和地方，不要由這裏抄 quote）：\n${fence(before)}\n` : ''}要畫的一段：\n${fence(text)}` });
    const id = uid(), d = { at: Date.now(), kind: 'scene', title: `${S.t.title}　${text.trim().slice(0, 10)}…`, unit: S.t.unit || '', text0: S.t.id, part: S.part, text, marks: L.map(p => p.m), vs: [], plan: { ...v, shown: v.shown.map(x => ({ ...x, quote: found(x.quote, text) })).filter(x => x.quote), moment: found(v.moment, text) }, stage: 'plan' };
    await saveWork('enikki', id, d); S.busy = null; if (on && at === me) go('enikki-w-' + id);
  } catch (e) { S.busy = null; me.err = aiMessage(e); if (on && at === me) draw(); }
}
/** 登出：日記和圖都不留在記憶體；未畫完的要求已存檔，下次登入可以接回 */
onCloud(() => { if (cloud.in) return; for (const x of [...runs.values(), ...busy.values()]) x.ac.abort(); at.S?.busy?.abort(); runs.clear(); busy.clear(); pens.clear(); works = []; at = { k: 'home' }; });
let nap = 0; const page = {
  async enter(arg) {
    on = true; hideToast(); clearInterval(tick); tick = setInterval(sec, 1000); const [h, ...r] = arg.split('-'), rest = r.join('-');
    if (h === 'w') { const d = await getWork('enikki', rest).catch(() => null); if (!d) { at = { k: 'none' }; return; } d.vs ||= []; const same = at.W?.id === rest; at = { k: 'work', W: { id: rest, d }, v: same ? Math.min(at.v ?? 0, d.vs.length - 1) : d.vs.length - 1, edit: same && at.edit, err: '' }; const v = newest(d); if (v?.job && !v.img && !v.fail && Date.now() - v.job.at < LIFE) chase(rest); return; }
    if (h === 'scene') { const [id, part, para] = rest.split('--'); at = await openScene(id, +part, para === undefined ? -1 : +para); return; }
    if (book.unit[arg]?.mode === 'full') { at = await openScene(textNow(book.unit[arg]), 0, -1); return; } // 有原文的課：選一個場面
    let d = null; if (h === 'new') d = make({ y: store.prefs.year[0] === 'e' ? store.prefs.year : 'e2' }); else if (h === 'p') { const w = await getWork('photo', rest).catch(() => null), t = w?.result?.text; if (t) d = make({ text: t.slice(0, 1200), t: w.unit ? '' : (w.task || '').slice(0, 40), unit: w.unit || '', y: w.y || 'e2' }); } else if (book.unit[arg]) { const u = book.unit[arg], t = live.drafts['w-' + arg] ?? store.notes['w-' + arg]?.text ?? ''; d = make({ text: t.trim().slice(0, 1200), unit: arg, y: u.y }); }
    if (d) { at = { k: 'work', W: { id: uid(), d }, v: 0, err: '' }; return; } at = arg ? { k: 'none' } : { k: 'home' }; works = await listWork('enikki').catch(() => []);
  },
  render: () => (VIEW[at.k] || VIEW.none)(), mount() { fillPics(); },
  leave() { on = false; clearInterval(tick); clearTimeout(nap); if (cloud.in && at.dirty) { at.dirty = false; save(at.W); } },
  acts: {
    plan: () => { const { d } = at.W; if ([...d.text.trim()].length < 10) { toast('再寫一兩句'); return; } const W = at.W; at.dirty = false; save(W); settle(W); plan(W); }, paint: () => paint(at.W), stop: () => busy.get(at.W.id)?.ac.abort(), nopaint: () => runs.get(at.W.id)?.ac.abort(), look: () => { const v = shown(); look(at.W.id, v.n); },
    again: () => { const { d } = at.W, v = newest(d); if (v && !v.img) d.vs.pop(); paint(at.W, v); }, pen: () => { pen(at.W.id, shown().n); draw(); },
    edit: () => { at.edit = true; draw(); scrollTo(0, 0); }, unedit: () => { at.edit = false; const v = newest(at.W.d); Object.assign(at.W.d, { text: v.text, t: v.title, date: v.date, sky: v.sky }); save(at.W); draw(); scrollTo(0, 0); }, ver: i => { at.v = +i; at.open = false; draw(); }, open: () => { at.open = true; draw(); },
    del: async (_, b) => { if (!twice(b, '文字和圖都會刪除，不能還原。')) return; const id = at.W.id; runs.get(id)?.ac.abort(); busy.get(id)?.ac.abort(); clearTimeout(nap); at.dirty = false; at.W = { id: '', d: make({}) }; await dropWork('ai/enikki-' + id); toast('已刪除'); go('enikki'); },
    para: a => { const S = at.S, i = +a; if (S.a < 0 || S.b > S.a) S.a = S.b = i; else if (i === S.a) S.a = S.b = -1; else { S.b = Math.max(S.a, i); S.a = Math.min(S.a, i); } draw(); }, scene, unscene: () => at.S.busy?.abort(),
  },
  input: { set: (v, k) => { at.W.d[k] = v; at.dirty = true; clearTimeout(nap); const W = at.W; nap = setTimeout(() => { at.dirty = false; if (W.d.text.trim()) { save(W); settle(W); } }, 1500); if (k === 'text') { $('#ek-n').textContent = [...v.replace(/\s/g, '')].length; const same = W.d.plan?.of === v.trim(), a = $('#ek-paint'), b = $('#ek-re'); if (a) { a.disabled = !same; b.hidden = same; } } } },
  change: { set: (v, k) => { at.W.d[k] = v; if (at.W.d.text.trim()) save(at.W); }, text: v => v && go('enikki-scene-' + v), part: async v => { at = await openScene(at.S.t.id, +v); draw(); } },
};
export default page;
