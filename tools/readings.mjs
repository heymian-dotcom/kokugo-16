// 用 app 內置的分詞詞典離線製作延伸閱讀。Node 22.12+，不需要網絡。
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { annotate, bare } from '../js/furi.js';
import { plainOf, toHira } from '../js/jp.js';

const bareKey = k => k.replace(/\(\?.*?\)/g, '');
const file = name => new URL('../' + name, import.meta.url);
globalThis.fetch = async name => new Response(await readFile(file(name)));
const catalog = JSON.parse(await readFile(file('raw/reading/catalog.json')));
const fixes = JSON.parse(await readFile(file('raw/reading/readings.json')));
// 假名多的課文：課文裏的寫法（正則，可以寫明後面接甚麼）→「辭書形:讀音:中文:英文」，只有辭書形一定要寫。中文只補字典沒有的
const kana = JSON.parse(await readFile(file('raw/reading/words.json')));
for (const id of [...Object.keys(fixes), ...Object.keys(kana)]) assert(catalog.some(r => r.id === id), id);
/** → tokenize 的 own；used 記下用過的，寫錯了或者課文改了就會報錯 */
function ownWords(W, used, notes) {
  const L = Object.entries(W).map(([k, v]) => { const [b, r, zh, en] = v.split(':'); return [k, new RegExp(k, 'y'), b, r, zh, en]; }).sort((a, b) => b[0].replace(/\(.*/, '').length - a[0].replace(/\(.*/, '').length);
  return (s, i) => { for (const [k, re, b, r0, zh, en] of L) { re.lastIndex = i; const m = re.exec(s); if (m) { const r = r0 || toHira(m[0]); used.add(k); if (zh) notes.set(b + '|' + r, [en || '', zh]); return [m[0].length, b, r]; } } };
}
for (const { id } of catalog) {
  const lines = (await readFile(file('raw/reading/' + id + '.txt'), 'utf8')).trimEnd().split('\n');
  const src = lines.map(s => s.replace(/^## /, ''));
  // 鍵是要注音的字；同一個字有兩讀時用正則的前後條件分開，例如「表(?=の)」只管「表の…」
  const words = Object.entries(fixes[id] || {}).sort(([a], [b]) => bareKey(b).length - bareKey(a).length).map(([k, r]) => [new RegExp(k, 'y'), r, k]);
  const pattern = new RegExp('\\{[^}]+\\}|' + words.map(w => w[2]).join('|'), 'g'), hit = new Map();
  // 人名若跨詞，先按一個詞分，再把編輯加的注音標成分號，讓「原文注音」仍只顯示底本的注音。
  const added = new Set();
  const text = src.join('\n'), used = new Set(), notes = new Map();
  const d = await annotate(fixes[id] ? text.replace(pattern, (s,i) => {
    if (s[0] === '{') return s;
    const w = words.find(w => { w[0].lastIndex = i; return w[0].exec(text)?.[0] === s; });
    if (!w) return s;
    added.add(bare(text.slice(0,i)).length); hit.set(w[2], s);
    return `{${s}:${w[1]}}`;
  }) : text, undefined, kana[id] && ownWords(kana[id], used, notes));
  assert.deepEqual(Object.keys(kana[id] || {}).filter(k => !used.has(k)), [], id + ' words.json');
  for (const w of Object.values(d.v)) { const x = notes.get(w[0] + '|' + w[1]); if (x) [w[3], w[4]] = x; }
  // 朗讀一定照讀，見 js/yomi.js。底本已經注了音的詞不會再加注，但朗讀仍然要知道
  if (fixes[id]) d.fix = [...new Set(Object.entries(fixes[id]).map(([k, r]) => { const w = hit.get(k) || k; assert(!w.includes('('), id + ' readings.json 用不著：' + k); return w + '|' + toHira(r); }))];
  let offset = 0;
  for (const [i, p] of d.p.entries()) {
    if (lines[i].startsWith('## ')) p[0] = 'h';
    if (!p) { assert.equal(src[i], ''); offset++; continue; }
    // 合併標點，讓引用及朗讀共用同一句號編碼。
    const out = [];
    for (const t of p[2]) {
      if (Array.isArray(t)) {
        const m = t[0];
        t[0] = m.replace(/\{([^{}:;]+):([^{}]+)\}/g,(all,w,r,at) =>
          added.has(offset + plainOf(m.slice(0,at)).length) ? `{${w};${r}}` : all);
        const match = /^\{([^{}:;]+)[:;]([^{}]+)\}$/.exec(t[0]);
        if (match && d.v[t[1]][0] === match[1]) d.v[t[1]][1] = match[2];
      }
      offset += plainOf(typeof t === 'string' ? t : t[0]).length;
      if (typeof t === 'string' && typeof out.at(-1) === 'string') out[out.length - 1] += t;
      else out.push(t);
    }
    offset++; p[2] = out;
    assert.equal(out.map(t => plainOf(typeof t === 'string' ? t : t[0])).join(''), bare(src[i]), id);
  }
  await writeFile(file('data/texts/' + id + '-0.json'), JSON.stringify(d));
}
console.log(catalog.length, 'readings');
