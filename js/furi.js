import { hasKanji, split, toHira } from './jp.js';
import { tokenize } from './tok.js';
import { newForm } from './forms.js';
// 純文字 → 閱讀器的課文格式（reader.js 的 body）。{漢字:かな} 是原書自己的注音，照原書顯示；其餘由分詞程式補上 {漢字;かな}。
// 影相課文（photo.js）用；貼文讀解（tools.js）也可以用。

export const RUBY = /\{([^{}:;]+):([^{}:;]+)\}/g;
export const bare = s => String(s ?? '').replace(RUBY, '$1');
const KANA = /^[\sぁ-ゖァ-ヺー・々ゝゞヽヾA-Za-z]+$/;
/** 模型寫的注音記號 → 標準形；讀音不是假名、括號不成對的，只留下漢字，不可以令正文多出字來 */
export const tidyRuby = s => String(s ?? '').replace(/[｛{]([^{}｛｝:：;；\n]+)[:：;；|｜]([^{}｛｝:：;；\n]+)[｝}]/g, (_, b, r) => KANA.test(r) && b.trim() ? `\u0001${b.trim()}\u0002${r.trim()}\u0003` : b).replace(/[{}｛｝]/g, '').replace(/\u0001/g, '{').replace(/\u0002/g, ':').replace(/\u0003/g, '}');

/** 詞的注音只標在漢字上：食べる＋たべる → {食;た}べる */
const auto = (s, r) => { if (!r || !hasKanji(s)) return s; const [x, b, y, z] = split(s, r); return x + (y ? `{${b};${y}}` : b) + z; };
/** 活用形的讀音 → 辭書形的讀音：拭え（ぬぐえ）→ ぬぐえる */
const baseR = ({ s, r, b }) => { if (!r) return hasKanji(b) ? '' : toHira(b); if (s === b) return r; let i = 0; while (i < s.length && s[i] === b[i]) i++; return hasKanji(s.slice(i) + b.slice(i)) ? '' : r.slice(0, Math.max(0, r.length - (s.length - i))) + b.slice(i); };
/** 一行 → {s: 去掉注音的字, at: [[起, 止, 讀音]]} */
function open(line) { let s = '', i = 0; const at = []; for (const m of line.matchAll(RUBY)) { s += line.slice(i, m.index); at.push([s.length, s.length + m[1].length, m[2]]); s += m[1]; i = m.index + m[0].length; } return { s: s + line.slice(i), at }; }

/** → {p, v}，直接交給 body()。舊字體換成現行字才分詞和查字典，畫面照原文。onStep：第一次要下載分詞詞典時的進度；own：編輯指定的詞（見 tok.js） */
export async function annotate(text, onStep, own) {
  const v = {}, ids = new Map(), p = [], old = await newForm().catch(() => new Map()); let n = 0;
  for (const line of String(text ?? '').replace(/\r/g, '').split('\n')) {
    if (!line.trim()) { p.push(0); continue; }
    const { s, at } = open(line), now = s.replace(/[一-龯㐀-䶿豈-﫿]/g, c => old.get(c)?.length === 1 ? old.get(c) : c), toks = await tokenize(now, onStep, own), out = []; let i = 0;
    for (let k = 0; k < toks.length; k++) {
      let t = toks[k], a = i, b = i + t.s.length; const own = () => at.filter(x => x[0] < b && x[1] > a);
      while (k + 1 < toks.length && own().some(x => x[1] > b)) { const u = toks[++k]; t = { s: t.s + u.s, r: t.r && u.r ? t.r + u.r : '', b: t.s + u.b, p: t.p }; b += u.s.length; } // 原書的注音橫跨兩個詞：合成一個詞
      const mine = own(), face = s.slice(a, b); i = b; if (!/[ぁ-ヿ一-龯㐀-䶿豈-﫿々]/.test(t.s) || 'psx'.includes(t.p) && !hasKanji(t.s) && !mine.length) { out.push(face); continue; }
      let shown = ''; if (mine.length) { let j = a; for (const [x, y, r] of mine) { shown += s.slice(j, x) + `{${s.slice(x, y)}:${r}}`; j = y; } shown += s.slice(j, b); } else shown = auto(face, t.r);
      const nxt = toks[k + 1]?.s || '', nxt2 = toks[k + 2]?.s || '';
      const nounLike = !t.own && !hasKanji(face) && t.p === 'v' && t.b !== face && (/^(?:が|の|を|へ|から|まで|より|や)$/.test(nxt) || /^(?:は|も)$/.test(nxt) && !/^[しせす]/.test(nxt2));
      const base = nounLike ? face : t.b, rd = t.own ? t.r : nounLike ? toHira(face) : baseR(t), key = base + '|' + rd; if (!ids.has(key)) { ids.set(key, ++n); v[n] = [base, rd, '', '', '', '', -1]; } out.push([shown, ids.get(key)]);
    }
    p.push(['', 0, out]);
  }
  return { p, v };
}
/** 句末不完整的一截由哪裏開始（這一頁最後一句未完，要接下一頁）；沒有就是文字的長度 */
export const tailAt = s => { const t = s.replace(/\s+$/, ''); if (!t || /[。！？!?…―」』）)】〉》]$/.test(t)) return s.length; const m = t.match(/[^。！？!?\n]*$/); return m ? t.length - m[0].length : s.length; };
/** 逐頁的文字接成一篇：前一頁最後一句未完就直接接上，否則另起一行。joins[i]：第 i 頁和下一頁是不是同一句（使用者可以改） */
export function joinPages(texts, joins = []) {
  let o = ''; texts.forEach((t, i) => { t = String(t ?? '').replace(/^\n+|\s+$/g, ''); if (!t) return; if (!o) { o = t; return; } const flow = joins[i - 1] ?? tailAt(o) < o.length; o += flow ? t.replace(/^[\s　]+/, '') : '\n' + t; }); return o;
}
/** 引文在原文裏的樣子：略去空白和全半形的分別後逐字找，找到就傳回原文那一截，找不到是空字串。中間略去的不算 */
export function found(quote, text) {
  const norm = c => c.normalize('NFKC').replace(/\s/g, ''), T = bare(text), at = []; let s = '', i = 0; for (const c of T) { const n = norm(c); for (let k = 0; k < n.length; k++) at.push([i, i + c.length]); s += n; i += c.length; }
  const q = [...bare(quote)].map(norm).join(''); for (const x of [q, q.replace(/^[「『"]+|[」』"]+$/g, ''), q.replace(/[。、]+$/, '')]) { const k = x ? s.indexOf(x) : -1; if (k >= 0) return T.slice(at[k][0], at[k + x.length - 1][1]); } return '';
}
