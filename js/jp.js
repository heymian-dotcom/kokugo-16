import { html } from './dom.js';
// 假名、聲調、注音、答案比對

export const toHira = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const hasKanji = s => /[一-龯々〆ヶ]/.test(s);
/** 課文的注音記號：{漢字:かな} 是作者或原書自己注的，{漢字;かな} 是自動注的 */
export const SEG = /\{([^{}:;]+)([:;])([^{}]+)\}/g;
export const plainOf = m => m.replace(SEG, '$1');
/** 課文怎樣數句：畫面標色、朗讀、引文連結都用同一種數法，所以只在這裏定義（tools/works.py 有同一套） */
export const CHUNK = /[^。！？」）]*[。！？」）]+|[^。！？」）]+$/g, ENDS = /[。！？]」?）?$/;
/** 去掉詞頭詞尾相同的假名：取り上げる・とりあげる → ['', '取り上', 'とりあ', 'げる'] */
export function split(s, r) { const H = toHira(s), S = [...s]; let a = 0, b = 0; while (a < S.length && !hasKanji(S[a]) && H[a] === r[a]) a++; while (b < S.length - a && !hasKanji(S[S.length - 1 - b]) && H[H.length - 1 - b] === r[r.length - 1 - b]) b++; return [s.slice(0, a), s.slice(a, s.length - b), r.slice(a, r.length - b), b ? s.slice(-b) : '']; }
const SMALL = 'ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ';
export const moras = k => { const o = []; for (const c of k) { if (SMALL.includes(c) && o.length) o[o.length - 1] += c; else o.push(c); } return o; };

/** 詞典式聲調標記：高的部分畫線，降調處折下 */
export function pitch(r, n, cls = '') {
  if (n == null) return html`<span class="pitch ${cls}" lang="ja">${r}</span>`;
  const m = moras(r);
  return html`<span class="pitch ${cls}" lang="ja" role="img" aria-label="${r}，アクセント ${n} 型">${m.map((x, i) => {
    const p = i + 1, high = n === 0 ? p > 1 : n === 1 ? p === 1 : p > 1 && p <= n;
    const rise = p === 1 && n !== 1 && m.length > 1;
    return html`<i class="${high ? 'h' : ''}${n > 0 && p === n ? ' d' : ''}${rise ? ' u' : ''}">${x}</i>`;
  })}</span>`;
}
export const pitchName = (n, r) => n === 0 ? '平板' : n === 1 ? '頭高' : n === moras(r).length ? '尾高' : '中高';

/** 給漢字部分注音，兩端相同的假名不重複標 */
export function ruby(s, r) {
  if (!r || !hasKanji(s) || toHira(s) === toHira(r)) return html`${s}`;
  let a = 0, b = 0; const S = [...s], R = [...r], hs = [...toHira(s)], hr = [...toHira(r)];
  while (a < S.length && !hasKanji(S[a]) && hs[a] === hr[a]) a++;
  while (b < S.length - a && !hasKanji(S[S.length - 1 - b]) && hs[S.length - 1 - b] === hr[R.length - 1 - b]) b++;
  const mid = S.slice(a, S.length - b).join(''), rm = R.slice(a, R.length - b).join('');
  return html`${S.slice(0, a).join('')}<ruby>${mid}<rt>${rm}</rt></ruby>${b ? S.slice(-b).join('') : ''}`;
}

// 羅馬字 → 平假名：沒切到日文輸入法時也能答題
const ROMA = (() => {
  const t = {}, v = 'aiueo';
  const rows = { '': 'あいうえお', k: 'かきくけこ', s: 'さしすせそ', t: 'たちつてと', n: 'なにぬねの', h: 'はひふへほ', m: 'まみむめも', r: 'らりるれろ', g: 'がぎぐげご', z: 'ざじずぜぞ', d: 'だぢづでど', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ' };
  for (const [c, ks] of Object.entries(rows)) [...v].forEach((x, i) => { t[c + x] = ks[i]; });
  Object.assign(t, { ya: 'や', yu: 'ゆ', yo: 'よ', wa: 'わ', wo: 'を', shi: 'し', chi: 'ち', tsu: 'つ', fu: 'ふ', ji: 'じ', ja: 'じゃ', ju: 'じゅ', jo: 'じょ', je: 'じぇ', sha: 'しゃ', shu: 'しゅ', sho: 'しょ', she: 'しぇ', cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', che: 'ちぇ', fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ', thi: 'てぃ', dhi: 'でぃ', va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ', jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ', cya: 'ちゃ', cyu: 'ちゅ', cyo: 'ちょ', wi: 'うぃ', we: 'うぇ', tsa: 'つぁ', tsi: 'つぃ', tse: 'つぇ', tso: 'つぉ', la: 'ぁ', xa: 'ぁ', xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', xtu: 'っ', ltu: 'っ', '-': 'ー' });
  for (const [c, k] of Object.entries({ k: 'き', s: 'し', t: 'ち', n: 'に', h: 'ひ', m: 'み', r: 'り', g: 'ぎ', z: 'じ', d: 'ぢ', b: 'び', p: 'ぴ' })) for (const [y, s] of Object.entries({ ya: 'ゃ', yu: 'ゅ', yo: 'ょ' })) t[c + y] = k + s;
  return t;
})();
/** ime：像輸入法那樣把 nn 一律當作「ん」（kannann → かんあん） */
export function romaToKana(s, ime) {
  let o = '', i = 0; s = s.toLowerCase().replace(/[āâ]/g, 'aa').replace(/[īî]/g, 'ii').replace(/[ūû]/g, 'uu').replace(/[ōô]/g, 'ou').replace(/[ēê]/g, 'ee');
  while (i < s.length) {
    const c = s[i], d = s[i + 1];
    if (!/[a-z\-]/.test(c)) { if (c !== "'") o += c; i++; continue; }
    if (ime && c === 'n' && d === 'n') { o += 'ん'; i += 2; continue; }
    if (c === 'n' && (d === undefined || !/[aiueoy]/.test(d))) { o += 'ん'; i += d === 'n' && !/[aiueoy]/.test(s[i + 2] || '') ? 2 : 1; continue; }
    if (c === d && /[bcdfghjkmpqrstvwyz]/.test(c) || c === 't' && d === 'c') { o += 'っ'; i++; continue; }
    const k = [3, 2, 1].find(n => ROMA[s.slice(i, i + n)]);
    if (k) { o += ROMA[s.slice(i, i + k)]; i += k; } else { o += c; i++; }
  }
  return o;
}

export const norm = (s, ime) => { s = (s || '').normalize('NFKC').replace(/[\s、。，．,.!！?？「」『』（）()・〜~…]/g, ''); if (/[a-z]/i.test(s)) s = romaToKana(s, ime); return toHira(s); };
const typed = s => [...new Set([norm(s), norm(s, true)])].filter(Boolean);
export const sameReading = (input, r) => typed(input).includes(norm(r));
/** 逐字比對，返回 [{t:'=',s}|{t:'-',s}|{t:'+',s}]：- 是漏了的，+ 是多寫的 */
export function diff(a, b) {
  a = [...a]; b = [...b]; const n = a.length, m = b.length, d = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const o = []; const add = (t, s) => { const l = o[o.length - 1]; l && l.t === t ? l.s += s : o.push({ t, s }); };
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { add('=', a[i]); i++; j++; }
    else if (i < n && (j >= m || d[i + 1][j] >= d[i][j + 1])) add('-', a[i++]);
    else add('+', b[j++]);
  }
  return o;
}
export const same = parts => { const eq = parts.filter(p => p.t === '=').reduce((a, p) => a + p.s.length, 0), all = parts.reduce((a, p) => a + p.s.length, 0); return all ? eq / all : 0; };
