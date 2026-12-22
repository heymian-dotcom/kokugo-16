import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Fail, fail } from './errors.mjs';

const zip = promisify(gzip);
const MB = 1024 * 1024;

/** 邊讀邊數，超過就停；慢吞吞不送完的也會中斷 */
export function readBody(req, max, ms = 300000) {
  return new Promise((ok, no) => {
    const len = Number(req.headers['content-length'] || 0); let n = 0, over = len > max, box = [];
    const end = (f, x) => { clearTimeout(t); req.off('data', data).off('end', done).off('close', cut).off('error', cut); f(x); };
    const big = () => end(no, tooLarge(req));
    const data = b => { n += b.length; if (n > max && !over) { over = true; box = []; } if (!over) box.push(b); else if (n > max + 48 * MB) big(); };
    const done = () => (over ? big() : end(ok, Buffer.concat(box, n)));
    const cut = () => end(no, Object.assign(new Error('client gone'), { gone: true }));
    // 太大時先把餘下的收完丟掉（最多十秒）才回覆，否則瀏覽器只會見到「連線中斷」，看不到 413
    const t = setTimeout(() => (over ? big() : end(no, slow(req))), over ? 10000 : ms);
    req.on('data', data).on('end', done).on('close', cut).on('error', cut);
  });
}
// 沒有讀完的連線不可以重用
const tooLarge = req => { req.closeAfter = true; return new Fail('too_large', 'request body is too large'); };
const slow = req => { req.closeAfter = true; return new Fail('bad_request', 'request body timed out'); };

export async function readJson(req, max, ms) {
  const b = await readBody(req, max, ms); if (!b.length) return {};
  let v; try { v = JSON.parse(b.toString('utf8')); } catch { fail('bad_request', 'body is not valid JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('bad_request', 'body must be a JSON object');
  return v;
}

export async function sendJson(req, res, status, value) {
  let b = Buffer.from(JSON.stringify(value));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // 學習記錄可以有幾 MB，壓縮後約剩十分一
  if (b.length > 4096 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { b = await zip(b); res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Origin, Accept-Encoding'); }
  if (req.closeAfter) res.setHeader('Connection', 'close');
  res.writeHead(status, { 'Content-Length': b.length }); res.end(b);
}

/** 以 Google 加在最尾的一項為準；前面的可以由來客偽造。IPv6 以 /64 計，因為一戶通常有整段 */
export function clientIp(req, proxied) {
  const raw = (proxied && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
  const ip = raw.replace(/^::ffff:(?=\d)/, ''); return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

/** 固定時間窗的限流，只在記憶體 */
export function limiter(now) {
  const box = new Map(); let sweepAt = 0;
  return (name, max, ms) => {
    const t = now(); if (t > sweepAt) { for (const [k, v] of box) if (v.end <= t) box.delete(k); sweepAt = t + 60000; }
    let v = box.get(name); if (!v || v.end <= t) box.set(name, v = { n: 0, end: t + ms });
    if (++v.n > max) fail('rate_limited', 'too many requests', { retry: Math.max(1, Math.ceil((v.end - t) / 1000)) });
  };
}

/** 路由表：'GET /v1/media/:id' → 處理函數 */
export function router(table) {
  const list = Object.entries(table).map(([k, h]) => { const [method, path] = k.split(' '); return { method, name: path, parts: path.split('/'), h }; });
  return (method, path) => {
    const at = path.split('/'); let known = false;
    for (const r of list) {
      if (r.parts.length !== at.length || !r.parts.every((p, i) => p.startsWith(':') || p === at[i])) continue;
      known = true; if (r.method !== method) continue;
      const params = {}; r.parts.forEach((p, i) => { if (p.startsWith(':')) { try { params[p.slice(1)] = decodeURIComponent(at[i]); } catch { fail('bad_request', 'malformed path'); } } });
      return { ...r, params };
    }
    return { name: known ? path.replace(/[^/]{17,}/g, ':x').slice(0, 60) : '(unknown)', h: null, known };
  };
}
