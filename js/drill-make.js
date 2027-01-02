import { store, isDue, state } from './store.js';
import { book, unitFull } from './live.js';
import { respond } from './oai.js';
import { getDoc, setDoc, mergeDoc, CloudError } from './cloud.js';
import { KINDS, karteNotes, karteStats, karteSummary, listWork } from './karte-core.js';
import { TOOLS, runTool, works, workOf, examples, findQuote, flat, inText } from './works.js';
import { parasOf } from './cite.js';
import { look, scan } from './dict.js';
import { SEG, toHira, hasKanji } from './jp.js';
import { wid } from './review.js';
import { shuffle, plusDays, uid } from './dom.js';
import { checked, obj, list, s, one } from './checked.js';
import { STUDENT, fence } from './ai-kit.js';
import { DATA } from './ai.js';
// 補習班的出題：由病歷和溫習記錄選重點 → 在作品裏找真實句子 → 出題 → 程式核對 → 另一位老師不看答案做一次 → 不一致的丟掉補出。
// 畫面在 drill.js。

/** 題型 → 對應的病歷類別。題目用的句子由程式組成，模型只指出考句子的哪一段，所以原文不會被改動 */
export const TYPES = {
  讀音: { k: ['讀音', '長音促音'], ja: '線の言葉の読みを、ひらがなで書きなさい。', zh: '寫出劃線部分的讀音' },
  助詞: { k: ['助詞'], ja: '空いている所に入る助詞を選びなさい。', zh: '選出適當的助詞' },
  活用: { k: ['活用', '敬語', '古文'], ja: '（　）の言葉を、文に合う形にしたものを選びなさい。', zh: '選出正確的活用形' },
  填空: { k: ['和語', '語域'], ja: '空いている所に最もよく合う言葉を選びなさい。', zh: '選出最適當的詞' },
  同形異義: { k: ['漢語同形異義'], ja: '線の言葉は、この文ではどういう意味ですか。', zh: '劃線的詞在這一句是甚麼意思' },
  改錯: { k: ['句子結構', '助詞', '語域'], ja: '線の部分には誤りがあります。正しく直したものを選びなさい。', zh: '劃線部分有錯，選出正確的改法' },
  短文: { k: ['和語', '語域'], ja: 'この言葉を使って、自分のことを一文で書きなさい。', zh: '用這個詞寫一句自己的話，不要只換例句的名詞' },
};
export const NAMES = Object.keys(TYPES), CHOICE = NAMES.filter(t => t !== '短文'); // CHOICE：由程式對答案的六種；短文由老師看
const WAGO = { ja: 'この文を、ふだんの話し言葉に言いかえなさい。', zh: '把漢語換成平日說話會用的和語，意思不變' };
/** 這一題的題目文字 */
export const told = q => q.wago ? WAGO : TYPES[q.t];
/** 十題之中幾題是短文 */
export const writes = (types, n) => !types.includes('短文') ? 0 : types.length > 1 ? 2 : Math.min(n, 5);

// —— 素材 ——
/** 中日同形而意思不同、或者語感有出入的詞；只用作品裏真的出現過的。學生已有 N1，「手紙」「勉強」這些初級的不考 */
const FRIENDS = '丈夫 我慢 遠慮 迷惑 勝手 無理 用意 大方 事情 真面目 無事 邪魔 工夫 挨拶 機嫌 気味 怪我 結構 始末 芝居 十分 調子 適当 都合 人気 非常 百姓 夫人 不便 平気 無心 愛人 一同 縁故 案外 覚悟 看病 清楚 顔色 是非 意地 一応 一番 可憐 得意 不審 用心 気分 道具 皮肉 相当 相談 人間 正気 出世 下品 上品 留守 世話 世間 地味 多分 大抵 格別 案内 辛抱 一層 大変 大概 合点 放心 親切 心地 名人 景気 本気 手前 勘弁 苦労 工面 分別 往来 因果 得心 格好 気色 沙汰 承知 平生 退屈 窮屈 難儀 往生 存外 神妙 頓着 閉口 勘定 横着 利口 臆病 風情 有様 愛想 愛嬌 所詮 細君 書生 無念'.split(' ');
/** 舊假名的句子：考活用和讀音會令人混淆，所以不用 */
const OLD = /[ゐゑヰヱ]|やう[なにだで]|[思云言会合笑向買失負使歌習][ふへは](?![かけ])|ませう|でせう|だらう|[あかさたなはまやら]う。|けふ|てふ/;
const fit = t => t.length >= 12 && t.length <= 90 && /[ぁ-ん]/.test(t) && !OLD.test(t) && !/※|\n/.test(t);
const pick = async (word, { r, text, n = 1 } = {}) => { const L = (await examples(word, { n: 8, r })).filter(x => !x.unit && fit(x.ja)), near = L.filter(x => x.text === text); return [...near, ...shuffle(L.filter(x => x.text !== text))].slice(0, n); };
const where = x => ({ title: x.title, author: x.author, text: x.text, part: x.part, line: x.line, para: x.para, unit: !!x.unit });

/** 最需要練的詞：忘過的、到期的、正在讀的課的生詞 */
async function weakWords(unit) {
  const L = [], seen = new Set(), add = (w, id, p) => { if (!w?.w || seen.has(w.w) || w.w.length > 10 || !/^[ぁ-ヿ一-龯々]+$/.test(w.w)) return; seen.add(w.w); const a = state(id); L.push({ w: w.w, r: w.r || '', zh: w.zh || '', id, lapse: (a?.[6] || 0) > 0 || a?.[0] === 1, p: p + (a?.[6] || 0) * 4 + (isDue(id) ? 3 : 0) + (a?.[0] === 1 ? 4 : 0) - (a?.[0] >= 8 ? 20 : 0) + Math.random() * 2 }); };
  for (const [id, w] of Object.entries(store.own)) add(w, id, 2);
  const us = [...(unit ? [unit] : []), ...Object.entries(store.prog).filter(([k, v]) => book.unit[k] && (v.w || v.on)).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).slice(0, 4).map(([k]) => k)];
  for (const u of await Promise.all([...new Set(us)].map(k => unitFull(k).catch(() => null)))) for (const w of u?.words || []) add(w, wid(u.id, w.w), u.id === unit ? 5 : store.prog[u.id]?.w ? 1 : 0);
  if (L.length < 12) { const y = book.units.filter(u => u.y === store.prefs.year)[0]; for (const w of (y && await unitFull(y.id).catch(() => null))?.words || []) add(w, wid(y.id, w.w), 0); }
  return L.filter(x => x.p > -5).sort((a, b) => b.p - a.p);
}
/** 由一篇作品隨機抽 n 句 */
async function lines(w, n) {
  const all = []; w.parts.forEach(ps => ps.forEach(p => { for (const m of p.match(/[^。！？「」]+[。！？]/g) || []) { const t = m.replace(/^[\s　]+/, ''); if (fit(t) && t.length >= 18) all.push(t); } })); const out = [];
  for (const t of shuffle(all).slice(0, n)) { const r = await findQuote(t, { text: w.id }); if (r.ok && r.ja.includes(t)) out.push({ ja: t, ...where(r.where) }); } return out;
}
async function gather({ unit, types, used }) {
  const M = new Map(), seen = new Set(used), per = new Map(), add = x => { const k = flat(x.ja), c = per.get(x.text) || 0; if (seen.has(k) || !unit && x.text && c >= 6) return false; seen.add(k); per.set(x.text, c + 1); M.set('m' + (M.size + 1), x); return true; }, text = unit ? book.unit[unit].text || unit : '';
  let got = 0; for (const w of (await weakWords(unit)).slice(0, 40)) { if (got >= 16) break; for (const x of await pick(w.w, { r: w.r, text })) got += add({ ja: x.ja, ...where(x), word: w }); } // 同一篇最多六句，免得整份都是同一課
  if (types.includes('同形異義')) { let n = 0; for (const w of shuffle(FRIENDS)) { if (n >= 7) break; for (const x of await pick(w, { text })) n += add({ ja: x.ja, ...where(x), friend: w }); } }
  const { list: all } = await works(), read = Object.entries(store.prog).filter(([k]) => k.startsWith('t-') && book.text[k.slice(2)]).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).slice(0, 3).map(([k]) => k.slice(2)), mine = await workOf(unit), pool = mine && !mine.unit ? [mine] : [...new Set([...read, ...shuffle(all.filter(w => !w.unit && book.text[w.id]?.base && (book.text[w.id]?.g || 0) >= 4)).slice(0, 5).map(w => w.id)])].slice(0, 6).map(id => all.find(w => w.id === id)).filter(Boolean);
  for (const w of pool) for (const x of await lines(w, Math.ceil(14 / pool.length))) add(x);
  // 學生以前寫錯、老師改過的句子
  const ja = t => /[ぁ-ん]/.test(t) && t.length >= 8 && t.length <= 80; for (const x of (await karteNotes({ since: Date.now() - 60 * 86400000 })).filter(x => !x.ok && ja(x.quote) && ja(x.fix) && x.kind !== 'drill').slice(0, 4)) add({ ja: x.fix, was: x.quote, note: x.what });
  return M;
}

// —— 出題 ——
const ITEM = obj({
  src: s('素材編號，例如 m3'), type: one(NAMES, '題型'), k: one(KINDS, '病歷類別'),
  sentence: s('由素材逐字抄下的一段連續文字，10–80 字；一個字、一個標點都不可以改'), target: s('考的一段：在 sentence 裏逐字出現，而且只出現一次'),
  wrong: s('改錯題：代替 target 顯示給學生看的錯誤寫法；其他題型留空'), base: s('活用題：target 的辭書形；其他題型留空'),
  options: list(s(), 4, '四個選項，其中一個和 answer 完全相同；讀音題給空陣列'), answer: s('答案。讀音題是 target 在這一句的平假名讀音；同形異義題是正確的中文解釋；其餘題型就是 target'),
  point: s('考甚麼，中文，25 字以內'), why: s('為甚麼是這個答案：引用這一句裏的字來說明，中文兩三句'),
  traps: list(obj({ o: s('錯的選項，照抄'), why: s('放在這一句為甚麼不對，中文一句') }), 3), tip: s('下次遇到同類句子怎樣判斷：一條可以馬上用的方法，中文一句'),
  word: s('考的是一個詞時，寫它的辭書形；助詞、改錯題留空'), reading: s('word 的平假名讀音；word 留空就留空'), zh: s('word 在這一句的中文意思；word 留空就留空'),
});
const RULES = `你是日本補習班（学習塾）的國語科講師，正在為一位學生出補救練習。${STUDENT}
題目全部由「素材」裏的真實句子改成。網頁會自己把 target 挖空或劃線，所以你只需要指出考哪一段，不可以改動句子。

題型
讀音：target 是含有漢字的詞，照文中的寫法（連送假名）；options 給空陣列；answer 是平假名。素材附有「作者注音」的詞，answer 照作者的，不照字典。選粵語讀音會誤導的、多音的、連濁的、長短音容易弄錯的詞，不要考人人會讀的。
助詞：target 是一個助詞（は、が、を、に、で、と、へ、から、まで、より、も、の、さえ、しか、ばかり、こそ、だに……），options 是四個助詞。避開兩個都說得通的位置（例如「は／が」「に／へ」互換而句子仍然成立）。
活用：target 是動詞、形容詞或助動詞連在一起的活用形，options 是同一個詞的四個不同形式；base 是辭書形。
填空：target 是和語動詞、副詞、慣用的說法，或者素材註明的生詞；options 意思相近，但和這一句的搭配、語氣、自他不合。
同形異義：target 是中文裏也有的漢字詞；options 是四個繁體中文解釋，必須包括中文裏那個會令人誤會的意思。素材註明「同形」的優先用。
改錯：wrong 是學生真的會犯的錯（助詞、自他動詞、活用、把中文說法直譯過來），代替 target 之後句子必須真的不對，不是風格問題；options 是四個改法。素材有「學生寫過」的，優先用那個錯法。

準則
1. 只有一個選項成立。逐個選項放回句子讀一次：只要有另一個也說得通，就換一個位置或者換一句。
2. 錯的選項要是這位學生真的會選的（受中文、粵語影響，或者形近、音近），不要放一看就知道不對的。
3. why 要指出句子裏哪幾個字決定了答案；traps 說明每個錯的選項差在哪裏。不要用「A」「第二個」稱呼選項，次序會打亂。
4. tip 是方法，不是把答案再說一次。
5. 同一句只出一題；同一篇作品最多三題。
6. 出完之後自己當學生做一次，不合準則的換掉。找不到合適句子的題型可以少出，不要勉強。
${DATA}`;
/** 原文帶注音的一段裏，字面 g 的注音：作者自己注的（:）以它為準，字典沒有也算；自動注的不可靠，不用。一個字也沒有注、或者只注了一半，傳回空字串 */
async function rubyOf(m, sen, g) {
  if (!m.text) return ''; const p = (await parasOf(m.text, m.part).catch(() => []))[m.para], at = p ? p.s.indexOf(sen) : -1; if (at < 0) return ''; const a = at + sen.indexOf(g), b = a + g.length; let i = 0, k = 0, r = '', own = false;
  const kana = (t, from) => { for (let j = 0; j < t.length; j++) if (from + j >= a && from + j < b) { if (hasKanji(t[j])) return false; r += toHira(t[j]); } return true; };
  for (const x of p.m.matchAll(SEG)) { const t = p.m.slice(k, x.index); if (!kana(t, i)) return ''; i += t.length; const to = i + x[1].length; if (to > a && i < b) { if (i < a || to > b) return ''; r += toHira(x[3]); own ||= x[2] === ':'; } i = to; k = x.index + x[0].length; }
  return kana(p.m.slice(k), i) && own ? r : '';
}
/** 素材裏作者注了特別讀音的詞：襖＝あお */
async function ownRuby(m) { if (!m.text) return ''; const p = (await parasOf(m.text, m.part).catch(() => []))[m.para]; return p ? [...new Set([...p.m.matchAll(SEG)].filter(x => x[2] === ':' && m.ja.includes(x[1])).map(x => `${x[1]}＝${toHira(x[3])}`))].slice(0, 8).join('、') : ''; }
const line = (id, m) => `${id}｜${m.was ? `學生寫過「${m.was}」，老師改成` : `${m.author}「${m.title}」`}｜${m.ja}${m.word ? `｜生詞：${m.word.w}（${m.word.r}）${m.word.lapse ? '，學生忘過' : ''}` : m.friend ? `｜同形：${m.friend}` : m.note ? `｜${m.note}` : ''}${m.own ? `｜作者注音：${m.own}` : ''}`;

/** 字典是否支持這個讀音；活用形由辭書形推算 */
export async function readOK(t, r) {
  r = toHira(String(r ?? '').trim()); if (!/^[ぁ-ゖー]+$/.test(r)) return false;
  if ((await look(t, r)).some(e => e.r.some(x => toHira(x) === r))) return true;
  for (const h of await scan(t, t.length)) if (h.len === t.length) for (const e of h.list) for (const x of e.r) { let i = 0; while (i < t.length && t[i] === h.form[i]) i++; if (!hasKanji(t.slice(i) + h.form.slice(i)) && toHira(x.slice(0, x.length - (h.form.length - i)) + t.slice(i)) === r) return true; }
  return false;
}
/** 程式核對：素材、逐字、挖空的位置、選項、讀音。傳回題目（選項已打亂），不合格就是原因文字 */
async function sane(q, M) {
  const m = M.get(q.src); if (!m) return '沒有這個素材編號'; const T = q.type, sen = String(q.sentence).trim(), g = String(q.target), a = String(q.answer).trim();
  if (sen.length < 6 || !m.ja.includes(sen)) return '句子和素材不是逐字一樣'; if (!g || sen.split(g).length !== 2) return 'target 不在句子裏，或者出現多於一次';
  const o = [...new Set((q.options || []).map(x => String(x).trim()).filter(Boolean))]; let kana = '', fixed = false;
  if (T === '讀音') { if (!hasKanji(g)) return '讀音題的 target 沒有漢字'; const own = await rubyOf(m, sen, g); if (own ? toHira(a) !== own : !await readOK(g, a)) return own ? `「${g}」作者注音是「${own}」，不是「${a}」` : `字典沒有「${g}」讀「${a}」`; kana = toHira(a); if (own) fixed = true; }
  else { if (o.length !== 4) return '選項不是四個不同的'; if (!o.includes(a)) return '選項沒有答案'; if (T !== '同形異義' && a !== g) return '答案和原文不同'; }
  if (T === '改錯' && (!q.wrong || q.wrong === g || sen.includes(q.wrong))) return '改錯題沒有有效的錯誤寫法'; if (T === '活用' && !(await look(q.base)).length) return `字典沒有辭書形「${q.base}」`;
  let w = String(q.word || '').trim(), r = toHira(String(q.reading || '').trim()), zh = String(q.zh || ''), en = '', ko = ''; const card = m.word?.w === w ? m.word.id : '';
  if (w && !['助詞', '改錯', '活用'].includes(T)) { const L = await look(w, r), e = L.find(e => !r || e.r.some(x => toHira(x) === r)); if (!e) w = r = ''; else { r ||= e.r[0]; zh = (m.word?.w === w && m.word.zh) || zh || e.zh; en = e.s.slice(0, 2).map(x => x[1]).join('；'); ko = e.ko; } } else w = r = '';
  return { t: T, k: q.k, s: sen, g, x: T === '改錯' ? q.wrong : '', b: T === '活用' ? q.base : '', o: T === '讀音' ? [] : shuffle(o), a: kana || a, alt: [], pt: q.point, why: q.why, traps: (q.traps || []).filter(x => o.includes(x.o) && x.o !== a), tip: q.tip, own: T === '讀音' && fixed, w, r, zh, en, ko, card, src: m.was ? null : where(m) };
}
/** 顯示給人（或審題老師）看的句子 */
export const blank = q => q.t === '短文' ? q.wago ? q.s : `「${q.w}」（${q.zh}）　例：${q.s}` : q.t === '讀音' || q.t === '同形異義' ? q.s.replace(q.g, () => `【${q.g}】`) : q.t === '改錯' ? q.s.replace(q.g, () => `【${q.x}】`) : q.s.replace(q.g, () => `＿＿${q.b ? `（${q.b}）` : ''}`);
const ABCD = ['A', 'B', 'C', 'D'];
/** 另一位老師（有 Claude 就由它）不看答案做一次。傳回留下的題目 */
async function solve(L, signal) {
  const { json } = await respond({
    by: 'claude', task: 'drill', model: 'main', effort: 'medium', signal, name: 'solve',
    schema: obj({ answers: list(obj({ n: { type: 'integer', description: '題號' }, ok: list(one(ABCD), 4, '放進句子後文法和意思都成立的選項，全部列出；讀音題給空陣列'), readings: list(s(), 4, '讀音題：這一句裏可以接受的平假名讀音，最合適的放第一；其他題型給空陣列'), flaw: s('題目本身壞了才寫（沒有正確選項、句子不通、改錯題的劃線部分其實沒有錯），否則留空') })) }),
    system: `你是日本高中的國語科教師，負責審題。下面的題目沒有附答案，請逐題獨立作答。
審題的重點是找出「不止一個答案」的題目：把每個選項都放進句子讀一次，凡是母語者會接受的全部列出，不要只列最好的一個；但只是勉強看得懂、母語者不會這樣說的，不要列。【】是劃線部分，＿＿是空格。同形異義題要按這一句的意思選。${DATA}`,
    input: fence('題目', L.map((q, i) => `${i + 1}（${q.t}）${TYPES[q.t].ja}\n${blank(q)}${q.o.length ? '\n' + q.o.map((o, k) => `${ABCD[k]} ${o}`).join('　') : ''}`).join('\n\n')),
  });
  const by = new Map(json.answers.map(a => [a.n, a])), keep = [], drop = [];
  for (const [i, q] of L.entries()) {
    const a = by.get(i + 1), hit = a && (q.t === '讀音' ? a.readings.map(r => toHira(r.trim())) : a.ok.map(c => q.o[ABCD.indexOf(c)])); let why = '';
    if (!a) why = '審題時漏了'; else if (a.flaw.trim()) why = a.flaw.slice(0, 80); else if (!hit.includes(q.a)) why = '審題老師的答案不同'; else if (q.t !== '讀音' && new Set(hit).size > 1) why = '不止一個答案';
    if (!why && q.t === '讀音') for (const r of new Set(hit)) if (r !== q.a && !q.own && await readOK(q.g, r)) q.alt.push(r); // 作者注了音的，只有那一個讀法
    why ? drop.push({ q, why }) : keep.push(q);
  } return { keep, drop };
}
/** 每種題型出幾題：錯得多的多出，每種最少一題 */
export function share(types, n, stats) {
  const bad = new Map(stats.map(x => [x.k, x.bad + x.was / 2])), W = types.map(t => 1 + Math.min(6, TYPES[t].k.reduce((a, k, i) => a + (bad.get(k) || 0) / (i + 1), 0))), all = W.reduce((a, b) => a + b, 0), out = new Map(types.map(t => [t, n >= types.length ? 1 : 0]));
  for (let left = n - [...out.values()].reduce((a, b) => a + b, 0); left > 0; left--) { let k = 0, best = -1; types.forEach((t, i) => { const lack = W[i] / all * n - out.get(t); if (lack > best || k < 0) { best = lack; k = i; } }); out.set(types[k], out.get(types[k]) + 1); } return out;
}

// —— 錯題再考：不是生詞的錯題（助詞、活用、改錯）隔 1、3、7、16、35 日再出 ——
const BOX = 'ai/drillbox', STEP = [1, 3, 7, 16, 35];
const boxed = async () => Object.entries((await getDoc(BOX))?.items || {}).filter(([, x]) => x?.q);
export const dueBox = async () => (await boxed()).filter(([, x]) => x.due <= Date.now()).sort((a, b) => a[1].due - b[1].due).map(([id, x]) => ({ ...x.q, box: id, lv: x.lv || 0 }));
export async function rebox(q, ok) {
  if (ok && !q.box) return false; const id = q.box || uid(), lv = ok ? (q.lv || 0) + 1 : 0, all = q.box ? [] : await boxed(); if (all.length > 100) return false; const { box, lv: _, ...rest } = q;
  if (Object.keys((await getDoc(BOX))?.items || {}).length > 400) await setDoc(BOX, { items: Object.fromEntries(await boxed()) }); // 清走已經學會的空位
  await mergeDoc(BOX, { items: { [id]: ok && lv >= STEP.length ? null : { lv, due: plusDays(STEP[lv]), ...(q.box ? {} : { q: rest }) } } }); q.box = id; q.lv = lv; return true;
}
export const unbox = q => q.box ? mergeDoc(BOX, { items: { [q.box]: null } }) : null;

// —— 短文：全站只有這裏每日逼他用新學的詞寫一句（日本小二開始的「短文づくり」） ——
/** 今日要溫的詞各一題；兩題或以上時，最後一題是把漢語改成和語。skip：前面八題已經考過的詞；past：以前出過的句子 */
async function writing(n, unit, skip, past, signal) {
  const out = [], text = unit ? book.unit[unit].text || unit : ''; for (const w of (await weakWords(unit)).filter(w => !skip.has(w.w)).slice(0, 40)) { if (out.length >= n) break; const [x] = await pick(w.w, { r: w.r, text }); if (!x || x.ja.length > 60) continue; out.push({ t: '短文', k: '和語', s: x.ja, g: x.ja.slice(x.at, x.at + x.len), o: [], a: '', alt: [], traps: [], pt: `用「${w.w}」寫一句`, why: '', tip: '', w: w.w, r: w.r, zh: w.zh, card: w.id, src: where(x) }); }
  if (n > 1) try {
    const { json: v } = await checked({ task: 'drill', model: 'main', effort: 'low', name: 'wago', signal, schema: obj({ ja: s('一句日文，25 至 50 字'), words: list(s('句中要換成和語的漢語，逐字抄錄'), 4), say: s('改成平日說話的一種寫法') }),
      system: `你是日本高中的國語科教師，出「漢語を和語に言いかえる」的練習。${STUDENT}寫一句像通知或報告的日文，用三至四個漢語動詞或名詞（例如「開始する」「確認する」「延期」），內容是成年人日常或工作上會說的事；再把漢語換成和語，寫成平日對同事或朋友說的一句，意思不變。句子自己造，不要用作品原文。${DATA}`, input: past.length ? fence('最近出過的句子，不要重複類似的', past.slice(0, 8).join('\n')) : '出一句。' }, v => [...v.words.filter(w => !v.ja.includes(w)).map(w => `words 的「${w}」不在句子裏`), ...(v.words.length < 2 ? ['words 最少兩個'] : [])]);
    const W = v.words.filter(w => w && v.ja.includes(w)); if (W.length > 1) out[Math.min(out.length, n - 1)] = { t: '短文', wago: 1, k: '和語', s: v.ja, g: '', ws: W, o: [], a: v.say, alt: [], traps: [], pt: '把漢語改成和語', why: '', tip: '', w: '', r: '', zh: '', card: '', src: null };
  } catch (e) { if (e?.code === 'cancelled') throw e; } return out;
}
const SENT = obj({ part: s('學生句子裏要判斷的一截，逐字抄錄'), why: s('中文兩三句，引用他的字說明三件事做到哪幾件'), mark: one(['◎', '○', '△']), hear: s('△ 才寫：聽的人會怎樣理解，中文一句；其他留空'), better: s('同樣意思、更自然的說法（日文），只改必要的字；已經自然就照抄') });
/** 看學生寫的一句 → {part, why, mark, hear, better} */
export async function readSentence(q, v, { signal, onStep } = {}) {
  const { json: j } = await checked({ task: 'drill', model: 'best', effort: 'medium', name: 'tanbun', signal, onStep, tools: [TOOLS.lookup, TOOLS.search_works], onTool: runTool, schema: SENT, context: await karteSummary(),
    system: `你是日本高中的國語科教師，看學生寫的一句短文。${STUDENT}
${q.wago ? '這一題是把漢語改成和語，只看三件事：一、指定的漢語有沒有換成意思相當的和語；二、整句是不是平日說話的語氣；三、原句的意思有沒有漏掉或改變。和參考寫法不同而三件事都做到，就是 ◎。' : '這一題是用指定的詞寫一句自己的話，只看三件事：一、這個詞的意思用得對不對；二、搭配和助詞是不是日本人會這樣配；三、是不是只換了例句的名詞。'}
先抄出要判斷的一截，再寫 why，最後才定 mark：◎ 三件事都做到；○ 意思對，但有一處搭配、助詞或語氣不自然，或者只換了例句的名詞；△ 詞的意思用錯，或者聽的人會誤會。△ 要說出聽的人會怎樣誤會。最後給一句同樣意思、更自然的說法，只改必要的字。不要稱讚。
不肯定日本人會不會這樣配，先用工具查字典和作品裏的用例；查完仍不肯定，就在 why 說明，並且不要給 △。${DATA}`,
    input: `${fence('題目', `${told(q).ja}\n${q.wago ? `${q.s}\n要換的漢語：${q.ws.join('、')}\n參考寫法（只是其中一種）：${q.a}` : `詞：${q.w}（${q.r}）${q.zh}\n作品裏的例句：${q.s}`}`)}\n${fence('學生寫的', v)}` }, j => inText(j.part, v) ? [] : [`part「${j.part}」不是學生句子的原話`]); return { ...j, part: inText(j.part, v) ? j.part : '' };
}

/**
 * 出一份題。types：要哪幾種；unit：只用這一課（可無）；say：說明正在做甚麼。
 * → {items, focus:[重點類別], made, dropped}
 */
export async function make({ unit, types = NAMES, n = 10, say = () => {}, signal }) {
  const gone = () => { if (signal?.aborted) throw new CloudError('cancelled'); };
  say('正在翻病歷和溫習記錄，找出最需要練的地方'); const stats = await karteStats(56), six = types.filter(t => t !== '短文'), W = writes(types, n), due = (await dueBox()).filter(q => types.includes(q.t)), old = six.length ? due.filter(q => q.t !== '短文').slice(0, 3) : [], again = due.filter(q => q.t === '短文').slice(0, W && 1), need = six.length ? n - W - old.length : 0, past = await listWork('drill'), recent = past.slice(0, 6).flatMap(x => (x.data.items || []).map(q => flat(q.s))); gone();
  say('正在作品裏找合適的句子'); const M = six.length ? await gather({ unit, types: six, used: recent }) : new Map(); gone(); if (six.length && M.size < 6) throw new CloudError('empty'); for (const m of M.values()) m.own = await ownRuby(m);
  const want = share(six, need, stats), keep = [], bad = [], memo = await karteSummary(); let made = 0;
  for (let round = 0; keep.length < need && round < 3; round++) {
    const lack = six.map(t => [t, Math.max(0, want.get(t) - keep.filter(q => q.t === t).length)]).filter(([, x]) => x), ask = lack.map(([t, x]) => [t, x + Math.max(1, Math.round(x * 0.4))]);
    say(round ? `有題目不合格，正在補出（還欠 ${need - keep.length} 題）` : '老師正在用真實的句子出題，約需一分鐘'); const usedSrc = new Set([...keep.map(q => q.s)]), mats = [...M].filter(([, m]) => ![...usedSrc].some(x => m.ja.includes(x)));
    const { json } = await respond({ task: 'drill', model: 'best', effort: 'medium', signal, name: 'drill', schema: obj({ items: list(ITEM) }), system: RULES, context: memo, input: `要出的題目：${ask.map(([t, x]) => `${t} ${x} 題`).join('、')}。\n${bad.length ? fence('上一輪不合格的原因，今次避開', bad.slice(-12).join('\n')) + '\n' : ''}${fence('素材', mats.map(([id, m]) => line(id, m)).join('\n'))}` }); gone();
    say('正在逐題查字典和核對原文'); const ok = []; made += json.items.length; for (const q of json.items.slice(0, 24)) { const x = await sane(q, M).catch(() => '核對不到'); if (typeof x === 'string') bad.push(`${q.type}「${String(q.target).slice(0, 12)}」：${x}`); else if (![...keep, ...ok].some(y => y.s === x.s)) ok.push(x); } gone();
    if (!ok.length) continue; say('另一位老師正在不看答案試做一次'); const r = await solve(ok, signal); gone(); bad.push(...r.drop.map(x => `${x.q.t}「${x.q.g}」：${x.why}`)); keep.push(...r.keep);
  }
  const L = []; for (const t of six) L.push(...keep.filter(q => q.t === t).slice(0, want.get(t))); for (const q of keep) if (L.length < need && !L.includes(q)) L.push(q); // 某一種不夠，用其他題型補足
  const front = shuffle([...old, ...L]); if (six.length && front.length < 4) throw new CloudError('bad_json');
  if (W > again.length) say('正在選今日要用來造句的詞'); const items = [...front, ...again, ...(W > again.length ? await writing(W - again.length, unit, new Set(front.map(q => q.w)), past.flatMap(x => (x.data.items || []).filter(q => q.wago).map(q => q.s)), signal) : [])]; gone(); if (!items.length) throw new CloudError('empty');
  return { items, focus: stats.filter(x => x.bad && types.some(t => TYPES[t].k.includes(x.k))).slice(0, 3).map(x => x.k), made, dropped: bad.length };
}
