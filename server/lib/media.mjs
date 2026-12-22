import { mkdir, readFile, rm, stat, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { fail } from './errors.mjs';
import { sha, token } from './util.mjs';

export const MEDIA_ID = /^[a-f0-9]{40}$/;
/** 以內容做名：同樣的內容只存一份，網址的內容永遠不變，所以瀏覽器可以一直快取 */
export const mediaId = bytes => sha(bytes).slice(0, 40);

/** 看檔頭認類型，不相信客戶端說的 Content-Type */
export function sniff(b) {
  const at = (i, s) => b.length >= i + s.length && b.toString('latin1', i, i + s.length) === s;
  if (b.length < 12) return '';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (at(0, 'RIFF')) return at(8, 'WEBP') ? 'image/webp' : at(8, 'WAVE') ? 'audio/wav' : '';
  if (at(4, 'ftyp')) return /^(avif|avis|heic|heix|hevc|mif1|msf1)$/.test(b.toString('latin1', 8, 12)) ? '' : 'audio/mp4';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(0, 'fLaC')) return 'audio/flac';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'audio/mpeg'; // layer 位元為零的是 AAC，上游不收
  return '';
}
const KINDS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mpeg': 'mp3' };

/** 本機測試：放在磁碟 */
export function diskMedia(dir) {
  const at = join(dir, 'media'), path = (id, ext) => join(at, id + '.' + ext);
  const find = async id => { for (const [type, ext] of Object.entries(KINDS)) if (await stat(path(id, ext)).catch(() => null)) return { type, file: path(id, ext) }; return null; };
  return {
    async put(bytes, type) { const id = mediaId(bytes), to = path(id, KINDS[type]), tmp = to + '.' + token(4); await mkdir(at, { recursive: true }); await writeFile(tmp, bytes, { mode: 0o600 }); await rename(tmp, to); return id; },
    async get(id) { const f = await find(id); return f && { type: f.type, bytes: await readFile(f.file) }; },
    has: async id => !!(await find(id)),
    async del(id) { const f = await find(id); if (f) await rm(f.file, { force: true }); return !!f; },
  };
}

/** 正式環境：Cloud Storage 的 REST 接口，憑證由執行環境的 metadata 伺服器提供 */
export function cloudMedia(bucket, { api = 'https://storage.googleapis.com', meta = 'http://metadata.google.internal', now = Date.now } = {}) {
  let tok = '', until = 0, asking = null;
  const ask = async () => {
    const r = await fetch(`${meta}/computeMetadata/v1/instance/service-accounts/default/token`, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('no service account token'); const v = await r.json(); tok = v.access_token; until = now() + (v.expires_in - 120) * 1000;
  };
  const bearer = async () => { if (now() >= until) await (asking ??= ask().finally(() => { asking = null; })); return tok; };
  const name = id => encodeURIComponent('m/' + id);
  async function call(path, opt = {}) {
    for (let i = 0; ; i++) {
      let r; try { r = await fetch(api + path, { ...opt, headers: { ...opt.headers, Authorization: `Bearer ${await bearer()}` }, signal: AbortSignal.timeout(60000) }); }
      catch (e) { if (i >= 2) throw new Error(`storage ${opt.method ?? 'GET'} failed: ${e.name}`); }
      if (r && r.status < 500 && r.status !== 429 && r.status !== 401) return r;
      if (r) { await r.body?.cancel(); if (r.status === 401) until = 0; if (i >= 2) throw new Error(`storage ${opt.method ?? 'GET'} ${r.status}`); }
      await new Promise(ok => setTimeout(ok, 200 * 3 ** i));
    }
  }
  const good = (r, what) => { if (!r.ok) throw new Error(`storage ${what} ${r.status}`); return r; };
  const b = encodeURIComponent(bucket);
  return {
    async put(bytes, type) { const id = mediaId(bytes); await good(await call(`/upload/storage/v1/b/${b}/o?uploadType=media&name=${name(id)}`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes }), 'write').body?.cancel(); return id; },
    async get(id) { const r = await call(`/storage/v1/b/${b}/o/${name(id)}?alt=media`); if (r.status === 404) { await r.body?.cancel(); return null; } good(r, 'read'); return { type: KINDS[r.headers.get('content-type')] ? r.headers.get('content-type') : 'application/octet-stream', bytes: Buffer.from(await r.arrayBuffer()) }; },
    async has(id) { const r = await call(`/storage/v1/b/${b}/o/${name(id)}?fields=name`); await r.body?.cancel(); if (r.status === 404) return false; good(r, 'lookup'); return true; },
    async del(id) { const r = await call(`/storage/v1/b/${b}/o/${name(id)}`, { method: 'DELETE' }); await r.body?.cancel(); if (r.status === 404) return false; good(r, 'delete'); return true; },
  };
}
export const openMedia = cfg => (cfg.dir ? diskMedia(cfg.dir) : cfg.bucket ? cloudMedia(cfg.bucket) : null);

export function mediaRoutes(media) {
  const id = c => (MEDIA_ID.test(c.params.id) ? c.params.id : fail('bad_request', 'malformed media id'));
  const need = () => media ?? fail('not_found', 'media storage is not configured');
  return {
    async get(c) {
      const m = await need().get(id(c)); if (!m) fail('not_found', 'no such media');
      // 瀏覽器留一年，但只給同一個登入用：登出之後，別人不可以由快取取回相片
      // 相片（手寫作文、書頁）完全不留在瀏覽器的磁碟；聲音照舊快取，重聽才快
      c.res.setHeader('Cache-Control', m.type.startsWith('image/') ? 'private, no-store' : 'private, max-age=31536000, immutable'); c.res.setHeader('Vary', 'Origin, Authorization');
      c.res.writeHead(200, { 'Content-Type': m.type, 'Content-Length': m.bytes.length }); c.res.end(m.bytes);
    },
    async put(c) {
      need(); const claim = (c.req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(jpeg|png|webp)$/.test(claim)) fail('bad_request', 'only jpeg, png and webp images are accepted');
      const b = await c.raw(12 * 1024 * 1024), type = sniff(b);
      if (type !== claim) fail('bad_request', 'the file does not match its content type');
      return { id: await media.put(b, type) };
    },
    async del(c) { if (!await need().del(id(c))) fail('not_found', 'no such media'); return { ok: true }; },
  };
}
