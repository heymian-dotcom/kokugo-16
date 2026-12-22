import { html } from './dom.js';
// 黑板：課堂板書，直排，由右至左
export const board = b => html`<div class="ban" role="figure" aria-label="板書"><div lang="ja"><h4>${b.title}</h4>${b.cols.map(c => html`<section><h5>${c.h}</h5><ul>${c.items.map(i => html`<li>${i}</li>`)}</ul></section>`)}<div class="sum"><b>まとめ</b>　${b.sum}</div></div></div>`;
const KAN = '〇一二三四五六七八九';
export const kansuji = n => n < 11 ? n === 10 ? '十' : KAN[n] : n < 20 ? '十' + KAN[n - 10] : n < 100 ? KAN[Math.floor(n / 10)] + '十' + (n % 10 ? KAN[n % 10] : '') : [...String(n)].map(c => KAN[+c]).join('');
export const jaDate = (d = new Date()) => `${kansuji(d.getMonth() + 1)}月${kansuji(d.getDate())}日　${'日月火水木金土'[d.getDay()]}曜日`;
/** はなまる：滿分時老師畫的花 */
export const hanamaru = html`<svg class="hana" viewBox="0 0 120 120" aria-label="はなまる" fill="none" stroke="var(--red)" stroke-width="4" stroke-linecap="round"><path d="M60 62c-5-6 5-13 11-6 8 9-5 22-17 16-15-8-8-32 12-31 21 1 26 27 11 38-19 14-46 1-45-23 1-22 24-34 43-27"/><path d="M75 29c4-14 22-12 21 1 12-3 18 13 7 20 11 5 7 21-5 21 6 12-7 22-17 14-1 14-18 16-22 4-8 11-24 4-21-9-13 4-22-10-13-19-12-5-9-21 4-22-5-13 9-22 19-14 2-13 20-14 23-1"/></svg>`;
export const seigen = s => s >= 100 ? 'たいへんよくできました' : s >= 80 ? 'よくできました' : s >= 60 ? 'もうすこし' : 'もういちど';
