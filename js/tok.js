// 瀏覽器內的日文分詞（IPADIC 詞典 + Viterbi）。只在「貼文讀解」時才載入，之後留在記憶體。
const KANJI = /[一-龯々〆仝㐀-䶵]/;
const cls = c => KANJI.test(c) ? 'KANJI' : /[ぁ-ゖ]/.test(c) ? 'HIRAGANA' : /[ァ-ヺー]/.test(c) ? 'KATAKANA' : /[0-9０-９]/.test(c) ? 'NUMERIC' : /[A-Za-zＡ-Ｚａ-ｚ]/.test(c) ? 'ALPHA' : /\s/.test(c) ? 'SPACE' : /[!-~、。「」『』（）…―ー・？！〜～]/.test(c) ? 'SYMBOL' : 'DEFAULT';
async function gunzip(b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') { const o = (await import('./gunzip.js')).gunzipSync(u); return o.buffer.slice(o.byteOffset, o.byteOffset + o.byteLength); } // Safari 16.3 或以前
  return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
let ready = null;
export const loadTok = (onStep = () => {}) => ready ||= (async () => {
  const get = async f => { const r = await fetch('dict/' + f, { cache: globalThis.navigator?.onLine === false ? 'force-cache' : 'no-cache' }); if (!r.ok) throw new Error(f); return r.json(); };
  onStep('下載分詞詞典'); const [a, b] = await Promise.all([get('tok-lex.json'), get('tok-mat.json')]);
  onStep('整理詞典'); const text = new TextDecoder().decode(await gunzip(a.lex)), mat = new Int16Array(await gunzip(b.m)), N = b.n;
  const lex = new Map(); let L = 0, R = 0, P = '', max = 1;
  for (const line of text.split('\n')) {
    if (line[0] === '\x01') { const x = line.slice(1).split(','); L = +x[0]; R = +x[1]; P = x[2]; continue; }
    const x = line.split('\t'), s = x[0], e = [L, R, +x[1], P, x[2] || '', x[3] || '']; if (s.length > max) max = s.length;
    const l = lex.get(s); l ? l.push(e) : lex.set(s, [e]);
  }
  const unk = {}; for (const [c, l, r, w, p] of a.unk) (unk[c] ||= []).push([l, r, w, p, '', '']);
  return { lex, mat, N, unk, max: Math.min(max, 12) };
})().catch(e => { ready = null; throw e; });

/** 一句 → [{s 表記, r 讀音(平假名), b 辭書形, p 詞性}]。own(s, i)：編輯指定由第 i 個字開始的詞，傳回 [長度, 辭書形, 讀音]；低學年課文全是假名，「かぶが」分詞程式會當作動詞「被る」 */
function sentence(T, s, own) {
  const n = s.length, ends = Array.from({ length: n + 1 }, () => []); ends[0].push({ R: 0, cost: 0, prev: null });
  for (let i = 0; i < n; i++) {
    if (!ends[i].length) continue;
    const add = (len, w) => {
      let best = null, bc = Infinity;
      for (const p of ends[i]) { const c = p.cost + T.mat[p.R * T.N + w[0]] + w[2]; if (c < bc) { bc = c; best = p; } }
      ends[i + len].push({ R: w[1], cost: bc, prev: best, s: s.slice(i, i + len), w });
    };
    let hit = false; const mine = own?.(s, i); if (mine) { const [L, R, , P] = T.lex.get('猫')[0]; add(mine[0], [L, R, -20000, P, '', '', mine[1], mine[2]]); } // 當名詞接前後文；成本極低，一定選中
    for (let l = 1; l <= T.max && i + l <= n; l++) { const e = T.lex.get(s.slice(i, i + l)); if (e) { hit = true; for (const w of e) add(l, w); } }
    const c = cls(s[i]); let k = 1; while (i + k < n && cls(s[i + k]) === c && k < 24) k++;
    if (!hit || c === 'KATAKANA' || c === 'ALPHA' || c === 'NUMERIC') for (const w of T.unk[c] || T.unk.DEFAULT) { add(k, w); if (c === 'KANJI') for (let l = 1; l < Math.min(k, 3); l++) add(l, w); }
  }
  let best = null, bc = Infinity; for (const p of ends[n]) { const c = p.cost + T.mat[p.R * T.N]; if (c < bc) { bc = c; best = p; } }
  const o = []; for (let p = best; p && p.s; p = p.prev) o.push(p);
  return o.reverse().map(({ s, w }) => w[6] ? { s, r: w[7], p: w[3], b: w[6], own: 1 } : ({ s, r: w[4], p: w[3], b: w[5] ? s.slice(0, s.length - (w[5].charCodeAt(0) - 48)) + w[5].slice(1) : s }));
}
export async function tokenize(text, onStep, own) {
  const T = await loadTok(onStep), o = [];
  for (const part of text.match(/[^。！？!?\n]*[。！？!?\n]|[^。！？!?\n]+$/g) || []) if (part) o.push(...(part.trim() ? counters(sentence(T, part, own)) : [{ s: part, r: '', b: part, p: 's' }]));
  return o;
}

// —— 數詞＋助數詞：一匹 いっぴき、三本 さんぼん、四人 よにん（分詞詞典只會逐字給讀音） ——
const NUM = { 一: 'いち', 二: 'に', 三: 'さん', 四: 'よん', 五: 'ご', 六: 'ろく', 七: 'なな', 八: 'はち', 九: 'きゅう', 十: 'じゅう', 何: 'なん' };
const SOK = { 一: 'いっ', 六: 'ろっ', 八: 'はっ', 十: 'じゅっ' };
const CNT = {}; // 助數詞 → [讀音, 促音化的數, 三和何之後的讀音]
const H = '一六八十', T = '一八十';
for (const [c, r, v] of [['本', 'ほん', 'ぼん'], ['匹', 'ひき', 'びき'], ['杯', 'はい', 'ばい'], ['分', 'ふん', 'ぷん'], ['泊', 'はく', 'ぱく'], ['発', 'はつ', 'ぱつ']]) CNT[c] = [r, H, v, 1];
for (const [c, r, v] of [['回', 'かい'], ['個', 'こ'], ['軒', 'けん', 'げん'], ['階', 'かい', 'がい'], ['巻', 'かん'], ['曲', 'きょく'], ['か月', 'かげつ'], ['カ月', 'かげつ'], ['ヶ月', 'かげつ']]) CNT[c] = [r, H, v];
for (const [c, r, v] of [['冊', 'さつ'], ['歳', 'さい'], ['足', 'そく', 'ぞく'], ['週間', 'しゅうかん'], ['種類', 'しゅるい'], ['頭', 'とう'], ['通', 'つう'], ['点', 'てん'], ['章', 'しょう'], ['着', 'ちゃく']]) CNT[c] = [r, T, v];
const SPECIAL = { 一人: 'ひとり', 二人: 'ふたり', 四人: 'よにん', 七人: 'しちにん', 四時: 'よじ', 七時: 'しちじ', 九時: 'くじ', 四年: 'よねん', 四月: 'しがつ', 七月: 'しちがつ', 九月: 'くがつ', 二日: 'ふつか', 三日: 'みっか', 四日: 'よっか', 五日: 'いつか', 六日: 'むいか', 七日: 'なのか', 八日: 'ようか', 九日: 'ここのか', 十日: 'とおか', 二十日: 'はつか' };
const DIG = '〇一二三四五六七八九';
/** 修正一句之內的數量詞讀音，並把漢字數詞和助數詞合成一個詞 */
export function counters(L) {
  const o = [];
  for (let i = 0; i < L.length; i++) {
    let j = i, n = ''; while (j < L.length && /^[一二三四五六七八九十何0-9０-９]+$/.test(L[j].s)) n += L[j++].s;
    const c = L[j]; if (!n || !c) { o.push(L[i]); continue; }
    const kan = !/[0-9０-９]/.test(n), last = kan ? n.at(-1) : (d => d === 0 && n.length > 1 ? '十' : DIG[d])(+n.at(-1).normalize('NFKC')), sp = kan && SPECIAL[n + c.s], C = CNT[c.s];
    if (sp) { o.push({ s: n + c.s, r: sp, b: n + c.s, p: 'n' }); i = j; continue; }
    if (!C) { o.push(L[i]); continue; }
    const [r, sok, v, pp] = C, hit = sok.includes(last), cr = hit && pp ? 'ぱぴぷぺぽ'['はひふへほ'.indexOf(r[0])] + r.slice(1) : '三何'.includes(last) && v ? v : c.s === '分' && last === '四' ? 'ぷん' : r;
    if (kan) o.push({ s: n + c.s, r: [...n].map((d, k) => k === n.length - 1 && hit ? SOK[d] : NUM[d]).join('') + cr, b: n + c.s, p: 'n' });
    else { for (let k = i; k < j; k++) o.push(L[k]); o.push({ ...c, r: cr }); }
    i = j;
  }
  return o;
}
