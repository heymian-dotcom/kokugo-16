import { createPublicKey, verify } from 'node:crypto';
import { Fail, fail } from './errors.mjs';
import { isObj } from './util.mjs';

const MIN = 60000, SKEW = MIN, RECENT = 4 * MIN; // 只收剛剛才在 Google 登入過的；加上時鐘誤差仍在五分鐘內，和「已用」的保留時間一致
const json = s => { try { const v = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); return isObj(v) ? v : null; } catch { return null; } };

/**
 * 核對 Firebase Authentication 發出的 ID token，條件和 firebase-admin 的 verifyIdToken 一樣，另外只准 Google 登入、只准擁有者的電郵。
 * 先看內容再驗簽名：不是發給這個專案的，連公開金鑰都不用去取。
 */
export function createGoogle({ cfg, now }) {
  const g = cfg.google; let keys = null, until = 0, tried = -Infinity, job = null;
  async function load() {
    tried = now();
    const r = await fetch(cfg.certs, { signal: AbortSignal.timeout(10000), redirect: 'error' }); if (!r.ok) throw new Error('certs');
    const v = await r.json(), m = new Map(); for (const k of v.keys) if (k.kty === 'RSA' && typeof k.kid === 'string') m.set(k.kid, createPublicKey({ key: k, format: 'jwk' }));
    const maxAge = Number(/(?:^|,\s*)max-age=(\d+)/i.exec(r.headers.get('cache-control') ?? '')?.[1]) || 0, age = Math.max(0, Number(r.headers.get('age')) || 0);
    if (!m.size) throw new Error('certs'); keys = m; until = now() + Math.max(5 * MIN, Math.min(24 * 60 * MIN, 1000 * Math.max(0, maxAge - age)));
  }
  /** Google 會輪換金鑰。過期就重取；見到不認得的 kid 也重取，但一分鐘最多一次，亂造的憑證就不能叫後端不停往外連 */
  async function key(kid) {
    if (!keys || now() > until || (!keys.has(kid) && now() - tried > MIN)) { job ??= load().finally(() => { job = null; }); try { await job; } catch { if (!keys || now() > until) throw new Fail('google_down', 'could not reach Google to check this login', { retry: 10 }); } }
    return keys.get(kid);
  }
  return async token => {
    const no = () => fail('bad_login', 'login failed'), part = typeof token === 'string' && token.length < 5000 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token.split('.') : no();
    const head = json(part[0]), c = json(part[1]), sec = Math.floor(now() / 1000), skew = SKEW / 1000;
    if (!head || head.alg !== 'RS256' || typeof head.kid !== 'string' || !c) no();
    if (c.aud !== g.project || c.iss !== 'https://securetoken.google.com/' + g.project || typeof c.sub !== 'string' || !c.sub || c.sub.length > 128) no();
    if (!Number.isFinite(c.exp) || !Number.isFinite(c.iat) || !Number.isFinite(c.auth_time)) no();
    if (!(c.exp > sec) || !(c.iat <= sec + skew) || !(c.auth_time <= sec + skew) || !(c.auth_time > sec - RECENT / 1000)) no();
    const k = await key(head.kid); if (!k || !verify('RSA-SHA256', Buffer.from(part[0] + '.' + part[1]), k, Buffer.from(part[2], 'base64url'))) no();
    // 用電郵加密碼註冊的人可以填任何電郵，所以一定要是 Google 登入，而且電郵已由 Google 核實
    if (c.firebase?.sign_in_provider !== 'google.com' || c.email_verified !== true || typeof c.email !== 'string' || c.email.trim().toLowerCase() !== g.email) fail('not_owner', 'this Google account is not the owner');
    return part[0] + '.' + part[1]; // 簽名以外的部分，用來記為「已用」
  };
}
