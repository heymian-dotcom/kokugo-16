import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.gz': 'application/gzip',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

const TOP_FILES = new Set(['index.html', 'signin.html', 'guide.html', 'manifest.webmanifest', 'NOTICE.md']);
const DIRS = ['css/', 'data/', 'dict/', 'img/', 'js/', 'licenses/'];
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.md']);
const NO_CACHE = new Set(['.html', '.webmanifest']);

/** 靜態網頁伺服器（只開放白名單內的公開前端檔案，絕不暴露 server/ 原始碼或隱藏檔） */
export function createStatic(webDir, version) {
  const root = resolve(webDir);

  function endText(res, status, text) {
    const body = Buffer.from(text);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(status, { 'Content-Length': body.length });
    res.end(body);
  }

  return async function serve(req, res, pathname) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');

    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { endText(res, 400, 'bad request'); return '(static-bad)'; }

    if (decoded === '/kokugo-16' || decoded === '/kokugo-16/') {
      res.setHeader('Cache-Control', 'no-cache');
      res.writeHead(301, { Location: '/' });
      res.end();
      return '/kokugo-16';
    }

    // 供前端 updates.js 檢查「後端目標版本」使用，只回傳版號，不洩漏相依套件或伺服器檔案
    if (decoded === '/server/package.json') {
      const body = Buffer.from(JSON.stringify({ version }));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.writeHead(200, { 'Content-Length': body.length });
      if (req.method === 'HEAD') res.end(); else res.end(body);
      return '/server/package.json';
    }

    if (decoded.includes('\0') || decoded.includes('\\')) { endText(res, 404, 'not found'); return '(static-404)'; }
    const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    if (!rel || rel.split('/').some(seg => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
      endText(res, 404, 'not found');
      return '(static-404)';
    }
    if (!TOP_FILES.has(rel) && !DIRS.some(d => rel.startsWith(d))) {
      endText(res, 404, 'not found');
      return '(static-404)';
    }

    const file = resolve(root, rel);
    if (!file.startsWith(root + sep)) { endText(res, 404, 'not found'); return '(static-404)'; }

    let info;
    try { info = await stat(file); } catch { endText(res, 404, 'not found'); return '(static-404)'; }
    if (!info.isFile()) { endText(res, 404, 'not found'); return '(static-404)'; }

    const ext = extname(file).toLowerCase();
    const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', info.mtime.toUTCString());
    res.setHeader('Cache-Control', NO_CACHE.has(ext) ? 'no-cache' : 'public, max-age=3600');
    // HTML 已有各自的 <meta http-equiv="Content-Security-Policy">；HTTP 標頭只補上 meta 做不到的 frame-ancestors
    if (ext === '.html') res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");

    const inm = String(req.headers['if-none-match'] || '').trim();
    if (inm && inm.split(',').some(t => t.trim().replace(/^W\//, '') === etag)) {
      res.writeHead(304);
      res.end();
      return '/' + rel;
    }

    const gzipOk = COMPRESSIBLE.has(ext) && info.size > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gzipOk) {
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Encoding', 'gzip');
      res.writeHead(200);
      if (req.method === 'HEAD') { res.end(); return '/' + rel; }
      try { await pipeline(createReadStream(file), createGzip(), res); } catch { if (!res.destroyed) res.destroy(); }
      return '/' + rel;
    }

    res.setHeader('Content-Length', info.size);
    res.writeHead(200);
    if (req.method === 'HEAD') { res.end(); return '/' + rel; }
    try { await pipeline(createReadStream(file), res); } catch { if (!res.destroyed) res.destroy(); }
    return '/' + rel;
  };
}
