// 正在進行的事（草稿、做到一半的測驗）與讀取資料檔。
// live 只放純資料：頁面更新或誤按重新整理後可以原樣接上。
export const live = { drafts: {}, quiz: {}, paste: '' };
export const go = r => { const h = '#' + r; if (location.hash === h) dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; };

const cache = new Map(); // 不用普通物件：萬一 Object.prototype 被寫壞，也不會把那裏的東西當作已下載的檔案
/** 讀取本 app 的一個 JSON 檔，預設在 data/ */
export function load(file, dir = 'data/') {
  const at = dir + file; let p = cache.get(at); if (p) return p;
  p = fetch(at, { cache: globalThis.navigator?.onLine === false ? 'force-cache' : 'no-cache' }).then(r => { if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.json(); }).catch(e => { cache.delete(at); throw e; }); cache.set(at, p); return p;
}
/** index.json 載入後放在這裏，全站共用 */
export const book = { years: [], units: [], texts: [], exams: [] };
export async function openBook() {
  const d = await load('index.json'); Object.assign(book, d);
  book.unit = Object.fromEntries(d.units.map(u => [u.id, u])); book.text = Object.fromEntries(d.texts.map(t => [t.id, t])); book.year = Object.fromEntries(d.years.map(y => [y.id, y])); book.exam = Object.fromEntries(d.exams.map(x => [x.id, x]));
}
export const unitsOf = y => book.units.filter(u => u.y === y);
/** 一課的全部本文。多數只有一篇；兩篇對讀的課（斜陽和女生徒）另外的放在 also */
export const textsOf = u => u?.text ? [u.text, ...(u.also || [])] : [];
/** 由課文回到課堂，並打開那一篇 */
export const lessonOf = t => { const u = book.unit[t?.unit], k = textsOf(u).indexOf(t?.id); return u ? `u-${u.id}${k > 0 ? `--text${k + 1}` : ''}` : ''; };
export const unitFull = async id => (await load(`u-${id.split('-')[0]}.json`)).find(u => u.id === id);
export const yearInfo = async y => (await load('years.json')).find(x => x.id === y);
export const stageOf = y => y[0]; // e 小學 j 中學 h 高校 u 大學
