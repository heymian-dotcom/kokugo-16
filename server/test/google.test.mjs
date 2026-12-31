import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, beforeEach, describe, test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import { authenticator, boot } from './kit.mjs';
import { createGoogleMock, googleEnv, OWNER, PROJECT } from './mock-google.mjs';

const MIN = 60000, DAY = 86400000, code = r => r[1]?.error?.code;
let k, g; const now = () => Date.now() + (k?.clock.t ?? 0);
const open = async o => { if (k) await k.close(); if (g) await g.close(); k = null; g = await createGoogleMock({ now }); k = await boot({ env: googleEnv(g.url), ...o }); };
const enter = (token, o) => k.api('POST', '/v1/google/login', { token, device: 'iPhone' }, { token: '', ...o }), confirm = (token, o) => k.api('POST', '/v1/google/reauth', { token }, o);
const login = async () => { const r = await enter(g.sign()); assert.equal(r[0], 200, JSON.stringify(r)); k.token = r[1].token; return r; };
after(async () => { await k?.close(); await g?.close(); });

describe('Google 登入', () => {
  beforeEach(() => open());
  test('第一次登入就可以用，不需要設定碼、passkey 和密碼', async () => {
    const [, s] = await k.api('GET', '/v1/status', undefined, { token: '' }); assert.deepEqual([s.ready, s.passkey, s.google.projectId, s.google.authDomain], [true, false, PROJECT, PROJECT + '.firebaseapp.com']); assert.ok(!JSON.stringify(s).includes(OWNER), '公開的狀態不可以有電郵');
    await login(); const [st, me] = await k.api('GET', '/v1/me'); assert.equal(st, 200); assert.equal(me.google, OWNER); assert.deepEqual(me.passkeys, []); assert.equal(me.sessions[0].device, 'iPhone'); assert.equal(me.events[0].kind, 'google_login');
    assert.equal((await k.api('POST', '/v1/data', { ops: [{ op: 'set', path: 'prefs', data: { a: 1 } }] }))[0], 200);
    assert.equal(code(await k.api('POST', '/v1/setup/options', { code: k.code })), 'setup_closed', '有 Google 登入，設定碼就不再有效');
    assert.equal(code(await k.api('POST', '/v1/login/finish', { credential: { id: 'x' }, password: 'y' }, { token: '' })), 'bad_login');
  });
  test('只准擁有者的 Google 帳戶', async () => {
    for (const o of [{ email: 'other@example.com' }, { email_verified: false }, { email_verified: 'true' }, { email: undefined }, { firebase: { sign_in_provider: 'password' } }, { firebase: { sign_in_provider: 'custom' } }, { firebase: undefined }]) assert.equal(code(await enter(g.sign(o))), 'not_owner', JSON.stringify(o));
    assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); assert.equal((await enter(g.sign({ email: 'Owner@Example.com' })))[0], 200, '大小寫不影響');
  });
  test('假的、過期的、發給別人的憑證一律不收', async () => {
    const t = Math.floor(Date.now() / 1000), other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, good = g.sign(), [h, , s] = good.split('.'), forged = Buffer.from(JSON.stringify({ email: OWNER })).toString('base64url');
    for (const o of [{ aud: 'someone-else' }, { iss: 'https://securetoken.google.com/someone-else' }, { iss: 'https://accounts.google.com' }, { sub: '' }, { sub: 5 }, { sub: 'x'.repeat(129) }, { exp: t - 1 }, { exp: undefined }, { iat: t + 600 }, { iat: undefined }, { auth_time: t - 300 }, { auth_time: t + 600 }, { auth_time: undefined }]) assert.equal(code(await enter(g.sign(o))), 'bad_login', JSON.stringify(o));
    for (const [name, x] of [['別人的簽名', g.sign({}, { key: other })], ['alg none', g.sign({}, { head: { alg: 'none' } })], ['HS256', g.sign({}, { head: { alg: 'HS256' } })], ['沒有 kid', g.sign({}, { head: { kid: undefined } })], ['換了內容', `${h}.${forged}.${s}`], ['沒有簽名', good.replace(/[^.]+$/, '')], ['空', ''], ['數字', 5], ['太長', 'a.b.' + 'c'.repeat(6000)], ['沒有', undefined]]) assert.equal(code(await enter(x)), 'bad_login', name);
    assert.equal(code(await enter(good, { origin: 'https://evil.example' })), 'forbidden'); assert.equal((await enter(good))[0], 200, '試過這麼多次，真的仍然可以登入');
  });
  test('同一張憑證只可以用一次，同時送來也一樣', async () => {
    const t = g.sign(), all = await Promise.all(Array.from({ length: 5 }, () => enter(t))); assert.equal(all.filter(r => r[0] === 200).length, 1); assert.equal(all.filter(r => code(r) === 'bad_login').length, 4);
    k.token = all.find(r => r[0] === 200)[1].token; assert.equal(code(await confirm(t)), 'bad_login', '登入用過的不可以再用來確認身分');
    for (const m of [1, 3, 5, 7]) { k.clock.t = m * MIN; assert.equal(code(await enter(t)), 'bad_login', m + ' 分鐘後'); }
  });
  test('改 base64 的寫法不可以繞過「只用一次」', async () => {
    const t = g.sign(); assert.equal((await enter(t))[0], 200); const [a, b, c] = t.split('.'), alt = c.slice(0, -1) + String.fromCharCode(c.charCodeAt(c.length - 1) + 1); assert.equal(code(await enter(`${a}.${b}.${alt}`)), 'bad_login');
  });
  test('重要操作要剛剛再確認過', async () => {
    await login(); assert.equal(code(await k.api('POST', '/v1/logout', { all: true })), 'reauth_required'); assert.equal(code(await k.api('PUT', '/v1/limit', { usd: 900 })), 'reauth_required');
    assert.equal(code(await confirm(g.sign({ email: 'other@example.com' }))), 'not_owner'); assert.equal(code(await confirm(g.sign(), { token: '' })), 'login_required'); assert.equal((await confirm(g.sign()))[0], 200); assert.equal((await k.api('PUT', '/v1/limit', { usd: 900 }))[0], 200);
    k.clock.t = 6 * MIN; assert.equal(code(await k.api('POST', '/v1/logout', { all: true })), 'reauth_required'); await confirm(g.sign()); assert.equal((await k.api('POST', '/v1/logout', { all: true }))[0], 200); assert.equal(code(await k.api('GET', '/v1/me')), 'login_required');
  });
  test('登入期限和以前一樣：14 日沒有用，或者滿 60 日', async () => { await login(); k.clock.t = 13 * DAY; assert.equal((await k.api('GET', '/v1/me'))[0], 200); k.clock.t = 28 * DAY; assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); });
  test('換了擁有者的帳戶，或者關掉 Google 登入，舊登入即時失效', async () => {
    await login(); await k.restart(undefined, { ...googleEnv(g.url), OWNER_EMAIL: 'new@example.com' }); assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); assert.equal(code(await enter(g.sign())), 'not_owner'); assert.equal((await enter(g.sign({ email: 'new@example.com' })))[0], 200);
    await k.restart(undefined, googleEnv(g.url)); assert.equal((await k.api('GET', '/v1/me'))[0], 200, '換回來，未過期的登入仍然有效');
    await k.restart(undefined, { OWNER_EMAIL: '', FIREBASE_PROJECT: '', FIREBASE_KEY: '', FIREBASE_DOMAIN: '' }); assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); assert.equal(code(await enter(g.sign())), 'not_found');
  });
  test('Google 換金鑰會跟着換；連不上時說明原因；亂造的 kid 不會叫後端不停往外連', async () => {
    await login(); assert.equal(g.hits, 1); g.rotate(); assert.equal(code(await enter(g.sign())), 'bad_login', '一分鐘內不重取'); k.clock.t = 2 * MIN; assert.equal((await enter(g.sign()))[0], 200); assert.equal(g.hits, 2);
    for (let i = 0; i < 10; i++) await enter(g.sign({}, { head: { kid: 'x' + i } })); assert.equal(g.hits, 2);
    g.down = true; k.clock.t = 30 * MIN; assert.equal((await enter(g.sign()))[0], 200, '手上的金鑰未過期，仍然用得'); k.clock.t = 3 * 60 * MIN; const r = await k.raw('/v1/google/login', { method: 'POST', body: { token: g.sign() }, token: '' }); assert.equal(r.status, 503); assert.equal((await r.json()).error.code, 'google_down');
  });
  test('日誌沒有電郵和憑證', async () => { const t = g.sign(); await enter(t); await enter(g.sign({ email: 'other@example.com' })); const s = JSON.stringify(k.logs); assert.ok(!s.includes('@example.com') && !s.includes(t.slice(-40))); });
});

describe('由 passkey 轉到 Google', () => {
  beforeEach(() => open({ env: {} }));
  const swap = () => k.restart(undefined, googleEnv(g.url));
  test('舊登入、舊 passkey 和學習記錄全部仍在', async () => {
    await k.setup(); const old = k.token; await k.api('POST', '/v1/data', { ops: [{ op: 'set', path: 'prefs', data: { a: 7 } }] }); await swap();
    assert.equal((await k.api('GET', '/v1/me'))[0], 200); await login(); assert.equal((await k.api('GET', '/v1/data'))[1].docs.prefs.data.a, 7); assert.equal((await k.api('GET', '/v1/me', undefined, { token: old }))[0], 200); assert.equal((await k.login())[0], 200, 'passkey 仍可以作後備');
    const [, s] = await k.api('GET', '/v1/status'); assert.equal(s.passkey, true);
  });
  test('可以刪走最後一個 passkey，密碼一併移除，之後只有 Google', async () => {
    await k.setup(); await swap(); await login(); assert.equal(code(await k.api('DELETE', '/v1/passkeys/' + k.key.id)), 'reauth_required'); await confirm(g.sign()); assert.equal((await k.api('DELETE', '/v1/passkeys/' + k.key.id))[0], 200);
    assert.equal((await k.store.get('auth/state')).pw, null); assert.equal((await k.api('GET', '/v1/status'))[1].passkey, false); assert.equal(code(await k.login()), 'bad_login'); assert.equal(code(await k.api('POST', '/v1/passkeys/options', {})), 'conflict'); assert.equal(code(await k.api('POST', '/v1/password', { password: 'yama-michi wo 28 noboru' })), 'conflict');
    assert.equal(code(await k.setup(authenticator())), 'setup_closed'); assert.equal((await k.api('GET', '/v1/me'))[0], 200);
  });
});

test('設定不齊全就不啟動，也不准換走 Google 的公開金鑰網址', () => {
  const base = { STORE: 'firestore', SERVER_SECRET: 'x'.repeat(40), ORIGIN: 'https://a.example', RP_ID: 'a.example' }, { GOOGLE_CERTS, ...g4 } = googleEnv('http://127.0.0.1:1'); assert.equal(loadConfig(base).google, null); assert.equal(loadConfig({ ...base, ...g4 }).google.email, OWNER);
  for (const x of Object.keys(g4)) assert.throws(() => loadConfig({ ...base, ...g4, [x]: '' }), x); assert.throws(() => loadConfig({ ...base, ...g4, GOOGLE_CERTS })); assert.throws(() => loadConfig({ ...base, ...g4, FIREBASE_DOMAIN: 'evil.example' }));
});
