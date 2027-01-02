import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { weakPassword } from '../lib/auth.mjs';
import { authenticator, boot, CLOUD, ORIGIN, PW } from './kit.mjs';

const MIN = 60000, DAY = 86400000, code = r => r[1]?.error?.code;
let k; const fresh = async o => { if (k) await k.close(); k = await boot(o); };
after(() => k?.close());

describe('首次設定', () => {
  beforeEach(() => fresh());
  test('成功之後可以登入，狀態變成 ready', async () => {
    assert.deepEqual((await k.api('GET', '/v1/status'))[1].ready, false);
    const [st, v] = await k.setup(); assert.equal(st, 200); assert.match(v.token, /^[\w-]{43}$/);
    assert.equal((await k.api('GET', '/v1/status'))[1].ready, true);
    const [s2, me] = await k.api('GET', '/v1/me'); assert.equal(s2, 200); assert.equal(me.passkeys.length, 1); assert.equal(me.passkeys[0].name, '測試機'); assert.equal(me.sessions[0].current, true); assert.equal(me.events[0].kind, 'setup'); assert.equal(me.media, true); assert.equal(me.usage.cap, 200);
  });
  test('options 要求可找回的憑證、使用者驗證，不要證明書', async () => {
    const [, o] = await k.api('POST', '/v1/setup/options', { code: k.code }); assert.equal(o.authenticatorSelection.residentKey, 'required'); assert.equal(o.authenticatorSelection.userVerification, 'required'); assert.equal(o.attestation, 'none'); assert.equal(o.rp.id, 'localhost');
  });
  test('設定碼錯、過期、已用過，或者沒有發過', async () => {
    assert.equal(code(await k.api('POST', '/v1/setup/options', { code: 'x'.repeat(43) })), 'setup_closed'); assert.equal(code(await k.api('POST', '/v1/setup/options', {})), 'setup_closed'); assert.equal(code(await k.api('POST', '/v1/setup/options', { code: 5 })), 'setup_closed');
    k.clock.t = 61 * MIN; assert.equal(code(await k.api('POST', '/v1/setup/options', { code: k.code })), 'setup_closed'); k.clock.t = 0;
    assert.equal((await k.setup())[0], 200);
    assert.equal(code(await k.setup(authenticator())), 'setup_closed', '有了擁有者，同一個碼不可再用');
    await k.restart('y'.repeat(43), { SETUP_HASH: '' }); assert.equal(code(await k.api('POST', '/v1/setup/options', { code: k.code })), 'setup_closed');
  });
  test('取得 options 之後才過期或被用掉，finish 也不接受', async () => {
    const [, opt] = await k.api('POST', '/v1/setup/options', { code: k.code }), a = authenticator(); await k.setup();
    assert.equal(code(await k.api('POST', '/v1/setup/finish', { code: k.code, password: PW, credential: a.create(opt) })), 'setup_closed'); assert.equal((await k.api('GET', '/v1/me'))[1].passkeys.length, 1);
  });
  test('五個同時設定，只有一個成功', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, async () => { const a = authenticator(), [, opt] = await k.api('POST', '/v1/setup/options', { code: k.code }); return [a, await k.api('POST', '/v1/setup/finish', { code: k.code, password: PW, credential: a.create(opt) })]; }));
    const won = all.filter(([, r]) => r[0] === 200); assert.equal(won.length, 1); assert.ok(all.filter(([, r]) => code(r) === 'setup_closed').length === 4);
    const [, me] = await k.api('GET', '/v1/me', undefined, { token: won[0][1][1].token }); assert.deepEqual(me.passkeys.map(p => p.id), [won[0][0].id]);
  });
  test('passkey 有任何一項不對都不接受，設定碼仍然可用', async () => {
    for (const o of [{ origin: 'https://evil.example' }, { rp: 'evil.example' }, { uv: false }, { type: 'webauthn.get' }, { crossOrigin: true }, { challenge: Buffer.alloc(71).toString('base64url') }]) assert.equal(code(await k.setup(authenticator(), { o })), 'bad_request', JSON.stringify(o));
    const [, login] = await k.api('POST', '/v1/login/options', {}); assert.equal(code(await k.setup(authenticator(), { o: { challenge: login.challenge } })), 'bad_request', '別的用途的 challenge');
    assert.equal((await k.setup())[0], 200);
  });
  test('弱密碼不接受', async () => {
    for (const p of ['short', '123456789012', 'password1234', 'P@ssw0rd!!!!', 'aaaaaaaaaaaa', 'abcabcabcabc', 'qwertyuiopas', 'kokugo-2026!', '']) assert.equal(code(await k.setup(authenticator(), { password: p })), 'bad_request', p);
    assert.equal(weakPassword('example-site99', ['example-site']), 'common'); for (const p of [PW, '春はあけぼのやうやう白く', 'tR8$kq0-zLp2', '山路を登りながらかう考へた']) assert.equal(weakPassword(p), '', p);
  });
  test('重新設定：移除舊 passkey、密碼、登入，保留學習記錄', async () => {
    await k.setup(); await k.api('POST', '/v1/data', { ops: [{ op: 'set', path: 'prefs', data: { a: 1 } }] }); const old = k.token, oldKey = k.key, code2 = 'n'.repeat(43);
    await k.restart(code2); const b = authenticator(), r = await k.setup(b, { code: code2, password: 'atarashii 88 pasu' }); assert.equal(r[0], 200);
    assert.equal(code(await k.api('GET', '/v1/me', undefined, { token: old })), 'login_required'); assert.equal(code(await k.login(oldKey)), 'bad_login'); assert.equal(code(await k.login(b)), 'bad_login', '舊密碼'); assert.equal((await k.login(b, { password: 'atarashii 88 pasu' }))[0], 200);
    const [, d] = await k.api('GET', '/v1/data'); assert.deepEqual(d.docs.prefs.data, { a: 1 }); const [, me] = await k.api('GET', '/v1/me'); assert.ok(me.events.some(e => e.kind === 'reset')); assert.equal(me.passkeys.length, 1);
    assert.equal(code(await k.setup(authenticator(), { code: code2 })), 'setup_closed'); await k.restart(); assert.equal(code(await k.setup(authenticator())), 'setup_closed', '更早用過的碼也不可以');
  });
});

describe('登入', () => {
  beforeEach(async () => { await fresh(); await k.setup(); });
  test('成功；options 不列出憑證', async () => {
    const [, o] = await k.api('POST', '/v1/login/options', {}, { token: '' }); assert.ok(!o.allowCredentials?.length); assert.equal(o.userVerification, 'required');
    const r = await k.login(); assert.equal(r[0], 200); assert.equal((await k.api('GET', '/v1/me', undefined, { token: r[1].token }))[0], 200);
  });
  test('passkey 對、密碼錯；密碼對、passkey 錯；兩者回覆一樣', async () => {
    const a = await k.login(k.key, { password: 'chigau 99 desu yo' }), b = await k.login(authenticator()); assert.deepEqual(a, b); assert.equal(a[0], 401); assert.equal(code(a), 'bad_login');
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey; assert.equal(code(await k.login(k.key, { o: { key: other } })), 'bad_login', '簽名不對');
  });
  test('passkey 無效時不會核對密碼，也不計入錯誤次數', async () => {
    for (let i = 0; i < 8; i++) assert.equal(code(await k.login(k.key, { password: 'chigau 99 desu yo', o: { uv: false } })), 'bad_login'); assert.equal((await k.login())[0], 200);
  });
  test('錯 origin、錯 rpID、沒有使用者驗證、在別人的 iframe、錯類型、錯使用者', async () => {
    for (const o of [{ origin: 'https://evil.example' }, { origin: 'http://localhost:9999' }, { rp: 'evil.example' }, { uv: false }, { crossOrigin: true }, { type: 'webauthn.create' }, { handle: 'AAAA' }]) assert.equal(code(await k.login(k.key, { o })), 'bad_login', JSON.stringify(o));
  });
  test('challenge：別的用途、過期、改過、重放、換一種寫法重放', async () => {
    const [, re] = await k.api('POST', '/v1/reauth/options', {}); assert.equal(code(await k.login(k.key, { opt: re })), 'bad_login');
    const [, o] = await k.api('POST', '/v1/login/options', {}); k.clock.t = 5 * MIN + 1000; assert.equal(code(await k.login(k.key, { opt: o })), 'bad_login'); k.clock.t = 0;
    const b = Buffer.from(o.challenge, 'base64url'); b[36] ^= 1; assert.equal(code(await k.login(k.key, { opt: { challenge: b.toString('base64url') } })), 'bad_login');
    assert.equal((await k.login(k.key, { opt: o }))[0], 200); assert.equal(code(await k.login(k.key, { opt: o })), 'bad_login', '重放');
    const last = o.challenge.at(-1), alt = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', n = alt.indexOf(last), twin = [n ^ 1, n ^ 2, n ^ 3].map(i => o.challenge.slice(0, -1) + alt[i]).find(s => Buffer.from(s, 'base64url').equals(Buffer.from(o.challenge, 'base64url')));
    if (twin) assert.equal(code(await k.login(k.key, { opt: { challenge: twin } })), 'bad_login');
  });
  test('密碼錯的那次，challenge 也已用掉', async () => { const [, o] = await k.api('POST', '/v1/login/options', {}); assert.equal(code(await k.login(k.key, { opt: o, password: 'chigau 99 desu yo' })), 'bad_login'); assert.equal(code(await k.login(k.key, { opt: o })), 'bad_login'); });
  test('錯五次鎖 15 分鐘，之後每次加倍，上限一日，成功後清零', async () => {
    const wrong = () => k.login(k.key, { password: 'chigau 99 desu yo' }); for (let i = 0; i < 4; i++) assert.equal(code(await wrong()), 'bad_login'); assert.equal((await k.login())[0], 200, '未到五次，成功會清零');
    for (let i = 0; i < 4; i++) assert.equal(code(await wrong()), 'bad_login'); let r = await wrong(); assert.equal(r[0], 429); assert.equal(code(r), 'locked'); assert.ok(Math.abs(r[1].error.retry - 900) < 5);
    assert.equal(code(await k.login()), 'locked', '鎖定時，對的密碼也不行'); assert.equal(code(await k.login(authenticator())), 'bad_login', '沒有有效 passkey 的人看不到鎖定');
    for (const want of [1800, 3600, 7200, 14400, 28800, 57600, 86400, 86400]) { k.clock.t += r[1].error.retry * 1000 + 1000; r = await wrong(); assert.equal(code(r), 'locked'); assert.ok(Math.abs(r[1].error.retry - want) < 5, String(want)); }
    k.clock.t += 86401000; assert.equal((await k.login())[0], 200); assert.equal(code(await wrong()), 'bad_login', '重新由零計'); const t = (await k.login())[1].token; assert.ok((await k.api('GET', '/v1/me', undefined, { token: t }))[1].events.some(e => e.kind === 'locked'));
  });
  test('同時送來十五個錯密碼，也不可以多試', async () => {
    const all = await Promise.all(Array.from({ length: 15 }, () => k.login(k.key, { password: 'chigau 99 desu yo' }))); assert.equal(all.filter(r => code(r) === 'bad_login').length, 4); assert.equal(all.filter(r => code(r) === 'locked').length, 11);
  });
  test('簽名計數倒退（憑證被複製）不接受', async () => { assert.equal((await k.login(k.key, { o: { count: 50 } }))[0], 200); assert.equal(code(await k.login(k.key, { o: { count: 40 } })), 'bad_login'); });
  test('資料庫不存明文：沒有 token、密碼、設定碼', { skip: CLOUD }, async () => { const s = await readFile(join(k.dir, 'db.json'), 'utf8'); for (const x of [k.token, PW, k.code]) assert.ok(!s.includes(x)); assert.ok(s.includes(createHash('sha256').update(k.token).digest('hex'))); });
});

describe('登入狀態', () => {
  beforeEach(async () => { await fresh(); await k.setup(); });
  test('閒置 14 日失效；有用就順延；滿 60 日必定失效', async () => {
    k.clock.t = 13 * DAY; assert.equal((await k.api('GET', '/v1/usage'))[0], 200); k.clock.t = 26 * DAY; assert.equal((await k.api('GET', '/v1/usage'))[0], 200); k.clock.t = 40.1 * DAY; assert.equal(code(await k.api('GET', '/v1/usage')), 'login_required');
    k.token = (await k.login())[1].token; const t0 = k.clock.t; for (let d = 10; d < 60; d += 10) { k.clock.t = t0 + d * DAY; assert.equal((await k.api('GET', '/v1/usage'))[0], 200); } k.clock.t = t0 + 60 * DAY + 1000; assert.equal(code(await k.api('GET', '/v1/usage')), 'login_required');
  });
  test('沒有、亂寫、格式錯的 token', async () => { for (const t of ['', 'x', 'A'.repeat(43)]) assert.equal(code(await k.api('GET', '/v1/me', undefined, { token: t })), 'login_required'); });
  test('亂造的 token 在讀資料庫之前就拒絕；真的 token 改一個字也不行', async () => {
    const get = k.store.get.bind(k.store); let reads = 0; k.store.get = (...a) => { reads++; return get(...a); };
    try {
      const flip = i => { const b = Buffer.from(k.token, 'base64url'); b[i] ^= 1; return b.toString('base64url'); };
      for (const t of ['A'.repeat(43), randomBytes(32).toString('base64url'), flip(0), flip(15), flip(16), flip(31)]) assert.equal(code(await k.api('GET', '/v1/me', undefined, { token: t })), 'login_required', t); assert.equal(reads, 0);
      assert.equal((await k.api('GET', '/v1/me'))[0], 200); assert.ok(reads > 0); reads = 0;
      await k.api('POST', '/v1/logout', {}); assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); assert.ok(reads > 0, '自己發過而已登出的，仍要查資料庫才知道');
    } finally { k.store.get = get; }
  });
  test('別的伺服器秘密發出的 token 不接受', async () => { await k.restart(k.code, { SERVER_SECRET: 'another-secret-another-secret-another-secret' }); assert.equal(code(await k.api('GET', '/v1/me')), 'login_required'); });
  test('重要操作要五分鐘內 reauth', async () => {
    const need = [['POST', '/v1/password', { password: 'atarashii 88 pasu' }], ['POST', '/v1/passkeys/options', {}], ['DELETE', '/v1/passkeys/' + k.key.id], ['PUT', '/v1/limit', { usd: 500 }], ['POST', '/v1/logout', { all: true }]];
    for (const t of [k.token, (await k.login())[1].token]) for (const [m, p, b] of need) assert.equal(code(await k.api(m, p, b, { token: t })), 'reauth_required', '剛設定或剛登入也不例外 ' + p); assert.equal((await k.api('PUT', '/v1/limit', { usd: 50 }))[0], 200, '調低不用');
    assert.equal(code(await k.reauth(k.key, { password: 'chigau 99 desu yo' })), 'bad_login'); assert.equal((await k.reauth())[0], 200); assert.equal((await k.api('PUT', '/v1/limit', { usd: 500 }))[1].cap, 500); assert.equal((await k.api('POST', '/v1/password', { password: 'atarashii 88 pasu' }))[0], 200);
    assert.equal(code(await k.login()), 'bad_login'); assert.equal((await k.login(k.key, { password: 'atarashii 88 pasu' }))[0], 200);
    k.clock.t += 5 * MIN + 1000; assert.equal(code(await k.api('PUT', '/v1/limit', { usd: 600 })), 'reauth_required', '過了五分鐘');
  });
  test('reauth 的 challenge 綁定在自己的登入上；未登入不可 reauth', async () => {
    const other = (await k.login())[1].token, [, opt] = await k.api('POST', '/v1/reauth/options', {}, { token: other }); assert.equal(code(await k.reauth(k.key, { opt })), 'bad_login'); assert.equal((await k.reauth(k.key, { opt: (await k.api('POST', '/v1/reauth/options', {}, { token: other }))[1], token: other }))[0], 200);
    assert.equal(code(await k.api('POST', '/v1/reauth/options', {}, { token: '' })), 'login_required');
  });
  test('加、刪 passkey；最後一個不可刪；同時刪兩個也會留一個', async () => {
    await k.reauth(); assert.equal(code(await k.api('DELETE', '/v1/passkeys/' + k.key.id)), 'conflict'); const b = authenticator(), [, opt] = await k.api('POST', '/v1/passkeys/options', {}); assert.deepEqual(opt.excludeCredentials.map(c => c.id), [k.key.id]);
    const cred = b.create(opt); assert.equal((await k.api('POST', '/v1/passkeys/finish', { credential: cred, name: 'iPad\n<b>' }))[0], 200); assert.equal((await k.api('POST', '/v1/passkeys/finish', { credential: cred, name: 'x' }))[0], 400, '重放');
    const viaB = await k.login(b); assert.equal(viaB[0], 200); const [, me] = await k.api('GET', '/v1/me'); assert.deepEqual(me.passkeys.map(p => p.name), ['測試機', 'iPad <b>']);
    const both = await Promise.all([k.key.id, b.id].map(id => k.api('DELETE', '/v1/passkeys/' + id))); assert.deepEqual(both.map(r => r[0]).sort(), [200, 409]); assert.equal((await k.api('GET', '/v1/me'))[1].passkeys.length, 1);
    if (both[1][0] === 200) assert.equal(code(await k.api('GET', '/v1/me', undefined, { token: viaB[1].token })), 'login_required', '用那個 passkey 登入的地方一併登出');
  });
  test('登出、登出其他裝置、登出所有裝置', async () => {
    const a = (await k.login())[1].token, b = (await k.login())[1].token, [, me] = await k.api('GET', '/v1/me'); assert.equal(me.sessions.length, 3); const id = (await k.api('GET', '/v1/me', undefined, { token: a }))[1].sessions.find(s => s.current).id;
    k.clock.t += 6 * MIN; assert.equal(code(await k.api('DELETE', '/v1/sessions/' + id)), 'reauth_required', '剛登入或確認過太久，都不可以登出別的裝置'); assert.equal(code(await k.api('DELETE', '/v1/sessions/nope')), 'reauth_required', '未確認身分，不透露編號存不存在'); assert.equal((await k.api('GET', '/v1/me', undefined, { token: a }))[0], 200, '被拒時對方仍然登入');
    await k.reauth(); assert.equal((await k.api('DELETE', '/v1/sessions/' + id))[0], 200); assert.equal((await k.api('GET', '/v1/me', undefined, { token: a }))[0], 401); assert.equal((await k.api('DELETE', '/v1/sessions/' + id))[0], 404); assert.equal((await k.api('POST', '/v1/logout', {}, { token: b }))[0], 200); assert.equal((await k.api('GET', '/v1/me', undefined, { token: b }))[0], 401);
    const c = (await k.login())[1].token; await k.reauth(); assert.equal((await k.api('POST', '/v1/logout', { all: true }))[0], 200); for (const t of [k.token, c]) assert.equal((await k.api('GET', '/v1/me', undefined, { token: t }))[0], 401);
  });
});

describe('來源和限流', () => {
  before(async () => { await fresh(); await k.setup(); });
  test('其他網站一律拒絕，也不給 CORS 標頭', async () => {
    for (const origin of ['https://evil.example', 'null', ORIGIN + '.evil.example']) for (const [m, p] of [['GET', '/v1/status'], ['POST', '/v1/login/options'], ['GET', '/v1/me'], ['OPTIONS', '/v1/me']]) { const r = await k.raw(p, { method: m, origin, body: m === 'POST' ? {} : undefined }); assert.equal(r.status, 403, origin + p); assert.equal(r.headers.get('access-control-allow-origin'), null); }
    assert.equal((await k.raw('/v1/me', { origin: '' })).status, 403); assert.equal((await k.raw('/v1/status', { origin: '' })).status, 200);
  });
  test('預檢和安全標頭', async () => {
    const p = await k.raw('/v1/data', { method: 'OPTIONS', token: '' }); assert.equal(p.status, 204); assert.equal(p.headers.get('access-control-allow-origin'), ORIGIN); assert.match(p.headers.get('access-control-allow-headers'), /Authorization/); assert.equal(p.headers.get('access-control-allow-credentials'), null);
    for (const path of ['/v1/status', '/v1/me', '/nope']) { const r = await k.raw(path); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('content-security-policy'), /default-src 'none'/); assert.match(r.headers.get('vary'), /Origin/); }
    assert.equal((await k.raw('/nope')).status, 404); assert.equal((await k.raw('/v1/me', { method: 'POST' })).status, 404);
  });
  test('未登入的端點按 IP 限流', async () => { let r; for (let i = 0; i < 60; i++) { r = await k.api('POST', '/v1/login/options', {}); if (r[0] !== 200) break; } assert.equal(code(r), 'rate_limited'); assert.ok(r[1].error.retry > 0); assert.equal((await k.api('GET', '/v1/me'))[0], 200, '已登入的不受影響'); });
  test('大量來源的洪流不會令擁有者登入不到，也碰不到資料庫', async () => {
    const q = await boot({ env: { K_SERVICE: 'x' } }), from = ip => ({ token: '', headers: { 'X-Forwarded-For': '6.6.6.6, ' + ip } }), flood = async (path, body, per, ips = 60) => { const all = await Promise.all(Array.from({ length: per * ips }, (_, i) => q.api('POST', path, body, from('198.51.100.' + i % ips)))); return all.filter(r => r[0] === 429).length; };
    let reads = 0; const get = q.store.get; q.store.get = key => { reads++; return get(key); };
    try {
      assert.ok(await flood('/v1/setup/options', { code: 'x' }, 10) === 0); assert.equal(reads, 0, '亂猜的設定碼不用查資料庫'); assert.equal((await q.setup())[0], 200, '設定期間受到洪流，仍然設定得到');
      await flood('/v1/login/options', {}, 25); reads = 0; const fake = authenticator(), [, opt] = await q.api('POST', '/v1/login/options', {}, from('203.0.113.1')); fake.create({ challenge: opt.challenge, user: { id: '' } }); const credential = fake.get(opt), many = Array.from({ length: 800 }, (_, i) => q.api('POST', '/v1/login/finish', { credential, password: PW }, from('192.0.2.' + i % 100))); assert.ok((await Promise.all(many)).every(r => code(r) === 'bad_login')); assert.ok(reads <= 10, '不認得的 passkey 不用逐次查資料庫：' + reads);
      for (let i = 0; i < 50; i++) await Promise.all(Array.from({ length: 80 }, (_, j) => q.raw('/v1/status', { ...from('100.64.' + (j % 40) + '.1') }).then(r => r.body.cancel())));
      const mine = from('192.0.2.250'); assert.equal((await q.api('GET', '/v1/status', undefined, mine))[1].ready, true); const [st, o] = await q.api('POST', '/v1/login/options', {}, mine); assert.equal(st, 200); assert.equal((await q.api('POST', '/v1/login/finish', { credential: q.key.get(o), password: PW }, mine))[0], 200, '全新 IP 的擁有者登入得到');
      let r; for (let i = 0; i < 50; i++) r = await q.api('POST', '/v1/login/options', {}, { token: '', headers: { 'X-Forwarded-For': `9.9.9.${i}, 192.0.2.77` } }); assert.equal(code(r), 'rate_limited', '單一來源照樣限流，偽造前段沒有用');
    } finally { q.store.get = get; await q.close(); }
  });
  test('慢慢送的未登入請求佔不滿連線，新來的照樣處理', async () => {
    const q = await boot(), port = new URL(q.url).port, slow = Array.from({ length: 30 }, () => { const s = connect(port, '127.0.0.1'); s.on('error', () => {}); s.gone = false; s.on('close', () => { s.gone = true; }); s.write(`POST /v1/login/finish HTTP/1.1\r\nHost: x\r\nOrigin: ${ORIGIN}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{`); return s; });
    try { for (let i = 0; i < 100 && slow.filter(s => s.gone).length < 10; i++) await new Promise(ok => setTimeout(ok, 10)); assert.equal(slow.filter(s => s.gone).length, 10, '超出二十個就請最早的走'); assert.equal((await q.setup())[0], 200); } finally { slow.forEach(s => s.destroy()); await q.close(); }
  });
  test('格式不對的網址不會令請求卡住', async () => { const s = connect(new URL(k.url).port, '127.0.0.1'); s.write('GET // HTTP/1.1\r\nHost: x\r\n\r\nGET /v1/%zz HTTP/1.1\r\nHost: x\r\n\r\n'); let t = ''; s.on('data', d => { t += d; }); for (let i = 0; i < 50 && t.split('HTTP/1.1').length < 3; i++) await new Promise(ok => setTimeout(ok, 10)); s.destroy(); assert.match(t, /^HTTP\/1\.1 400/); assert.match(t, /HTTP\/1\.1 403/); });
  test('未登入時不會讀大的 body', async () => { const r = await k.api('POST', '/v1/respond', 'x'.repeat(5e6), { token: '' }); assert.equal(code(r), 'login_required'); });
});
