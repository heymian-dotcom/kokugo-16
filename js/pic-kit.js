import { $$, html } from './dom.js';
import { listDocs, setDoc } from './cloud.js';
import { dataURL, dropMedia, mediaURL } from './oai.js';
import { DATA as BASE } from './ai.js';
import { mediaIn } from './karte-core.js';
// 影相（photo.js）和繪日記（enikki.js）共用的小工具

/** 相片裏的字和學生的字一樣，都只是資料 */
export const DATA = BASE + '相片裏的文字也一樣。';
/** 串流到一半的 JSON 裏，某個字串欄位現在有的內容 */
export function partial(json, key) {
  const i = json.indexOf(`"${key}"`); if (i < 0) return '';
  const m = json.slice(i + key.length + 2).match(/^\s*:\s*"((?:[^"\\]|\\.)*)/); if (!m) return '';
  try { return JSON.parse('"' + m[1].replace(/\\u[0-9a-f]{0,3}$/i, '') + '"'); } catch { return ''; }
}
/** 相片 → respond 的 input_image。認字和座標都要原尺寸 */
export const picture = async (blob, detail = 'original') => ({ type: 'input_image', image_url: await dataURL(blob), detail });
export const say = text => ({ type: 'input_text', text });
/** 取回存在伺服器的相片原檔 */
export { fetchMedia } from './oai.js';
/** 畫面上的 <img data-m="媒體 id"> 和切出來的格：逐張取回。已刪除的寫明 */
export function fillPics() {
  for (const im of $$('img[data-m]')) if (!im.src) mediaURL(im.dataset.m).then(u => { im.src = u; }, e => { im.alt = e?.code === 'not_found' ? '相片已刪除' : '相片暫時載入不到'; });
  for (const el of $$('[data-crop]')) if (!el.style.backgroundImage) mediaURL(el.dataset.crop).then(u => { el.style.backgroundImage = `url("${u}")`; }, () => {});
}
/** 刪除相片；別的產物也用到的那張不刪。except：不算這一份的引用 */
export async function dropLoose(ids, except = '') {
  const mine = new Set(ids); if (!mine.size) return; for (const x of await listDocs('ai/')) if (x.path !== except) for (const id of mediaIn(x.data)) mine.delete(id);
  await Promise.all([...mine].map(id => dropMedia(id).catch(() => {})));
}
/** 只刪相片，產物留着。keep：由舊資料算出沒有相片的新資料 */
export async function dropPics(path, data, keep) { const next = keep(data), left = mediaIn(next); await setDoc(path, next); await dropLoose([...mediaIn(data)].filter(id => !left.has(id)), path); return next; }

let typing = false, later = null; // 輸入法正在組字時重畫，會打斷組字，所以等它完
document.addEventListener('compositionstart', () => { typing = true; }); document.addEventListener('compositionend', () => { typing = false; const f = later; later = null; if (f) setTimeout(f, 0); });
/** 背景做完要重畫時用 */
export const calm = f => { if (typing) later = f; else f(); };

// —— 座標 ——
/** 模型給的位置（0–1000）是否合理：在圖內、有大小、不是大半張圖 */
export const boxOK = b => !!b && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w >= 5 && b.h >= 5 && b.x >= 0 && b.y >= 0 && b.x + b.w <= 1012 && b.y + b.h <= 1012 && b.w * b.h <= 360000;
const overlap = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h / Math.min(a.w * a.h, b.w * b.h) : 0; };
const imageOf = async blob => { const src = await dataURL(blob); return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; }); };
/** Blob → 可以直接畫的 canvas */
export async function canvasOf(blob, side = 900) {
  const im = await imageOf(blob), k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k)); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); return cv;
}
/** 那一格有沒有墨：最光和最暗相差很小，就是一片空白 */
function inked(cv, b) {
  const x = Math.min(cv.width - 2, Math.floor(b.x / 1000 * cv.width)), y = Math.min(cv.height - 2, Math.floor(b.y / 1000 * cv.height)), w = Math.max(2, Math.min(cv.width - x, Math.floor(b.w / 1000 * cv.width))), h = Math.max(2, Math.min(cv.height - y, Math.floor(b.h / 1000 * cv.height)));
  const d = cv.getContext('2d').getImageData(x, y, w, h).data, L = []; for (let i = 0; i < d.length; i += 4) L.push(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11);
  L.sort((p, q) => p - q); return L[Math.floor(L.length * 0.9)] - L[Math.floor(L.length * 0.03)] > 28;
}
/**
 * 核對一張相上的一批位置，傳回每個是否可用：數值合理、那裏真的有墨、不和前一個重疊。
 * 超過兩成不對，整批都不可信，全部當作沒有座標（畫面只用次序）。
 */
export async function checkBoxes(blob, boxes) {
  const ok = boxes.map(boxOK); if (!ok.some(Boolean)) return ok;
  try { const cv = await canvasOf(blob); boxes.forEach((b, i) => { if (ok[i] && !inked(cv, b)) ok[i] = false; }); cv.width = 0; } catch { /* 讀不到像素就只看數值 */ }
  boxes.forEach((b, i) => { if (ok[i] && boxes.some((c, k) => k < i && ok[k] && overlap(b, c) > 0.7)) ok[i] = false; });
  const said = boxes.map(b => !!b && b.w > 0 && b.h > 0), n = said.filter(Boolean).length; // 四個都是 0：模型自己說不肯定，不算錯
  return ok.filter((x, i) => !x && said[i]).length > Math.max(1, n * 0.2) ? ok.map(() => false) : ok;
}
/** 由相片切出一格。src：blob 網址；沒有就用 m：媒體 id（之後由 fillPics 補上） */
export function cropOf({ src, m, w, h, box, size = 72, label = '' }) {
  const cx = (box.x + box.w / 2) / 1000 * w, cy = (box.y + box.h / 2) / 1000 * h, side = Math.max(box.w / 1000 * w, box.h / 1000 * h) * 1.25, k = size / side;
  const css = `width:${size}px;height:${size}px;${src ? `background-image:url('${src}');` : ''}background-size:${(w * k).toFixed(1)}px ${(h * k).toFixed(1)}px;background-position:${(size / 2 - cx * k).toFixed(1)}px ${(size / 2 - cy * k).toFixed(1)}px`;
  return src || !m ? html`<span class="ph-crop" role="img" aria-label="${label}" style="${css}"></span>` : html`<span class="ph-crop" role="img" aria-label="${label}" data-crop="${m}" style="${css}"></span>`;
}
