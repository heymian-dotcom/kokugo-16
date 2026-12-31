import { lab } from './lab.mjs';
import { OWNER, PROJECT } from './mock-google.mjs';
// 用 Google 帳戶登入：真的網頁、真的 Firebase SDK、真的後端；Google 和 Firebase 的伺服器是假的。約半分鐘，不連外。
//   node test/signin.mjs       環境變數：BASE（用四個埠）、SHOTS
const base = +process.env.BASE || 19700; process.env.GOOGLE_PORT = base + 3;
const L = await lab(base), { ok, until, part, wait } = L, cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
// SDK 經 gapi.iframes 和 firebaseapp.com 的 iframe 通話，這裏只做它用到的幾個方法
const GAPI = `(()=>{const I={getContext:()=>({open:(o,f)=>{const e=document.createElement('iframe');e.src=o.url;e.style.display='none';document.body.append(e);const on={};window.__fire=(k,v)=>on[k](v);return f({register:(k,h)=>{on[k]=h},restyle:async()=>{},ping:async f=>f(),send:(k,m,f)=>setTimeout(()=>{try{f([{webStorageSupport:true}])}catch{/* SDK 在這個回呼最後一定丟錯，真的 gapi 會吞掉 */}},20)})}}),CROSS_ORIGIN_IFRAMES_FILTER:1,Iframe:1};window.gapi={load:(n,o)=>o.callback(),iframes:I};window[new URL(document.currentScript.src).searchParams.get('onload')]()})()`;
const G = { email: OWNER, idp: null, domains: ['localhost'], script: true, seen: [] };
async function fake(c) {
  await c.route('https://apis.google.com/**', r => G.script ? r.fulfill({ contentType: 'text/javascript', body: GAPI }) : r.abort());
  await c.route(`https://${PROJECT}.firebaseapp.com/**`, r => r.fulfill({ contentType: 'text/html', body: '<p>假的 Google</p>' }));
  await c.route('https://identitytoolkit.googleapis.com/**', async r => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); const u = r.request().url(), json = (json, status = 200) => r.fulfill({ status, headers: cors, json });
    if (u.includes('/v1/projects')) return json({ projectId: '1', authorizedDomains: G.domains }); if (u.includes('accounts:lookup')) return json({ users: [{ localId: 'u1', email: G.email, emailVerified: true, providerUserInfo: [] }] });
    if (u.includes('signInWithIdp')) { if (G.idp) return json({ error: { code: 400, message: G.idp } }, 400); const idToken = await (await fetch(`http://127.0.0.1:${base + 3}/sign`, { method: 'POST', body: JSON.stringify({ email: G.email }) })).text(); G.seen.push(idToken); return json({ idToken, refreshToken: 'r', expiresIn: '3600', localId: 'u1', providerId: 'google.com', email: G.email, emailVerified: true, federatedId: 'x', rawUserInfo: '{}' }); }
    return json({}, 404);
  });
}
/** 按下按鈕，在假的 Google 視窗選帳戶 */
async function pick(p, email = OWNER) {
  G.email = email; const [w] = await Promise.all([p.context().waitForEvent('page'), p.click('#go')]); await w.waitForURL(/__\/auth\/handler/); const u = new URL(w.url()); await p.evaluate(e => { __fire('authEvent', { authEvent: { type: 'signInViaPopup', eventId: e, urlResponse: 'https://x/#id_token=1', sessionId: 's', postBody: null, tenantId: null, error: null } }); }, u.searchParams.get('eventId')); await w.close(); return u;
}
const at = p => p.evaluate(() => location.pathname.split('/').pop() + location.hash), msg = (p, t) => until(async () => (await L.text(p, '#msg')).includes(t)), ready = p => p.waitForFunction(() => document.querySelector('#go')?.disabled === false);
const open = async (p, h = 'login') => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForURL(/signin\.html/); await ready(p); };
try {
  part('由 passkey 轉過去'); const a = await L.device(); await fake(a.context()); await L.setup(a); await L.go(a, 'security'); ok('未設定 Google 之前，一切照舊', (await L.text(a)).includes('為這部裝置新增 passkey') && !(await L.text(a)).includes('Google'));
  await L.down(); process.env.GOOGLE = '1'; await L.up(''); await a.reload(); await a.waitForSelector('[data-act=sec-limit]'); let t = await L.text(a); ok('更新後端之後，原有的登入仍然有效', t.includes('Google 帳戶') && t.includes(OWNER) && t.includes('後備登入'), t); await L.shot(a, 'google-security');

  part('新裝置：用 Google 登入'); const p = await L.device({ isMobile: true, hasTouch: true }); await fake(p.context()); await L.go(p, 'dict'); await p.evaluate(async () => { const s = await import('./js/store.js'); s.saveLocal(true); const k = Object.keys(localStorage).find(k => localStorage.getItem(k).includes('"prefs"')), v = JSON.parse(localStorage.getItem(k)); v.own = { x1: { w: '試', u: Date.now() } }; localStorage.setItem(k, JSON.stringify(v)); }); await p.reload(); await open(p); ok('問清楚未登入時的記錄是不是本人的', await p.locator('#mine:checked').count() === 1); await L.shot(p, 'google-signin'); t = await L.text(p); ok('一個按鈕，沒有密碼和設定碼', await p.locator('#go').count() === 1 && await p.locator('input[type=password]').count() === 0 && t.includes('用 Google 帳戶登入'), t);
  let u = await pick(p, 'other@example.com'); ok('別人的帳戶不准入，說明原因', await msg(p, '不是網站的擁有者') && await at(p) === 'signin.html', await L.text(p)); await L.shot(p, 'google-wrong'); ok('第一次不強迫選帳戶', !decodeURIComponent(u.search).includes('select_account'));
  u = await pick(p); ok('再按一次可以換帳戶', decodeURIComponent(u.search).includes('select_account')); ok('登入後回到教室', await until(async () => await at(p) === 'index.html#room') && await until(() => L.inside(p)), await at(p)); ok('資料同步', await L.synced(p));
  { const left = await p.evaluate(async () => { const o = [{ ...localStorage }, { ...sessionStorage }]; for (const d of await indexedDB.databases()) { const db = await new Promise(f => { const r = indexedDB.open(d.name); r.onsuccess = () => f(r.result); }); for (const s of db.objectStoreNames) o.push([d.name, s, await new Promise(f => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => f(r.result); })]); db.close(); } return JSON.stringify(o); }); ok('瀏覽器沒有留下 Google 的憑證和電郵', !left.includes(G.seen.at(-1).slice(-30)) && !left.includes(OWNER) && !left.includes('refreshToken'), left.slice(-900)); }
  await p.goto(L.SITE.replace('index', 'signin')).catch(() => {}); ok('已登入再打開登入頁，直接回教室', await until(async () => await at(p) === 'index.html#room'));

  part('重要操作'); await L.go(p, 'security'); await p.click('[data-act=sec-limit]'); await p.fill('#cap', '900'); await p.click('[data-submit=limit] .pri'); ok('要先用 Google 確認', await until(() => p.locator('#again a[href="signin.html#confirm"]').count()), await L.text(p)); await L.shot(p, 'google-again'); await p.click('#again a.pri'); await p.waitForURL(/signin\.html#confirm/); await ready(p); ok('確認頁有自己的說明', (await L.text(p)).includes('五分鐘內')); await L.shot(p, 'google-confirm');
  await pick(p); ok('確認後回到登入與安全', await until(async () => await at(p) === 'index.html#security' && await p.locator('[data-act=sec-limit]').count() > 0)); await p.click('[data-act=sec-limit]'); await p.fill('#cap', '900'); await p.click('[data-submit=limit] .pri'); ok('之後做得到', await L.toast(p, '已更改上限'));
  const more = p.locator('summary', { hasText: 'passkey 和密碼' }); await more.click(); await p.click('[data-act=sec-key-del]'); ok('可以刪走最後一個 passkey', await until(async () => !(await L.text(p)).includes('後備登入')), await L.text(p)); ok('資料庫沒有留下密碼', await until(async () => (await L.db())['auth/state'].pw === null));

  part('出錯時'); await p.click('[data-act=sec-out-all]'); await until(async () => !await L.inside(p)); await open(p); G.idp = 'OPERATION_NOT_ALLOWED'; await pick(p); ok('Firebase 未開啟 Google 登入', await msg(p, '未開啟 Google 登入'), await L.text(p)); G.idp = null; G.domains = ['elsewhere.example']; await p.reload(); await ready(p); { const [w] = await Promise.all([p.context().waitForEvent('page'), p.click('#go')]); ok('網址未獲准', await msg(p, '未准許這個網址'), await L.text(p)); await w.close(); } G.domains = ['localhost'];
  await p.reload(); await ready(p); { const [w] = await Promise.all([p.context().waitForEvent('page'), p.click('#go')]); ok('視窗打開時按鈕仍可以再按', await p.locator('#go:enabled').count() === 1); await w.close(); ok('關掉視窗', await until(() => msg(p, '視窗就關閉了'), 15000), await L.text(p)); }
  await p.evaluate(() => { window.open = () => null; }); await p.click('#go'); ok('彈出視窗被擋', await msg(p, '擋住了')); G.script = false; await p.reload(); await ready(p); await p.click('#go'); ok('連不上 Google', await msg(p, '載入不到 Google'), await L.text(p)); G.script = true;
  await p.reload(); await ready(p); await pick(p); ok('之後仍然登入得到', await until(async () => await at(p) === 'index.html#room')); await p.evaluate(() => localStorage.removeItem('kokugo16.cloud')); const api = `http://localhost:${L.API}/**`; await p.route(api, r => r.abort()); await p.goto(L.SITE.replace('index', 'signin')); ok('後端連不上：說明，可以再試', await until(async () => (await L.text(p)).includes('連不上後端') && await p.locator('#again').count() === 1), await L.text(p)); await p.unroute(api); await p.click('#again'); await ready(p); ok('再試就回復', true); await L.down();

  part('後備登入和舊網址'); await L.up(''); const q = await L.device(); await fake(q.context()); await q.evaluate(() => { location.hash = 'login-passkey'; }); ok('passkey 已刪走，就轉去 Google', await until(async () => await at(q) === 'signin.html')); await ready(q); await q.goto(L.SITE.replace('index.html', 'signin.html#confirm')); await q.reload(); ok('未登入時打開確認頁，轉去登入', await until(async () => await at(q) === 'signin.html'));
  await L.down(); delete process.env.GOOGLE; await L.up('second-setup-code-000000000000000000000000000', '--reset'); await q.goto('about:blank'); await q.goto(L.SITE.replace('index.html', 'signin.html')); ok('後端沒有 Google 登入，退回舊的登入頁', await until(async () => await at(q) === 'index.html#login'), await at(q));
} catch (e) { await L.crash(e); }
await L.end();
