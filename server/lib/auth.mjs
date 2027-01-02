import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { fail } from './errors.mjs';
import { createGoogle } from './google.mjs';
import { gate, hmac, isObj, label, same, sha, token } from './util.mjs';

const KEY = 'auth/state', MIN = 60000, DAY = 86400000;
const CHALLENGE = 5 * MIN, FRESH = 5 * MIN, IDLE = 14 * DAY, LIFE = 60 * DAY, TRIES = 5, LOCK = 15 * MIN, LOCK_MAX = DAY;
const PURPOSE = { setup: 1, login: 2, reauth: 3, passkey: 4 }, MAX_KEYS = 20, MAX_SESSIONS = 40;
const scryptP = promisify(scrypt), single = gate(1); // 每次要 64 MB 記憶體，所以排隊

const COMMON = ['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'letmein', 'welcome', 'iloveyou', 'admin', 'administrator', 'monkey', 'dragon', 'football', 'baseball', 'sunshine', 'princess', 'superman', 'trustno', 'changeme', 'secret', 'default', 'master', 'computer', 'internet', 'whatever', 'starwars', 'correcthorsebatterystaple', 'hongkong', 'nihongo', 'japanese', 'kokugo', 'sakura', 'arigatou', 'qazwsx', 'qazwsxedc', 'onetwothree', 'abc', 'abcd', 'abcdef', 'test', 'testtest', 'google', 'github', 'openai', 'chatgpt'];
const RUNS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn7ujm'].flatMap(r => [r + r, [...(r + r)].reverse().join('')]);
/** 擋掉常見和一望而知的密碼。own：網站自己的名稱 */
export function weakPassword(pw, own = []) {
  const s = typeof pw === 'string' ? pw.normalize('NFKC') : '', chars = [...s];
  if (chars.length < 12 || s.length > 256) return 'length';
  const low = s.toLowerCase(), leet = t => t.replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/3/g, 'e').replace(/[1!|]/g, 'i').replace(/[$5]/g, 's').replace(/7/g, 't');
  if (new Set(chars).size < 5) return 'common';
  if (/^(.{1,6}?)\1+.{0,3}$/su.test(low) || RUNS.some(r => r.includes(low))) return 'common';
  const words = [...COMMON, ...own], core = low.replace(/^[^a-z]+|[^a-z]+$/g, ''); // 去掉前後的數字和符號再比
  return [core, leet(core)].some(t => words.some(w => t === w || t === w + w)) ? 'common' : '';
}

export function createAuth({ cfg, store, now }) {
  const kChallenge = hmac(cfg.secret, 'webauthn challenge'), kPassword = hmac(cfg.secret, 'password'), kSession = hmac(cfg.secret, 'session token'), handle = hmac(cfg.secret, 'user handle').toString('base64url');
  const own = [...new Set([...cfg.rpId.split('.'), ...cfg.rpId.split(/[.-]/)])].filter(x => x.length > 3).map(x => x.toLowerCase());
  const load = async () => await store.get(KEY);
  const google = cfg.google && createGoogle({ cfg, now }), GOOGLE = google ? 'google:' + sha(cfg.google.email) : '', viaGoogle = x => typeof x.key === 'string' && x.key.startsWith('google:');
  // 未登入的請求先看這份三秒內的名單，不認得的 passkey 即時拒絕：洪流碰不到資料庫，就不用設全局上限，擁有者也不會被一起擋住
  let brief = null; const keyIds = () => {
    if (!brief || Math.abs(now() - brief.at) > 3000) { const b = brief = { at: now(), ids: load().then(s => new Set(s?.keys.map(k => k.id))) }; b.ids.catch(() => { if (brief === b) brief = null; }); }
    return brief.ids;
  };
  const event = (s, kind, device = '') => { s.events = [{ t: now(), kind, device }, ...s.events].slice(0, 30); };

  // —— challenge：不寫資料庫，陌生人不停索取也佔不到空間 ——
  const seal = (head, ctx) => hmac(kChallenge, Buffer.concat([head, Buffer.from(ctx)]));
  function newChallenge(purpose, ctx = '') { const head = Buffer.alloc(39); randomBytes(32).copy(head); head[32] = PURPOSE[purpose]; head.writeUIntBE(now() + CHALLENGE, 33, 6); return Buffer.concat([head, seal(head, ctx)]); }
  function checkChallenge(text, purpose, ctx = '') {
    const b = Buffer.from(String(text), 'base64url'); if (b.length !== 71 || b.toString('base64url') !== text) return false; // 同一串位元組只准一種寫法，否則改寫一下就避過「已用」
    const head = b.subarray(0, 39); return timingSafeEqual(b.subarray(39), seal(head, ctx)) && head[32] === PURPOSE[purpose] && head.readUIntBE(33, 6) > now();
  }
  /** 記為已用；已經用過就回傳 false */
  function spend(s, ch) { for (const [k, until] of Object.entries(s.used)) if (until < now()) delete s.used[k]; const k = sha(ch); if (s.used[k]) return false; s.used[k] = now() + CHALLENGE; return true; }
  const challengeOf = c => { try { const d = JSON.parse(Buffer.from(c.response.clientDataJSON, 'base64url').toString('utf8')); return d.crossOrigin === true ? null : d.challenge; } catch { return null; } }; // 在別人的 iframe 裏簽的一律不收

  // —— 密碼 ——
  const digest = (pw, salt) => single(async () => hmac(kPassword, await scryptP(pw.normalize('NFKC'), Buffer.from(salt, 'base64url'), 64, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })));
  async function makePassword(pw) {
    const why = weakPassword(pw, own); if (why) fail('bad_request', why === 'length' ? 'the password must have at least 12 characters' : 'the password is too common', { param: 'password' });
    const salt = token(16); return { salt, hash: (await digest(pw, salt)).toString('base64url') };
  }
  const checkPassword = async (pw, saved) => timingSafeEqual(await digest(pw, saved.salt), Buffer.from(saved.hash, 'base64url'));

  // —— passkey ——
  const createOptions = (purpose, ctx, exclude = []) => generateRegistrationOptions({
    rpName: '國語十六年', rpID: cfg.rpId, userName: '國語十六年', userDisplayName: '國語十六年', userID: Buffer.from(handle, 'base64url'), challenge: newChallenge(purpose, ctx), timeout: CHALLENGE,
    attestationType: 'none', excludeCredentials: exclude.map(k => ({ id: k.id, transports: k.transports })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, supportedAlgorithmIDs: [-7, -257],
  });
  async function newKey(credential, purpose, ctx, name) {
    let v; try { if (!challengeOf(credential)) throw new Error('challenge'); v = await verifyRegistrationResponse({ response: credential, expectedChallenge: c => checkChallenge(c, purpose, ctx), expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true, supportedAlgorithmIDs: [-7, -257] }); } catch { v = null; }
    if (!v?.verified) fail('bad_request', 'the passkey could not be verified', { param: 'credential' });
    const k = v.registrationInfo.credential;
    return { id: k.id, pub: Buffer.from(k.publicKey).toString('base64url'), counter: k.counter, transports: (k.transports ?? []).filter(x => typeof x === 'string').slice(0, 8), name, created: now(), used: 0 };
  }
  const requestOptions = (purpose, ctx) => generateAuthenticationOptions({ rpID: cfg.rpId, challenge: newChallenge(purpose, ctx), userVerification: 'required', timeout: CHALLENGE });

  const denied = () => fail('bad_login', 'login failed');
  const lockFor = fails => Math.min(LOCK_MAX, LOCK * 2 ** Math.max(0, fails - TRIES));
  const locked = until => fail('locked', 'too many failed attempts', { retry: Math.ceil((until - now()) / 1000) });
  /** 先 passkey，後密碼。done 在同一次交易裏完成登入或 reauth */
  async function prove({ credential, password, device }, purpose, ctx, done) {
    if (typeof password !== 'string' || !password || password.length > 1000 || !isObj(credential)) fail('bad_request', 'credential and password are required');
    if (!(await keyIds()).has(credential.id)) denied();
    const s0 = await load(), key = s0?.keys.find(k => k.id === credential.id), ch = challengeOf(credential); if (!key || !ch) denied();
    let v; try {
      const uh = credential.response.userHandle; if (uh && uh !== handle) denied();
      v = await verifyAuthenticationResponse({ response: credential, expectedChallenge: c => checkChallenge(c, purpose, ctx), expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true, credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.pub, 'base64url')), counter: key.counter, transports: key.transports } });
    } catch { denied(); }
    if (!v.verified) denied();
    // 到這裏 passkey 已經有效。先記一次失敗再核對密碼，成功才清零：同時送來很多次也不能多試
    const g = await store.tx(async t => {
      const s = await t.get(KEY), k = s?.keys.find(x => x.id === key.id && x.pub === key.pub); if (!k || !spend(s, ch)) return { no: true };
      if (s.lockUntil > now()) { t.set(KEY, s); return { until: s.lockUntil }; }
      s.fails++; if (s.fails >= TRIES) s.lockUntil = now() + lockFor(s.fails);
      t.set(KEY, s); return { pw: s.pw, until: s.fails >= TRIES ? s.lockUntil : 0, go: true };
    });
    if (g.no) denied(); if (!g.go) locked(g.until);
    const dev = label(device), ok = await checkPassword(password, g.pw);
    const out = await store.tx(async t => {
      const s = await t.get(KEY); if (!s) return null;
      if (!ok) { event(s, g.until ? 'locked' : 'bad_password', dev); t.set(KEY, s); return null; }
      const k = s.keys.find(x => x.id === key.id && x.pub === key.pub); if (!k || s.pw.hash !== g.pw.hash) return null; // 核對期間被重新設定了
      const nc = v.authenticationInfo.newCounter; if (nc > 0 && k.counter > 0 && nc <= k.counter) return null;
      s.fails = 0; s.lockUntil = 0; k.used = now(); if (nc > k.counter) k.counter = nc;
      const r = done(s, dev, k); t.set(KEY, s); return r;
    });
    if (!out) g.until && !ok ? locked(g.until) : denied();
    return out;
  }

  // —— 登入狀態 ——
  // token 的後半是伺服器自己的 HMAC，亂造的不用讀資料庫就知道是假的。前半 16 位元組隨機，猜不到
  const mark = head => hmac(kSession, head).subarray(0, 16), newToken = () => { const head = randomBytes(16); return Buffer.concat([head, mark(head)]).toString('base64url'); };
  const genuine = tok => { const b = Buffer.from(tok, 'base64url'); return b.length === 32 && b.toString('base64url') === tok && timingSafeEqual(b.subarray(16), mark(b.subarray(0, 16))); };
  const dead = x => now() - x.seen > IDLE || now() - x.created > LIFE;
  function openSession(s, device, keyId) {
    const tok = newToken(); for (const [k, x] of Object.entries(s.sessions)) if (dead(x)) delete s.sessions[k];
    const old = Object.entries(s.sessions).sort((a, b) => b[1].seen - a[1].seen).slice(MAX_SESSIONS - 1); for (const [k] of old) delete s.sessions[k];
    s.sessions[sha(tok)] = { id: token(9), device, key: keyId, created: now(), seen: now(), fresh: 0 }; return tok; // 剛登入不等於剛確認過：token 被偷也不能馬上改密碼、加 passkey
  }
  /** 核對 Bearer；沒有登入就丟出 login_required */
  async function session(header) {
    const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header || ''); if (!m || !genuine(m[1])) fail('login_required', 'please log in');
    const h = sha(m[1]), s = await load(), x = s && Object.hasOwn(s.sessions, h) ? s.sessions[h] : null; if (!x || dead(x) || (viaGoogle(x) && x.key !== GOOGLE)) fail('login_required', 'please log in'); // 換了擁有者的 Google 帳戶，舊帳戶的登入即時失效
    if (now() - x.seen > 10 * MIN) await store.tx(async t => { const c = await t.get(KEY); if (c?.sessions[h]) { c.sessions[h].seen = now(); t.set(KEY, c); } }); // 不必每個請求都寫
    return { hash: h, ...x };
  }
  const isFresh = x => now() - x.fresh < FRESH;
  const needFresh = x => { if (!isFresh(x)) fail('reauth_required', 'please confirm that it is you'); };
  const edit = (me, f) => store.tx(async t => { const s = await t.get(KEY); if (!s?.sessions[me.hash]) fail('login_required', 'please log in'); const r = f(s); t.set(KEY, s); return r; });

  const codeOk = (s, code) => !google && !!cfg.setupHash && now() < cfg.setupUntil && typeof code === 'string' && code.length <= 100 && same(sha(code), cfg.setupHash) && !s?.setupUsed?.includes(cfg.setupHash);
  const closed = () => fail('setup_closed', 'this setup code is not valid');

  return {
    session, needFresh,
    /** 公開的狀態：有沒有擁有者、有哪些登入方法。google 是 Firebase 的網頁設定，不含電郵 */
    async ready() { const passkey = (await keyIds()).size > 0; return { ready: passkey || !!google, passkey, ...(google && { google: cfg.google.web }) }; },
    async googleLogin({ token: t, device }) {
      if (!google) fail('not_found', 'Google login is not set up'); const seen = await google(t), dev = label(device);
      const out = await store.tx(async tx => {
        const s = await tx.get(KEY) ?? { keys: [], pw: null, sessions: {}, used: {}, fails: 0, lockUntil: 0, setupUsed: [], events: [], created: now() };
        if (!spend(s, seen)) return null; event(s, 'google_login', dev); const tok = openSession(s, dev, GOOGLE); tx.set(KEY, s); return { token: tok };
      });
      return out ?? fail('bad_login', 'login failed');
    },
    async googleReauth(me, { token: t }) {
      if (!google) fail('not_found', 'Google login is not set up'); const seen = await google(t);
      return await edit(me, s => { if (!spend(s, seen)) fail('bad_login', 'login failed'); s.sessions[me.hash].fresh = now(); event(s, 'reauth', me.device); return { ok: true }; });
    },
    async setupOptions({ code }) { if (!codeOk(null, code) || !codeOk(await load(), code)) closed(); return createOptions('setup', cfg.setupHash); }, // 先核對碼本身，亂試的碰不到資料庫
    async setupFinish({ code, password, credential, device }) {
      if (!codeOk(null, code) || !codeOk(await load(), code)) closed(); const dev = label(device);
      const pw = await makePassword(password), key = await newKey(credential, 'setup', cfg.setupHash, dev || 'Passkey'); key.used = now();
      return store.tx(async t => {
        // 在交易裏再查一次：同一個碼同時用兩次，只有一次會成功
        const old = await t.get(KEY); if (!codeOk(old, code)) closed();
        const s = { keys: [key], pw, sessions: {}, used: {}, fails: 0, lockUntil: 0, setupUsed: [...(old?.setupUsed ?? []), cfg.setupHash].slice(-50), events: old?.events ?? [], created: now() };
        spend(s, challengeOf(credential)); event(s, old ? 'reset' : 'setup', dev); const tok = openSession(s, dev, key.id); t.set(KEY, s); return { token: tok };
      }).finally(() => { brief = null; });
    },
    loginOptions: () => requestOptions('login'),
    loginFinish: b => prove(b, 'login', '', (s, dev, k) => { event(s, 'login', dev); return { token: openSession(s, dev, k.id) }; }),
    // challenge 綁定在這個登入上，別處要來的不能用
    async reauthOptions(me) { if (!(await keyIds()).size) fail('conflict', 'passkey login is not in use'); return requestOptions('reauth', me.hash); },
    reauthFinish: (me, b) => prove({ ...b, device: me.device }, 'reauth', me.hash, (s, dev) => { const x = s.sessions[me.hash]; if (!x) return null; x.fresh = now(); event(s, 'reauth', dev || x.device); return { ok: true }; }),
    async logout(me, all) {
      if (all) needFresh(me);
      await edit(me, s => { event(s, all ? 'logout_all' : 'logout', me.device); if (all) s.sessions = {}; else delete s.sessions[me.hash]; }); return { ok: true };
    },
    async who(me) {
      const s = await load(); if (!s) fail('login_required', 'please log in');
      return {
        passkeys: s.keys.map(({ id, name, created, used }) => ({ id, name, created, used })),
        sessions: Object.entries(s.sessions).filter(([, x]) => !dead(x) && (!viaGoogle(x) || x.key === GOOGLE)).map(([h, x]) => ({ id: x.id, device: x.device, created: x.created, seen: x.seen, current: h === me.hash })).sort((a, b) => b.seen - a.seen),
        events: s.events, google: cfg.google?.email ?? null,
      };
    },
    async passkeyOptions(me) { needFresh(me); const s = await load(); if (!s?.pw) fail('conflict', 'there is no password to go with a passkey'); return createOptions('passkey', me.hash, s.keys); },
    async passkeyFinish(me, { credential, name }) {
      needFresh(me); const ch = challengeOf(credential), key = await newKey(credential, 'passkey', me.hash, label(name, 60, 'Passkey'));
      return edit(me, s => {
        if (!s.pw) fail('conflict', 'there is no password to go with a passkey'); if (!spend(s, ch)) fail('bad_request', 'the passkey could not be verified', { param: 'credential' });
        if (s.keys.some(k => k.id === key.id)) fail('conflict', 'this passkey is already registered'); if (s.keys.length >= MAX_KEYS) fail('conflict', 'too many passkeys');
        s.keys.push(key); event(s, 'passkey_added', me.device); return { ok: true, id: key.id };
      }).finally(() => { brief = null; });
    },
    async passkeyDelete(me, id) {
      needFresh(me);
      return edit(me, s => {
        if (!s.keys.some(k => k.id === id)) fail('not_found', 'no such passkey'); if (s.keys.length < 2 && !google) fail('conflict', 'the last passkey cannot be deleted');
        // 通常是因為失去了那部裝置，所以用它登入的地方也一併登出（自己這個除外）
        s.keys = s.keys.filter(k => k.id !== id); if (!s.keys.length) s.pw = null; // 有 Google 登入才會刪到一個不剩，密碼也就用不着了
        for (const [h, x] of Object.entries(s.sessions)) if (x.key === id && h !== me.hash) delete s.sessions[h];
        event(s, 'passkey_removed', me.device); return { ok: true };
      }).finally(() => { brief = null; });
    },
    // 和「登出所有裝置」一樣要先 reauth：否則拿着偷來的 token，逐部登出就可以把擁有者趕走
    async sessionDelete(me, id) {
      needFresh(me); return edit(me, s => { const h = Object.keys(s.sessions).find(k => s.sessions[k].id === id); if (!h) fail('not_found', 'no such session'); delete s.sessions[h]; event(s, 'session_removed', me.device); return { ok: true }; });
    },
    async password(me, { password }) { needFresh(me); const pw = await makePassword(password); return edit(me, s => { if (!s.pw) fail('conflict', 'password login is not in use'); s.pw = pw; event(s, 'password_changed', me.device); return { ok: true }; }); },
    note: (me, kind) => edit(me, s => event(s, kind, me.device)),
  };
}

