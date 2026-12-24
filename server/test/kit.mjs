import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { start } from '../lib/server.mjs';
import { fileStore, fireStore } from '../lib/store.mjs';
import { fakeDb, fakeFirestore } from './fake-firestore.mjs';
import { createMock } from './mock-openai.mjs';

/** KOKUGO_STORE=firestore：同一批測試改用真的 Firestore SDK 加假伺服器再跑一次 */
export const CLOUD = process.env.KOKUGO_STORE === 'firestore';
export const ORIGIN = 'http://localhost:8124', RP = 'localhost', PW = 'yama-michi wo 27 noboru';
const sha = (x, e) => createHash('sha256').update(x).digest(e), b64 = b => Buffer.from(b).toString('base64url');

// —— 軟體驗證器：自己組 authenticatorData、CBOR 和簽名，才可以逐項弄錯 ——
const head = (major, n) => (n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]));
export function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  const e = v instanceof Map ? [...v] : Object.entries(v); return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
export function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = publicKey.export({ format: 'jwk' }), id = randomBytes(20); let count = 0, handle = '';
  const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
  const client = (type, challenge, o) => Buffer.from(JSON.stringify({ type, challenge, origin: o.origin ?? ORIGIN, crossOrigin: o.crossOrigin ?? false }));
  const data = (o, extra = Buffer.alloc(0)) => { const n = Buffer.alloc(4); n.writeUInt32BE(o.count ?? ++count); return Buffer.concat([sha(o.rp ?? RP), Buffer.from([1 | (o.uv === false ? 0 : 4) | (extra.length ? 0x40 : 0)]), n, extra]); };
  return {
    id: b64(id),
    create(opt, o = {}) {
      handle = opt.user.id; const n = Buffer.alloc(2); n.writeUInt16BE(id.length);
      const auth = data(o, Buffer.concat([Buffer.alloc(16), n, id, cose])), cd = client(o.type ?? 'webauthn.create', o.challenge ?? opt.challenge, o);
      return { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), attestationObject: b64(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]))), transports: ['internal'] } };
    },
    get(opt, o = {}) {
      const auth = data(o), cd = client(o.type ?? 'webauthn.get', o.challenge ?? opt.challenge, o), sig = createSign('SHA256').update(Buffer.concat([auth, sha(cd)])).sign(o.key ?? privateKey);
      return { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), authenticatorData: b64(auth), signature: b64(sig), userHandle: o.handle ?? handle } };
    },
  };
}

/** 起一個後端加假 OpenAI。clock.t 可以撥快；twice 令每個資料庫交易重跑一次 */
export async function boot({ env = {}, mock = {}, twice = true, now, keep, ...deps } = {}) {
  const dir = keep ?? await mkdtemp(join(tmpdir(), 'kokugo-test-')), code = b64(randomBytes(32)), clock = { t: 0 }, logs = [];
  const ai = await createMock(mock), fire = CLOUD ? await fakeFirestore() : null, tick = now ?? (() => Date.now() + clock.t);
  const conf = (c = code, more = {}) => loadConfig({ OPENAI_API_KEY: 'sk-test-SECRETKEY', ANTHROPIC_API_KEY: 'sk-ant-api03-SECRETKEY', SERVER_SECRET: 'test-secret-test-secret-test-secret-0123', ORIGIN, RP_ID: RP, SETUP_HASH: sha(c, 'hex'), SETUP_UNTIL: String(Math.floor(Date.now() / 1000) + 3600), STORE: 'file:' + dir, OPENAI_BASE: ai.url, ANTHROPIC_BASE: ai.url, ...env, ...more });
  let s; const run = async (c, more) => { s = await start({ ...conf(c, more), port: 0 }, { host: '127.0.0.1', now: tick, log: o => logs.push(o), store: fire ? await fireStore('kokugo', await fakeDb(fire.port)) : await fileStore(dir, { twice }), ...deps }); };
  await run();
  const k = {
    ai, dir, code, clock, logs, token: '', key: authenticator(), get url() { return `http://127.0.0.1:${s.port}`; }, get store() { return s.store; }, get server() { return s; },
    /** 原始請求 */
    raw: (path, { method = 'GET', body, headers = {}, token = k.token, origin = ORIGIN, signal } = {}) => fetch(k.url + path, { method, signal, headers: { ...(origin && { Origin: origin }), ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: body === undefined || typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body) }),
    /** 回傳 [狀態碼, JSON] */
    async api(method, path, body, o = {}) { const r = await k.raw(path, { method, body, ...o }); const t = await r.text(); let v; try { v = JSON.parse(t); } catch { v = t; } return [r.status, v]; },
    async setup(a = k.key, { code: c = k.code, password = PW, o = {} } = {}) {
      const [st, opt] = await k.api('POST', '/v1/setup/options', { code: c }, { token: '' }); if (st !== 200) return [st, opt];
      const r = await k.api('POST', '/v1/setup/finish', { code: c, password, credential: a.create(opt, o), device: '測試機' }, { token: '' }); if (r[0] === 200) k.token = r[1].token; return r;
    },
    async login(a = k.key, { password = PW, o = {}, opt } = {}) { opt ??= (await k.api('POST', '/v1/login/options', {}, { token: '' }))[1]; return k.api('POST', '/v1/login/finish', { credential: a.get(opt, o), password, device: 'iPhone' }, { token: '' }); },
    async reauth(a = k.key, { password = PW, o = {}, opt, token } = {}) { opt ??= (await k.api('POST', '/v1/reauth/options', {}, token && { token }))[1]; return k.api('POST', '/v1/reauth/finish', { credential: a.get(opt, o), password }, token && { token }); },
    /** 用另一個設定碼重新啟動，資料保留 */
    async restart(c = code, more) { await s.close(500); await run(c, more); },
    async close() { await s.close(300); await ai.close(); fire?.close(); if (!keep) await rm(dir, { recursive: true, force: true }); },
  };
  return k;
}
export const events = text => text.split('\n\n').filter(b => b.includes('data:')).map(b => JSON.parse(b.split('\n').find(l => l.startsWith('data:')).slice(5)));
export const wait = ms => new Promise(ok => setTimeout(ok, ms));
