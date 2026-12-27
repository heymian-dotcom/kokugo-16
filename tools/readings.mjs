// 用 app 內置的分詞詞典離線製作延伸閱讀。Node 22.12+，不需要網絡。
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { annotate, bare } from '../js/furi.js';
import { plainOf } from '../js/jp.js';

const file = name => new URL('../' + name, import.meta.url);
globalThis.fetch = async name => new Response(await readFile(file(name)));
const catalog = JSON.parse(await readFile(file('raw/reading/catalog.json')));
const fixes = JSON.parse(await readFile(file('raw/reading/readings.json')));
for (const { id } of catalog) {
  const lines = (await readFile(file('raw/reading/' + id + '.txt'), 'utf8')).trimEnd().split('\n');
  const src = lines.map(s => s.replace(/^## /, ''));
  const words = fixes[id] || {};
  const pattern = new RegExp('\\{[^}]+\\}|' + Object.keys(words).sort((a,b) => b.length - a.length).join('|'), 'g');
  // 人名若跨詞，先按一個詞分，再把編輯加的注音標成分號，讓「原文注音」仍只顯示底本的注音。
  const added = new Set();
  const text = src.join('\n');
  const d = await annotate(fixes[id] ? text.replace(pattern, (s,i) => {
    if (!words[s]) return s;
    added.add(bare(text.slice(0,i)).length);
    return `{${s}:${words[s]}}`;
  }) : text);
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
