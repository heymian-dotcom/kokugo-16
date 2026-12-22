// 小工具：自動轉義的模板、日期、隨機
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(s);
const val = v => v == null || v === false || v === true ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v);
/** html`…${x}…`：插進來的值一律轉義，除非它本身就是 html`` 的結果 */
export const html = (st, ...v) => new Raw(st.reduce((a, s, i) => a + s + (i < v.length ? typeof v[i] === 'boolean' && s.endsWith('="') ? v[i] : val(v[i]) : ''), '')); // 屬性值裏的真假要寫成 true／false
export const put = (el, h) => { if (el) el.innerHTML = String(h); return el; };

// 一天從凌晨 4 點算起，熬夜學習仍算前一天
export const DAY = 86400000;
const shift = t => new Date(t - 4 * 3600000);
const pad = n => String(n).padStart(2, '0');
export const dayOf = (t = Date.now()) => { const d = shift(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayStart = (t = Date.now()) => { const d = shift(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 4).getTime(); };
/** 從今天起第 n 天的開始時刻（夏令時也對） */
export const plusDays = (n, t = Date.now()) => { const d = shift(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 4).getTime(); };
export const dayDiff = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY);

export function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
/** 以字符串為種子的穩定亂序 */
export const seeded = (arr, seed, key = x => x) => arr.map(x => [hash(seed + key(x)), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
export const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

let toastEl;
export const hideToast = () => { if (toastEl) toastEl.hidden = true; };
export function toast(msg, act) {
  const t = toastEl ||= $('#toast'), d = $('dialog[open]');
  (d || document.body).append(t); // 彈層打開時要放進彈層裏，否則會被蓋住點不到
  put(t, html`<span>${msg}</span>${act ? html`<button data-act="${act.act}" data-arg="${act.arg ?? ''}">${act.label}</button>` : ''}`);
  t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, act ? 6000 : 2600);
}
export const ago = t => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? '剛剛' : m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.round(m / 60)} 小時前` : m < 43200 ? `${Math.round(m / 1440)} 天前` : new Date(t).toLocaleDateString('zh-HK');
};
export const span = d => d < 1 ? '今天' : d < 31 ? `${d} 天` : d < 365 ? `${(d / 30.4).toFixed(d < 91 ? 1 : 0).replace(/\.0$/, '')} 個月` : `${(d / 365).toFixed(1).replace(/\.0$/, '')} 年`;

/** 念給讀屏軟件聽的提示 */
export const announce = t => { const e = $('#live'); if (e) { e.textContent = ''; setTimeout(() => { e.textContent = t; }, 60); } };
/** 毫秒 → 分:秒 */
export const mmss = ms => { const n = Math.floor(Math.abs(ms) / 1000); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
export const day = t => { const d = new Date(t); return `${d.getMonth() + 1}月${d.getDate()}日`; };
