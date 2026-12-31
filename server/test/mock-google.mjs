import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export const OWNER = 'owner@example.com', PROJECT = 'demo-kokugo';
/** 後端要的環境變數 */
export const googleEnv = url => ({ OWNER_EMAIL: OWNER, FIREBASE_PROJECT: PROJECT, FIREBASE_KEY: 'fake-firebase-web-key-000000000000', FIREBASE_DOMAIN: PROJECT + '.firebaseapp.com', GOOGLE_CERTS: url + '/certs' });
const b64 = x => Buffer.from(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).toString('base64url');

/** 假的 Google：派公開金鑰，也會簽 Firebase ID token。/sign 給瀏覽器測試用（後端在另一個程序） */
export async function createGoogleMock({ port = 0, now = Date.now } = {}) {
  let kid = 'k1', pair = generateKeyPairSync('rsa', { modulusLength: 2048 }), down = false, hits = 0;
  const sign = (over = {}, { head = {}, key = pair.privateKey } = {}) => {
    const t = Math.floor(now() / 1000), body = { iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, auth_time: t, user_id: 'u1', sub: 'u1', iat: t, exp: t + 3600, jti: randomBytes(6).toString('hex'), email: OWNER, email_verified: true, firebase: { identities: { 'google.com': ['1'], email: [OWNER] }, sign_in_provider: 'google.com' }, ...over };
    const text = b64({ alg: 'RS256', kid, typ: 'JWT', ...head }) + '.' + b64(body); return text + '.' + createSign('RSA-SHA256').update(text).sign(key).toString('base64url');
  };
  const srv = createServer(async (req, res) => {
    if (req.url === '/certs') { hits++; if (down) { res.writeHead(500); return res.end(); } res.setHeader('Cache-Control', 'public, max-age=3600'); return res.end(JSON.stringify({ keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] })); }
    if (req.url === '/sign') { let s = ''; for await (const b of req) s += b; return res.end(sign(JSON.parse(s || '{}'))); }
    res.writeHead(404); res.end();
  });
  await new Promise(ok => srv.listen(port, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${srv.address().port}`, sign, get hits() { return hits; }, set down(v) { down = v; }, rotate() { kid = 'k' + randomBytes(3).toString('hex'); pair = generateKeyPairSync('rsa', { modulusLength: 2048 }); }, close: () => new Promise(ok => { srv.close(ok); srv.closeAllConnections(); }) };
}
