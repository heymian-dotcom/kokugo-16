import { $, html, raw, put } from './dom.js';
import { load, book, unitFull } from './live.js';
import { rb, plainOf, furiClass, kyo } from './reader.js';
import { findQuote, hrefOf, inText, workOf } from './works.js';
import { sheetActs, openWord } from './sheet.js';
import { CHUNK, ENDS } from './jp.js';
// 老師說的話：引文逐一核對，核對到的可以點開看原文，網上來源可以點擊。
// 提示詞要求模型把原文寫成 [[引文]]；沒有標的長句「」也順手核對。結果是可以存檔的純資料（segs），再用 segHtml 畫出來。

/** 放進系統提示的一段：怎樣標引文 */
export const CITE_RULE = '引用本課原文或本站收錄的作品時，一律寫成 [[引文]]（兩個半形方括號），只抄原文，一字不改，不加「」；長句可以用……略去中間。網頁會逐字核對，對不上的會標成「未能在本文找到」。自己造的句子放在「」，並寫明是 AI 例句。不要把意譯、大意或學生的話寫成 [[ ]]。';
/** 串流途中：未核對，先當普通引號顯示，不閃出方括號 */
export const liveText = t => String(t).replace(/\[\[([^\]]*)(?:\]\]|\]?$)/g, '「$1」').replace(/\[$/, '').replace(/\(?\[([^\][]+)\]\((https?:[^)\s]*)\)?\)?/g, '（$1）');
const safe = u => /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : '', host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const isJa = s => /[ぁ-ゖァ-ヺ]/.test(s);
/**
 * 把老師的一段話變成 segs：[{t:'text',s} | {t:'quote',s,ok,cut?,w?} | {t:'link',s,u}]。
 * text：課文或課的 id（先在這裏找）；own：學生自己寫過的字（引用學生的話不用核對）；cites：網上來源。
 */
export async function verify(said, { text, own = '', cites = [] } = {}) {
  const segs = [], urls = new Set(cites.map(c => c.url)), push = s => { if (!s) return; const l = segs[segs.length - 1]; l?.t === 'text' ? l.s += s : segs.push({ t: 'text', s }); };
  const quote = async (s, marked) => {
    const r = await findQuote(s, { text, all: true }).catch(() => null); if (r?.ok) return segs.push({ t: 'quote', s: r.exact || s, ok: true, ...(r.cut ? { cut: true } : {}), w: r.where });
    if (marked && !(own && inText(s, own))) return segs.push({ t: 'quote', s, ok: false, ...(r ? {} : { off: true }) }); // off：原文載入不到，未能核對
    push('「' + s + '」'); if (!marked && r && s.length >= 12 && !(own && inText(s, own)) && !/例句|改寫|改成|改為/.test(segs[segs.length - 1].s.slice(-s.length - 24, -s.length - 2))) segs.push({ t: 'quote', ai: true });
  };
  let at = 0; const all = String(said), RE = /\[\[([^\]]+)\]\]|\(?\[([^\][]+)\]\((https?:\/\/[^)\s]+)\)\)?|「([^「」]{8,160})」/g;
  for (const m of all.matchAll(RE)) {
    push(all.slice(at, m.index)); at = m.index + m[0].length;
    if (m[1] != null) await quote(m[1].split('|')[0].replace(/^「|」$/g, ''), true); else if (m[3]) urls.has(m[3]) && safe(m[3]) ? segs.push({ t: 'link', s: m[2], u: m[3] }) : push(`（${m[2]}）`); else if (isJa(m[4])) await quote(m[4], false); else push(m[0]);
  }
  push(all.slice(at)); return segs;
}
const enc = w => [w.text, w.part, w.line, w.end ?? w.line, w.para, w.unit ? 1 : ''].join('|'), dec = a => { const x = String(a).split('|'); return { text: x[0], part: +x[1], line: +x[2], end: +x[3], para: +x[4], unit: !!x[5] }; };
/** 一句已核對的原文，按下去看前後文。w：findQuote 的 where，或 examples 的一項 */
export const quoteLink = (s, w, more = '') => html`<a class="cite" href="${hrefOf(w)}" data-act="seidoku.src" data-arg="${enc(w)}"><span lang="ja">「${s}」</span><small lang="ja">${w.author ? w.author.replace(/／.*/, '') + '　' : ''}${w.title}${more}</small></a>`;
export const segHtml = segs => (segs || []).map(x => x.t === 'link' ? safe(x.u) ? html`<a href="${x.u}" target="_blank" rel="noopener noreferrer">${x.s}</a>` : x.s : x.t !== 'quote' ? x.s : x.ai ? html`<small class="tag">AI 例句，不是原文</small>` : x.ok && x.w ? quoteLink(x.s, x.w) : html`<span class="cite bad"><span lang="ja">「${x.s}」</span><small>${x.off ? '原文載入不到，未能核對' : '未能在本文找到，不可當作原文'}</small></span>`);
/** 網上來源的清單 */
export const citeList = cites => { const L = (cites || []).filter(c => safe(c.url)); return L.length ? html`<span class="srcs">資料來源：${L.map((c, i) => html`<a href="${c.url}" target="_blank" rel="noopener noreferrer">${i + 1}. ${String(c.title).slice(0, 60)}${host(c.url) ? html`（${host(c.url)}）` : ''}</a>`)}</span>` : ''; };
/** segs → 純文字（給不懂 segs 的舊畫面，也用作下一輪對話的上文） */
export const segText = segs => (segs || []).map(x => x.t === 'link' ? `${x.s}（${x.u}）` : x.t !== 'quote' ? x.s : x.ai ? '（AI 例句，不是原文）' : x.ok ? `「${x.s}」${x.w?.title ? `（《${x.w.title}》）` : ''}` : `「${x.s}」（未能在本文找到，不可當作原文）`).join('');

/** 對話的一則：{me, t, segs?, cites?}。放在 .chat 裏；全站的問老師經 ask-box.js 用它 */
export const turnHtml = t => html`<div class="${t.me ? 'me' : 'cl'}">${t.segs ? html`${segHtml(t.segs)}${citeList(t.cites)}` : t.t}</div>`;

// —— 帶注音的原文段落 ——
/** 一節原文：[{s 純文字, m 帶注音標記}]，段落次序和 works.json 相同 */
export async function parasOf(id, part = 0) {
  if (book.unit[id] && book.unit[id].mode === 'koten') { const t = (await unitFull(id)).text[part]; return t.ja.map((m, i) => ({ m, s: plainOf(m), yomi: t.yomi?.[i] || '' })); }
  return parasIn(await load(`texts/${id}-${part}.json`));
}
/** 閱讀器格式的一節 → 同樣的段落；自己的書（貼文、影相）也用 */
export const parasIn = d => d.p.map(p => { if (!p || p[0] === 't' || p[0] === 'i') return { m: '', s: '' }; const m = p[2].map(t => typeof t === 'string' ? t : t[0]).join(''); return { m, s: plainOf(m), h: p[0] === 'h' }; });
const pieces = (m, line) => { const o = []; for (const c of m.match(CHUNK) || [m]) { o.push([c, line]); if (ENDS.test(c)) line++; } return o; };
let back = null;
/** 在詞語卡的位置打開原文前後幾段，標出那一句。again：看完可以返回的畫面 */
export async function openSource(w, again) {
  sheetActs['close-sheet'](); back = again || null; const d = $('#sheet'), t = await workOf(w.text), n = 2; if (!t) return;
  const P = await parasOf(w.text, w.part), base = w.unit ? w.line - w.para : 0; let a = w.para, b = w.para; for (let c = n; a > 0 && c;) if (P[--a].s) c--; for (let c = n; b < P.length - 1 && c;) if (P[++b].s) c--;
  const start = []; let k = 0; P.forEach((p, i) => { start[i] = w.unit ? base + i : k; if (!w.unit && p.s) k += pieces(p.m, 0).filter(x => ENDS.test(x[0])).length + 1; });
  const g = book.text[w.text]?.g || book.year[book.unit[w.text]?.y]?.g || 9, title = t.heads?.[w.part] || t.title;
  put(d, html`<div class="row sp"><h3 lang="ja">${title}</h3><button class="quiet" data-act="close-sheet" aria-label="關閉">✕</button></div><p class="note" lang="ja">${t.author}${!w.unit && t.parts.length > 1 ? `　${w.part + 1}／${t.parts.length}` : ''}</p>
  <div class="txt h ${kyo(g)} ${furiClass()}" style="--fs:18px" lang="ja">${P.slice(a, b + 1).map((p, i) => p.s ? html`<p>${pieces(p.m, start[a + i]).map(([m, l]) => html`<span class="${l >= w.line && l <= (w.end ?? w.line) ? 'on' : ''}">${raw(rb(m, g))}</span>`)}</p>` : '')}</div>
  <div class="row">${back ? html`<button data-act="seidoku.back">返回</button>` : ''}<a class="btn" href="${hrefOf(w)}">去原文這一節</a><a class="btn cl" href="#seidoku-${w.unit ? w.text : 't-' + w.text}--${w.part}--${w.line}">精讀這一句</a></div>`);
  if (!d.open) try { matchMedia('(min-width:1100px)').matches ? d.show() : d.showModal(); } catch { d.setAttribute('open', ''); } d.scrollTop = 0; $('.on', d)?.scrollIntoView({ block: 'center' });
}
/** 給 seidoku.js 的 acts */
export const citeActs = {
  src: (a, el, e) => { e?.preventDefault?.(); const card = el.closest('#sheet') && el.closest('[data-word]')?.dataset.word; openSource(dec(a), card ? () => openWord(JSON.parse(card)) : null).catch(() => { location.hash = el.getAttribute('href') || location.hash; }); },
  back: () => { const f = back; back = null; f ? f() : sheetActs['close-sheet'](); },
};
