import { hash } from './dom.js';
import { load, book } from './live.js';
import { toHira, romaToKana } from './jp.js';
// 字典。三層資料：課文自帶的詞（v）、中英韓釋義 gloss.json、整本 JMdict（dict/，按需要逐小塊讀取）
const NK = 31, NE = 61;
const shard = f => hash(f.slice(0, 2)) % NK;

let kan = null, glossP = null;
const sp = y => y.endsWith('*') ? `（${y.slice(0, -1)}）` : y; // 常用漢字表括號內的特別讀法
/** 漢字表：Map 字 → {k,g,old,rad,st,on,kun,en,jy,py,ko,ex} */
export const kanjiMap = () => kan ||= Promise.all([load('kanji.json'), load('hanzi.json')]).then(([a, b]) => {
  const m = new Map(); a.forEach(x => m.set(x[0], { k: x[0], g: x[1], old: x[2], rad: x[3], st: x[4], on: x[5].map(sp), kun: x[6].map(sp), en: x[7], jy: x[8], py: x[9], ko: x[10], ex: x[11] }));
  b.forEach(x => m.has(x[0]) || m.set(x[0], { k: x[0], g: 9, old: x[1], on: x[2], kun: x[3], en: x[4], jy: x[5], py: x[6], ko: x[7], ex: [] })); return m;
}).catch(e => { kan = null; throw e; });
export let KM = null; kanjiMap().then(m => { KM = m; }).catch(() => {});
export const gradeOf = c => KM?.get(c)?.g ?? 9;

const gloss = () => glossP ||= load('gloss.json').then(l => { const m = new Map(l.map(x => [x[0], x])); m.list = l; return m; }).catch(e => { glossP = null; throw e; });

/** 一批寫法 → Map(寫法 → [詞條編號]) */
async function idsOf(forms) {
  const by = {}; for (const f of new Set(forms)) if (f) (by[shard(f)] ||= []).push(f);
  const out = new Map();
  await Promise.all(Object.entries(by).map(async ([n, fs]) => { const m = await load(`k-${n}.json`, 'dict/'); for (const f of fs) if (Object.hasOwn(m, f)) out.set(f, m[f]); }));
  return out;
}
async function entries(ids) {
  const g = await gloss().catch(() => new Map());
  return Promise.all(ids.map(async id => {
    const r = (await load(`e-${id % NE}.json`, 'dict/')).find(x => x[0] === id); const z = g.get(id);
    return r && { id, k: r[1], r: r[2], s: r[3], p: r[4], f: r[5], zh: z?.[3] || '', ko: z?.[4] || '' };
  })).then(l => l.filter(Boolean));
}

// —— 還原活用形 ——
const GD = { う: 'わいうえお', く: 'かきくけこ', ぐ: 'がぎぐげご', す: 'さしすせそ', つ: 'たちつてと', ぬ: 'なにぬねの', ぶ: 'ばびぶべぼ', む: 'まみむめも', る: 'らりるれろ' };
const TE = { う: 'って', つ: 'って', る: 'って', く: 'いて', ぐ: 'いで', ぬ: 'んで', ぶ: 'んで', む: 'んで', す: 'して' };
const RULES = [];
const R = (from, to, need, name) => RULES.push([from, to, need, name]);
for (const [u, row] of Object.entries(GD)) {
  const [a, i, , e, o] = row, t = TE[u], ta = t.replace('て', 'た').replace('で', 'だ');
  R(a + 'ない', u, '五', '否定'); R(a + 'なかった', u, '五', '否定過去'); R(a + 'なく', u, '五', '否定'); R(a + 'なければ', u, '五', '否定假定'); R(a + 'ず', u, '五', '否定（文語）'); R(a + 'ぬ', u, '五', '否定（文語）'); R(a + 'ん', u, '五', '否定');
  R(a + 'れる', u, '五', '受身・尊敬'); R(a + 'れ', u, '五', '受身・尊敬'); R(a + 'れた', u, '五', '受身・尊敬'); R(a + 'れて', u, '五', '受身・尊敬'); R(a + 'せる', u, '五', '使役'); R(a + 'せ', u, '五', '使役'); R(a + 'せた', u, '五', '使役'); R(a + 'せて', u, '五', '使役'); R(a + 'ば', u, '五', '假定（文語）');
  for (const [m, n] of [['ます', '丁寧'], ['ました', '丁寧過去'], ['ません', '丁寧否定'], ['ましょう', '丁寧意志'], ['たい', '希望'], ['たかった', '希望過去'], ['そう', '様態'], ['ながら', '同時'], ['つつ', '同時'], ['すぎる', '過度'], ['', '連用形']]) R(i + m, u, '五', n);
  R(e + 'ば', u, '五', '假定'); R(e + 'る', u, '五', '可能'); R(e + 'た', u, '五', '可能過去'); R(e + 'ない', u, '五', '不可能'); R(e + 'なかった', u, '五', '不可能'); R(e, u, '五', '命令・已然'); R(o + 'う', u, '五', '意志・推量');
  R(t, u, '五', 'て形'); R(ta, u, '五', '過去'); R(ta + 'ら', u, '五', '假定'); R(ta + 'り', u, '五', '列舉');
}
for (const [t, n] of [['って', 'て形'], ['った', '過去'], ['ったら', '假定']]) R('行' + t, '行く', '五', n);
for (const [m, n] of [['ない', '否定'], ['なかった', '否定過去'], ['なく', '否定'], ['なければ', '否定假定'], ['ず', '否定（文語）'], ['ぬ', '否定（文語）'], ['ん', '否定'], ['ます', '丁寧'], ['ました', '丁寧過去'], ['ません', '丁寧否定'], ['ましょう', '丁寧意志'], ['たい', '希望'], ['たかった', '希望過去'], ['そう', '様態'], ['ながら', '同時'], ['つつ', '同時'], ['すぎる', '過度'], ['て', 'て形'], ['た', '過去'], ['たら', '假定'], ['たり', '列舉'], ['れば', '假定'], ['ろ', '命令'], ['よ', '命令（文語）'], ['よう', '意志'], ['られる', '受身・可能'], ['られ', '受身・可能'], ['られた', '受身・可能'], ['させる', '使役'], ['させ', '使役'], ['させた', '使役'], ['', '連用形']]) R(m, 'る', '一', n);
for (const [m, n] of [['し', '連用形'], ['して', 'て形'], ['した', '過去'], ['したら', '假定'], ['しない', '否定'], ['しなかった', '否定過去'], ['します', '丁寧'], ['しました', '丁寧過去'], ['しません', '丁寧否定'], ['しよう', '意志'], ['すれば', '假定'], ['される', '受身・尊敬'], ['された', '受身・尊敬'], ['されて', '受身・尊敬'], ['させる', '使役'], ['させた', '使役'], ['せず', '否定（文語）'], ['せよ', '命令'], ['しろ', '命令'], ['したい', '希望'], ['する', '']]) R(m, '', 'する', n);
for (const [m, n] of [['き', '連用形'], ['きて', 'て形'], ['きた', '過去'], ['こない', '否定'], ['きます', '丁寧'], ['きました', '丁寧過去'], ['こよう', '意志'], ['くれば', '假定'], ['こられる', '受身・可能']]) { R(m, 'くる', 'カ', n); R('来' + m.slice(1), '来る', 'カ', n); }
for (const [m, n] of [['く', '連用形'], ['くて', 'て形'], ['かった', '過去'], ['くない', '否定'], ['くなかった', '否定過去'], ['ければ', '假定'], ['そう', '様態'], ['さ', '名詞化'], ['き', '連体形（文語）'], ['し', '終止形（文語）'], ['かろう', '推量'], ['すぎる', '過度'], ['げ', '様子']]) R(m, 'い', 'イ形', n);
const BYEND = {}; for (const r of RULES) (BYEND[r[0].slice(-1)] ||= []).push(r);
const cands = w => { const o = [[w, '', '']]; for (const r of [...(BYEND[w.slice(-1)] || []), ...(BYEND[''] || [])]) if (w.endsWith(r[0]) && w.length > r[0].length - (r[2] === 'カ' ? 1 : 0)) o.push([w.slice(0, w.length - r[0].length) + r[1], r[2], r[3]]); if (/[いきぎしちにびみりえけげせぜてでねへべめれ]$/.test(w)) o.push([w + 'る', '一', '連用形']); return o; };
/** 兩層還原：拭えず → 拭える → 拭う；食べられなかった → 食べられる → 食べる */
const deep = w => { const a = cands(w), o = [...a]; for (const [b, need, why] of a) if (need === '一' && /[えけげせぜてねべめれ]る$/.test(b)) for (const [c, n2, y2] of cands(b)) if (n2 && c !== b) o.push([c, n2, `${y2}＋${why}`]); return o; };
const fits = (e, need) => !need || e.s.some(s => s[0].includes(need));

/** 由一段文字的開頭起，找最長的詞。回傳 [{len, form, why, list:[詞條]}]，長的在前 */
export async function scan(text, max = 12) {
  const s = text.slice(0, max).match(/^[^\s、。，．！？!?「」『』（）()…―・：；]+/)?.[0] || ''; if (!s) return [];
  const want = []; for (let n = s.length; n > 0; n--) for (const [w, need, why] of deep(s.slice(0, n))) want.push({ n, w, need, why });
  const at = await idsOf(want.map(x => x.w)), out = [];
  for (const x of want) {
    if (out.length >= 4) break;
    const ids = at.get(x.w); if (!ids) continue; if (out.some(o => o.len < x.n)) continue;
    const list = (await entries(ids.slice(0, 8))).filter(e => fits(e, x.need)); if (list.length && !out.some(o => o.form === x.w)) out.push({ len: x.n, form: x.w, why: x.why, list });
  }
  return out.sort((a, b) => b.len - a.len);
}
/** 準確查一個辭書形 */
export async function look(w, r) {
  const at = await idsOf([w]); let l = await entries((at.get(w) || []).slice(0, 12));
  if (r) { const h = toHira(r), hit = l.filter(e => e.r.some(x => toHira(x) === h)); if (hit.length) l = hit; } return l;
}
let trad = null;
const toJp = async s => { if (!trad) { const m = await kanjiMap(); trad = new Map(); for (const x of m.values()) if (x.old && x.g < 8) trad.set(x.old, x.k); for (const [a, b] of Object.entries({ 溫: '温', 脫: '脱', 說: '説', 內: '内', 吳: '呉', 戶: '戸', 收: '収', 黃: '黄', 綠: '緑', 錄: '録', 產: '産', 歲: '歳', 靜: '静', 淨: '浄', 爭: '争', 強: '強', 彥: '彦', 顏: '顔', 每: '毎', 步: '歩', 爲: '為', 裡: '裏', 衆: '衆', 眾: '衆', 鬥: '闘', 啟: '啓', 查: '査', 羣: '群', 峯: '峰', 牀: '床', 銹: '錆' })) trad.set(a, b); } return [...s].map(c => trad.get(c) || c).join(''); };
/** 搜尋框：日文（漢字、假名、羅馬字、繁體字形）或中文、英文、韓文意思 */
export async function find(q) {
  q = q.trim(); if (!q) return []; const out = new Map(), add = l => l.forEach(e => out.has(e.id) || out.set(e.id, e));
  const jp = await toJp(q), forms = new Set([q, jp]), latin = /^[a-z'\- ]+$/i.test(q), hangul = /[가-힣]/.test(q);
  if (latin) forms.add(romaToKana(q.replace(/ /g, '')));
  if (!hangul) {
    const cs = [...forms].flatMap(deep), at = await idsOf(cs.map(c => c[0])); for (const [w, need] of cs.filter((c, i) => cs.findIndex(d => d[0] === c[0] && d[1] === c[1]) === i).slice(0, 40)) if (at.has(w)) add((await entries(at.get(w).slice(0, 8))).filter(e => fits(e, need)));
    for (const f of forms) if (f.length > 1 && !/[a-z]/i.test(f)) { // 前方一致：同一個小塊裏就有
      const m = await load(`k-${shard(f)}.json`, 'dict/'); const near = Object.keys(m).filter(x => x !== f && x.startsWith(f)).sort((a, b) => a.length - b.length).slice(0, 24); add((await entries([...new Set(near.flatMap(x => m[x].slice(0, 1)))])).sort((a, b) => b.f - a.f).slice(0, 14));
    }
  }
  const g = await gloss().catch(() => null);
  if (g && (hangul || /[一-龥]/.test(q))) { const col = hangul ? 4 : 3, hit = g.list.filter(x => x[col] && x[col].includes(q)).sort((a, b) => a[col].length - b[col].length).slice(0, 14); add(await entries(hit.map(x => x[0]))); }
  if (latin) { const m = await load('eng.json').catch(() => ({})), k = q.toLowerCase().replace(/^(to|a|an|the) /, ''); if (Object.hasOwn(m, k)) { const l = await entries(m[k]), own = [...out.values()]; out.clear(); add(l); add(own); } }
  return [...out.values()].slice(0, 40);
}
