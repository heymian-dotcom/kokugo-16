import { load, book, unitFull, textsOf } from './live.js';
import { look, scan, kanjiMap } from './dict.js';
import { toHira, hasKanji, pitchName, CHUNK, ENDS } from './jp.js';
import { tokenize } from './tok.js';
// 作品全文搜尋、引文核對、查字典：給老師（模型）用的工具，也給網頁核對老師說的話。這個檔案不碰畫面，畫面在 cite.js。
// 全文在 data/works.json（約 1.2MB 壓縮），用例索引在 data/uses.json，都由 tools/works.py 產生，第一次用到才下載。

const RUBY = /\{([^{}:;]+)[:;][^{}]+\}/g, own = id => book.text[id] && !book.text[id].base; // OWN：本站寫的練習文章，不當作作品用例
const pause = () => new Promise(f => setTimeout(f, 0));
let P = null;
/** → {list:[{id, unit?, heads?, title, author, parts:[[段落…]…]}], by:Map} */
export const works = () => P ||= load('works.json').then(d => {
  const list = [...d.t.map(([id, p]) => { const t = book.text[id] || {}; return { id, title: t.title || id, author: t.author || '', parts: p.map(s => s.split('\n')) }; }),
    ...d.u.map(([id, p, heads]) => { const u = book.unit[id] || {}, one = !/[・ほ]/.test(u.author || 'ほ'); return { id, unit: true, title: u.title || id, heads, author: one ? u.author : '', parts: p.map(s => s.split('\n')) }; })];
  return { list, by: new Map(list.map(w => [w.id, w])) };
}).catch(e => { P = null; throw e; });
/** 課文 id、課（單元）id 或作品名 → 作品；沒有原文的課傳回 null */
export async function workOf(id) {
  const { list, by } = await works(); if (!id) return null; const u = book.unit[id]; if (by.has(id)) return by.get(id); if (u?.text && by.has(u.text)) return by.get(u.text); if (u) return null;
  const k = flat(id); return list.find(w => flat(w.title) === k) || (k.length > 1 && list.find(w => flat(w.title).includes(k))) || null;
}

// —— 第幾句：和 reader.js 的 data-l 一樣的算法 ——
const breaks = s => { const o = []; let at = 0; for (const c of s.match(CHUNK) || [s]) { at += c.length; if (ENDS.test(c)) o.push(at); } return o; };
const starts = new WeakMap(); // 每節 → 各段由第幾句開始
function lineAt(w, part, para, at) {
  if (w.unit) return w.parts.slice(0, part).reduce((n, p) => n + p.length, 0) + para; // 古文頁一行一號，各段連續
  const ps = w.parts[part]; let S = starts.get(ps); if (!S) { S = []; let n = 0; for (const p of ps) { S.push(n); if (p) n += breaks(p).length + 1; } starts.set(ps, S); }
  return S[para] + breaks(ps[para]).filter(b => b <= at).length;
}
/** 某字所在的一句，連前後的引號 */
function sentence(s, a, b = a) {
  let i = a, j = b; while (i > 0 && !/[。！？\n]/.test(s[i - 1])) i--; while (i < a && /[」』）\s　]/.test(s[i])) i++; while (j < s.length && !/[。！？\n]/.test(s[j])) j++; while (j < s.length && /[。！？」』）]/.test(s[j])) j++;
  while (i < a && (/[\s　]/.test(s[i]) || s[i] === '「' && !s.slice(i, j).includes('」'))) i++; let t = s.slice(i, j).trimEnd(); if (t.endsWith('」') && !t.includes('「')) t = t.slice(0, -1); return { t, at: a - i };
}
const nameOf = (w, part) => (w.heads?.[part] || w.title).replace(/　+/g, '　');
const place = (w, part, para, at) => ({ text: w.id, part, line: lineAt(w, part, para, at), title: nameOf(w, part), author: w.author, unit: !!w.unit, para, at });
/** 作品在本站的網址；最後一段是句號，閱讀頁捲到那一句 */
export const hrefOf = v => v.unit ? `#u-${v.text}--text--${v.line}` : `#t-${v.text}--${v.part}--${v.line}`;

// —— 核對引文 ——
/** 比對用的形：NFKC、去空白與注音，統一引號和破折號的寫法 */
export const flat = s => String(s ?? '').replace(RUBY, '$1').normalize('NFKC').replace(/[\s\u200b\ufeff]+/g, '').replace(/[『“‘]/g, '「').replace(/[』”’]/g, '」').replace(/[‐‑‒–—―─-]/g, '-').replace(/〜/g, '~');
const flats = new WeakMap();
const flatPart = ps => { let f = flats.get(ps); if (!f) { const a = []; let s = ''; for (const p of ps) { a.push(s.length); s += flat(p); } f = { s, a }; flats.set(ps, f); } return f; };
/** 正規化之後的位置 → 第幾段第幾字 */
function locate(ps, f, i) {
  let lo = 0, hi = f.a.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; f.a[m] <= i ? lo = m : hi = m - 1; } while (lo < ps.length - 1 && !flat(ps[lo])) lo++;
  let need = i - f.a[lo], at = 0; for (const c of ps[lo]) { const n = flat(c).length; if (n && need < n) break; need -= n; at += c.length; } return [lo, Math.min(at, Math.max(0, ps[lo].length - 1))];
}
const bare = q => q.replace(/^[「-]+(?=.)|[」]+$/g, ''), trimEnd = q => q.replace(/[。、,.!?」]+$/, ''), OPEN = /([一-龯々㐀-䶵]+)[（(][ぁ-ゖァ-ヺー・]+[）)]/g;
/** 同一句話容許的幾種寫法：外加的引號、句末標點、括號注音 */
const forms = quote => { const s = String(quote ?? ''), a = flat(s), o = [a, bare(a), trimEnd(bare(a)), trimEnd(bare(flat(s.replace(OPEN, '$1'))))]; return [...new Set(o)].filter(x => x.length > 1); };
const pieces = quote => String(quote ?? '').split(/…+|\.{3,}|（中略）|\(中略\)|［…］/).map(x => trimEnd(bare(flat(x)))).filter(Boolean);
function hit(w, q) { for (let part = 0; part < w.parts.length; part++) { const ps = w.parts[part], f = flatPart(ps), i = f.s.indexOf(q); if (i >= 0) return span(ps, f, part, i, i + q.length - 1); } return null; }
/** 由正規化後的頭尾位置取回原文的字面 */
function span(ps, f, part, i, j) { const [para, at] = locate(ps, f, i), [p2, a2] = locate(ps, f, j); let exact = p2 === para ? ps[para].slice(at, a2 + 1) : [ps[para].slice(at), ...ps.slice(para + 1, p2), ps[p2].slice(0, a2 + 1)].join(''); return { part, para, at, p2, a2, exact: exact.trim() }; }
/** 引文在一段普通文字裏有沒有；中間略去（……）的話，各截都要依次出現 */
export function inText(quote, text) {
  const T = flat(text); if (forms(quote).some(q => T.includes(q))) return true; const L = pieces(quote); if (L.length < 2 || L.some(x => x.length < 3)) return false; let i = 0; for (const x of L) { i = T.indexOf(x, i); if (i < 0) return false; i += x.length; } return true;
}
/**
 * 引文是否逐字存在。text：課文 id（或一段文字）；all：再找全部作品。
 * → {ok, cut?, ja, exact, where:{text,part,line,end,title,author,unit,para,at}}；ja 是原文那一整句，exact 是引文對應的原文字面，cut：引文中間有略去；line–end 是閱讀器的第幾句。
 */
export async function findQuote(quote, { text, all } = {}) {
  const F = forms(quote), L = pieces(quote); if (!F.length) return { ok: false };
  const known = text && (book.text[text] || book.unit[text]); if (text && !known) { if (inText(quote, text)) return { ok: true, ja: String(quote), exact: String(quote), where: { text: '', part: 0, line: -1, title: '', author: '' } }; if (!all) return { ok: false }; }
  const { list } = await works(), mine = book.unit[text] && textsOf(book.unit[text]), first = known ? (await Promise.all((mine?.length ? mine : [text]).map(workOf))).filter(Boolean) : [], pool = [...first, ...(all ? list.filter(w => !first.includes(w)) : [])]; let n = 0;
  const found = (w, h, cut) => { const s = sentence(w.parts[h.part][h.para], h.at); return { ok: true, ...(cut ? { cut: true } : {}), ja: s.t, exact: cut ? String(quote).replace(/^「|」$/g, '') : h.exact, where: { ...place(w, h.part, h.para, h.at), end: lineAt(w, h.part, h.p2, h.a2) } }; };
  for (const w of pool) { if (++n % 12 === 0) await pause(); for (const q of F) { const h = hit(w, q); if (h) return found(w, h); } }
  if (L.length > 1 && L.every(x => x.length >= 4)) for (const w of pool) for (let part = 0; part < w.parts.length; part++) { const f = flatPart(w.parts[part]); let i = 0, a = -1; if (L.every(x => { const k = f.s.indexOf(x, i); if (k < 0 || i && k - i > 1500) return false; if (a < 0) a = k; i = k + x.length; return true; })) return found(w, span(w.parts[part], f, part, a, i - 1), true); }
  return { ok: false };
}
/** 給畫面用：引文前後的段落 → {title, author, paras:[{s, hit}], href} */
export async function around(where, n = 2) {
  const w = (await works()).by.get(where.text); if (!w) return null; const ps = w.parts[where.part], k = where.para; let a = k, b = k; for (let c = n; a > 0 && c > 0; ) if (ps[--a]) c--; for (let c = n; b < ps.length - 1 && c > 0; ) if (ps[++b]) c--;
  return { title: nameOf(w, where.part), author: w.author, href: hrefOf(where), paras: ps.slice(a, b + 1).map((s, i) => ({ s, hit: a + i === k })).filter(p => p.s) };
}

// —— 真實用例 ——
let U = null;
const uses = () => U ||= Promise.all([load('uses.json'), works()]).then(([s, { list }]) => {
  const m = new Map(), kana = new Map(); for (const l of s.split('\n')) { const x = l.split('\t'), e = { w: x[0], r: x[1] || x[0], n: +x[2], at: x.slice(3) }; const a = m.get(e.w); a ? a.push(e) : m.set(e.w, [e]); const h = toHira(e.r), b = kana.get(h); b ? b.push(e) : kana.set(h, [e]); }
  const pos = []; let at = 0; for (const w of list) if (!w.unit) w.parts.forEach((ps, part) => { pos.push([at, w, part]); at += ps.reduce((n, p) => n + p.length + 1, 0); }); return { m, kana, pos };
}).catch(e => { U = null; throw e; });
const example = (w, part, para, at, len) => { const s = sentence(w.parts[part][para], at, at + Math.max(0, len - 1)); return { ja: s.t, title: nameOf(w, part), author: w.author, text: w.id, part, line: lineAt(w, part, para, at), at: Math.max(0, s.at), len, unit: !!w.unit, para }; };
/** 辭書形 → 作品中的真實例句，盡量分散在不同作者。r：同形異音時指定讀音。傳回陣列另有 total（出現次數） */
export async function examples(word, { n = 5, r } = {}) {
  const { m, kana, pos } = await uses(), out = []; let L = m.get(word) || (hasKanji(word) ? [] : kana.get(toHira(word)) || []); if (r && L.length > 1) { const h = toHira(r), k = L.filter(e => toHira(e.r) === h); if (k.length) L = k; }
  L = [...L].sort((a, b) => b.n - a.n).slice(0, hasKanji(word) ? 4 : 1); out.total = L.reduce((a, e) => a + e.n, 0);
  for (let i = 0; out.length < n && L.some(e => e.at[i]); i++) for (const e of L) {
    if (out.length >= n || !e.at[i]) continue; const v = parseInt(e.at[i], 36), g = Math.floor(v / 32); let lo = 0, hi = pos.length - 1; while (lo < hi) { const k = (lo + hi + 1) >> 1; pos[k][0] <= g ? lo = k : hi = k - 1; }
    const [base, w, part] = pos[lo], ps = w.parts[part]; let k = g - base, para = 0; while (para < ps.length && k > ps[para].length) k -= ps[para++].length + 1; if (ps[para]) out.push(example(w, part, para, k, v % 32));
  }
  if (!out.length) { const s = await search([word], { n }); s.hits.forEach(h => out.push(h)); out.total = s.total; } return out;
}
/** 逐字搜尋。forms：同一個詞的不同字面；author：作者名的一部分 → {total, works:[[作品, 次數]], hits} */
export async function search(forms, { n = 10, author, perWork = 2 } = {}) {
  const F = [...new Set((Array.isArray(forms) ? forms : [forms]).map(s => String(s ?? '').replace(RUBY, '$1').trim()).filter(Boolean))].slice(0, 8), { list } = await works(), hits = [], count = []; let total = 0, k = 0; if (!F.length) return { total: 0, works: [], hits };
  const who = author && flat(author), pool = list.filter(w => !own(w.id) && (!who || flat(w.author).includes(who) || flat(w.title).includes(who)));
  for (const w of pool) {
    if (++k % 10 === 0) await pause(); let c = 0; const L = [];
    w.parts.forEach((ps, part) => ps.forEach((s, para) => { for (const f of F) for (let i = s.indexOf(f); i >= 0; i = s.indexOf(f, i + f.length)) { c++; if (L.length < 40) L.push([part, para, i, f.length]); } }));
    if (!c) continue; total += c; count.push([w.title, c]); const E = L.map(x => example(w, ...x)).filter((e, i, a) => e.ja.length < 160 && a.findIndex(y => y.ja === e.ja) === i).sort((a, b) => Math.abs(a.ja.length - 36) - Math.abs(b.ja.length - 36)); hits.push(...E.slice(0, perWork).map((e, i) => ({ ...e, rank: i })));
  }
  hits.sort((a, b) => a.rank - b.rank || Math.abs(a.ja.length - 36) - Math.abs(b.ja.length - 36)); return { total, works: count.sort((a, b) => b[1] - a[1]).slice(0, 12), hits: hits.slice(0, n).map(({ rank, ...h }) => h) };
}

// —— 讀音、聲調 ——
/** 字典的聲調 → {word, r, n, name}；字典沒有就 null */
export async function accentOf(word, reading) { const e = (await look(word, reading)).find(x => x.p != null && x.p >= 0); return e ? { word, r: reading ? toHira(reading) : e.r[0], n: e.p, name: pitchName(e.p, e.r[0]) } : null; }
/** 一句 → 平假名（本站分詞；標點照留）。同形異音要看文意的地方可能不準 */
export const readingOf = async text => (await tokenize(String(text ?? '').replace(RUBY, '$1'))).map(t => t.r || toHira(t.s)).join('');

// —— 給模型的工具 ——
const str = description => ({ type: 'string', description }), opt = (type, description) => ({ type: [type, 'null'], description });
export const TOOLS = {
  lookup: { type: 'function', name: 'lookup', description: '查本站字典（JMdict、常用漢字表、聲調）。講讀音、聲調、詞義之前先查，以字典為準。', parameters: { type: 'object', properties: { word: str('詞的辭書形或文中的字面；也可以是單一個漢字'), reading: opt('string', '平假名讀音，用來區分同形異音；不知道就 null') } } },
  search_works: { type: 'function', name: 'search_works', description: '在本站收錄的近代文學作品（芥川、太宰、漱石、賢治、鴎外、谷崎、安吾、乱歩等七十篇，另有古文）逐字搜尋，取得真實例句和出處。要比較用法、舉例時用它，不要自己造句當作原文。', parameters: { type: 'object', properties: { forms: { type: 'array', items: { type: 'string' }, maxItems: 8, description: '要找的字面，同一個詞的不同寫法和活用形分開列，例如 ["気の毒","気のどく"] 或 ["拭え","拭い","拭う"]' }, author: opt('string', '只找某作者或某作品；全部就 null'), limit: opt('integer', '最多幾句，預設 10') } } },
  get_text: { type: 'function', name: 'get_text', description: '取本站收錄作品的原文。引用原文之前用它核對。', parameters: { type: 'object', properties: { id: str('作品 id、課 id 或作品名'), part: opt('integer', '第幾節，由 0 起；不知道就 null'), find: opt('string', '只要這句前後的段落；要整節就 null'), from: opt('integer', '由第幾段開始（接着上一次未完的）；由頭開始就 null') } } },
  web: { type: 'web_search', search_context_size: 'medium', user_location: { type: 'approximate', country: 'JP', timezone: 'Asia/Tokyo' } },
};
/** 收錄了甚麼，放進系統提示，令模型知道可以取哪些原文 */
export const catalogue = () => book.texts.filter(t => !own(t.id)).map(t => `${t.id}＝${t.author}「${t.title}」${t.parts.length > 1 ? `（${t.parts.length}節）` : ''}`).join('；');
const RUN = {
  async lookup({ word, reading }) {
    word = String(word || '').trim().slice(0, 30); let L = await look(word, reading || ''), why = ''; if (!L.length) { const h = (await scan(word))[0]; if (h) { L = h.list; why = h.why ? `${word}＝${h.form} 的${h.why}` : ''; } }
    const K = [...new Set(word)].filter(hasKanji).slice(0, 4), M = K.length ? await kanjiMap() : null;
    return { word, ...(why ? { why } : {}), entries: L.slice(0, 5).map(e => ({ word: e.k.slice(0, 3), reading: e.r.slice(0, 3), accent: e.p >= 0 ? `${e.p} 型（${pitchName(e.p, e.r[0])}）` : '字典沒有', meaning: e.s.slice(0, 5).map(s => `${s[0] ? s[0] + '：' : ''}${s[1]}`), zh: e.zh, ko: e.ko })), kanji: K.map(c => M.get(c)).filter(Boolean).map(k => ({ k: k.k, on: k.on, kun: k.kun, cantonese: k.jy })), ...(L.length ? {} : { note: '字典沒有這個詞' }) };
  },
  async search_works({ forms, author, limit }) { const s = await search(forms, { n: Math.max(1, Math.min(20, limit || 10)), author }); return { total: s.total, in_works: s.works, hits: s.hits.map(h => ({ ja: h.ja, work: h.title, author: h.author, id: h.text, part: h.part })), ...(s.total ? {} : { note: '收錄作品中沒有這個字面' }) }; },
  async get_text({ id, part, find, from }) {
    const w = await workOf(id); if (!w) { const u = book.unit[id] && await unitFull(id); if (!u) return { error: '本站沒有收錄這篇' }; return { title: book.unit[id].title, note: '這一課沒有收錄原文，下面是本站自己寫的講義', text: (u.lesson ? u.lesson.map(s => `${s.h}\n${s.b}`).join('\n') : [u.lead, u.guide?.plot, u.guide?.style].filter(Boolean).join('\n')).slice(0, 6000) }; }
    let pt = Math.min(w.parts.length - 1, Math.max(0, part || 0)), a = Math.max(0, from || 0); const head = { id: w.id, title: w.title, author: w.author, parts: w.parts.length };
    if (find) { let h = null; for (const q of forms(find)) if ((h = hit(w, q))) break; if (!h) return { ...head, error: '原文沒有這一句，不可以當作引文' }; pt = h.part; a = h.para; for (let n = 0; a > 0 && n < 700; ) n += w.parts[pt][--a].length; }
    const ps = w.parts[pt], out = []; let n = 0, i = a; for (; i < ps.length && n < (find ? 1800 : 9000); i++) { if (ps[i]) out.push(ps[i]); n += ps[i].length; }
    const extra = w.unit && !find ? (await unitFull(w.id))?.text?.[pt] : null; return { ...head, part: pt, text: out.join('\n'), ...(i < ps.length && !find ? { next: i } : {}), ...(extra ? { kanbun: extra.kanbun || undefined, gendai: extra.gendai } : {}) };
  },
};
/** 執行工具：結果可以直接交回給模型。模型寫錯參數不會丟出錯誤 */
export async function runTool(name, args) { const f = Object.hasOwn(RUN, name) && RUN[name]; if (!f) return { error: '沒有這個工具' }; try { return await f(args || {}); } catch (e) { return { error: /\d{3}$/.test(String(e?.message)) || e instanceof TypeError ? '資料載入不到，可能斷了線' : '執行不到' }; } }
