import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const sha = (x, enc = 'hex') => createHash('sha256').update(x).digest(enc);
export const hmac = (key, x) => createHmac('sha256', key).update(x).digest();
export const token = (n = 32) => randomBytes(n).toString('base64url');
/** 長度不同時 timingSafeEqual 會丟錯，先各自雜湊就不會洩漏長度 */
export const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
export const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
/** 使用者自訂的名稱（裝置、passkey）：去掉控制字元和換行，限長度 */
export const label = (x, max = 60, or = '') => (typeof x === 'string' ? [...x.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, max).join('') : '') || or;
export const sleep = (ms, signal) => new Promise(ok => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
/** 同時最多 n 件，其餘排隊 */
export function gate(n) {
  let busy = 0; const wait = [];
  return async f => {
    if (busy >= n) await new Promise(ok => wait.push(ok)); else busy++;
    try { return await f(); } finally { const next = wait.shift(); if (next) next(); else busy--; }
  };
}
const TOKYO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** 東京日期 YYYY-MM-DD；前七個字就是月份 */
export const day = ms => TOKYO.format(new Date(ms));
