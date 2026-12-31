import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// 瀏覽器測試的共用工具：起一套後端＋網頁＋假 OpenAI，用 Chromium 和虛擬 passkey 登入，並可以攔截 /v1/respond 自己寫老師的回應（brain）。e2e.mjs 和 ai-class.mjs 用它。
// 環境變數：SHOTS=<目錄> 存截圖；VERBOSE=1 連後端日誌一起印出。
const HERE = fileURLToPath(new URL('..', import.meta.url)), SHOTS = process.env.SHOTS;
export async function lab(base) { // base: 埠號起點
  const API = base, WEB = base + 1, MOCK = base + 2, DIR = await mkdtemp(join(tmpdir(), 'kokugo-lab-')), CODE = randomBytes(32).toString('base64url'), PW = 'coral-ferry-lantern-42', T0 = Date.now();
  const SITE = `http://localhost:${WEB}/kokugo-16/index.html`, wait = ms => new Promise(f => setTimeout(f, ms));
  const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await f().catch(() => false); if (v) return v; if (Date.now() > end) return false; await wait(60); } };
  let back, logs = '';
  const up = async (code, ...args) => { back = spawn(process.execPath, ['dev.mjs', ...args], { cwd: HERE, env: { ...process.env, PORT: API, WEB_PORT: WEB, MOCK_PORT: MOCK, DEV_DIR: DIR, SETUP_CODE: code || '' }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; for (const s of [back.stdout, back.stderr]) s.on('data', d => { out += d; logs += d; if (process.env.VERBOSE) process.stdout.write(d); }); if (!await until(async () => /設定登入|已經有擁有者/.test(out) || back.exitCode !== null, 10000) || back.exitCode !== null) throw new Error('後端啟動不到 ' + out.slice(0, 500)); };
  const down = () => new Promise(f => { if (!back || back.exitCode !== null) return f(); back.once('exit', f); back.kill('SIGTERM'); });
  process.on('exit', () => { back?.kill('SIGKILL'); rmSync(DIR, { recursive: true, force: true }); }); for (const x of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(x, () => process.exit(1));
  await up(CODE, '--fresh');
  const playwright = () => { for (const at of [() => import.meta.url, () => join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'x')]) try { return createRequire(at())('playwright'); } catch { /* 試下一個 */ } throw new Error('找不到 playwright：npm i -g playwright && playwright install chromium'); };
  const b = await playwright().chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=user-gesture-required', '--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.gstatic.com ~NOTFOUND'] });
  const L = { API, WEB, MOCK, DIR, SITE, CODE, PW, HERE, wait, until, up, down, b, errs: [], bad: 0, n: 0, get logs() { return logs; } };
  L.ok = (name, c, x = '') => { L.n++; if (!c) L.bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}s ${name}`, c ? '' : typeof x === 'string' ? x.slice(0, 1200) : JSON.stringify(x)?.slice(0, 1500)); };
  L.db = async () => Object.fromEntries(Object.entries(JSON.parse(await readFile(join(DIR, 'db.json'), 'utf8'))).map(([k, v]) => [k, JSON.parse(v)]));
  L.doc = async path => Object.values(await L.db()).find(d => d.path === path)?.data;
  L.docs = async pre => Object.values(await L.db()).filter(d => d.path?.startsWith(pre) && !d.gone);
  L.mock = (what, v) => fetch(`http://127.0.0.1:${MOCK}/__mock/${what}`, v && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) }).then(r => r.json());
  L.asked = async (path = '/v1/responses') => (await L.mock('log')).filter(l => l.path.startsWith(path));
  L.page = async (c, hash = 'room') => { const p = await c.newPage(); p.setDefaultTimeout(8000); p.calls = []; p.on('request', r => { if (r.url().includes(`:${API}/`)) p.calls.push(r.url()); }); p.on('pageerror', e => L.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) L.errs.push(m.text()); }); await p.goto(SITE + '#' + hash); await p.waitForFunction(() => !document.querySelector('#boot, #main .think')); return p; };
  L.device = async ({ read, ...opt } = {}, hash = 'room') => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, ...opt }); if (!read) await c.addInitScript(() => { try { if (!localStorage.getItem('kokugo16.v1')) localStorage.setItem('kokugo16.v1', '{"prefs":{"drill":true,"u":1}}'); } catch { /* 忽略 */ } }); /* 舊的測試都要習題；read：照網站預設，習題收起 */ await c.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`))); const p = await L.page(c, 'dict'); p.cdp = await c.newCDPSession(p); await p.cdp.send('WebAuthn.enable'); await L.newKey(p); await L.go(p, hash); return p; };
  /** 換一個新的虛擬金鑰（舊的拿走） */
  L.newKey = async p => { if (p.auth) await p.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: p.auth }); p.auth = (await p.cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).authenticatorId; };
  L.creds = async p => (await p.cdp.send('WebAuthn.getCredentials', { authenticatorId: p.auth })).credentials;
  /** 模擬 iCloud 同步。虛擬金鑰各自計數，所以每次都抄最新的一份；真的同步 passkey 計數永遠是 0 */
  L.carry = async (from, to) => { await to.cdp.send('WebAuthn.clearCredentials', { authenticatorId: to.auth }); for (const credential of await L.creds(from)) await to.cdp.send('WebAuthn.addCredential', { authenticatorId: to.auth, credential }); };
  L.go = async (p, hash, sel = '*') => { await p.evaluate(h => { document.querySelector('#main').firstElementChild?.setAttribute('data-old', ''); location.hash = h; }, hash); await p.waitForFunction(s => !document.querySelector('#main [data-old], #main > .band > .think') && document.querySelector('#main ' + s), sel); };
  L.part = t => console.log(`\n— ${t}`);
  L.inside = p => p.evaluate(() => document.body.classList.contains('has-cloud'));
  L.toast = (p, t) => until(() => p.evaluate(t => document.querySelector('#toast')?.textContent.includes(t), t));
  /** 在頁內用 store.js：f 收到 (模組, store, 參數) */
  L.store = (p, f, a) => p.evaluate(`(async()=>{const s=await import('./js/store.js'),{store}=s,a=${JSON.stringify(a ?? null)};return(${f})(s,store,a)})()`);
  L.synced = p => until(() => L.store(p, "(_,s)=>s.sync==='ok'&&!Object.values(s.pend).some(x=>Object.keys(x).length)&&!s.guest.length"));
  L.login = async (p, pw = PW, mine = true) => { await L.go(p, 'login', '#password'); await p.waitForFunction(() => !document.querySelector('#login-msg').dataset.wait); if (!mine) await p.uncheck('#mine'); await p.fill('#password', pw); await p.click('#login-go'); };
  L.text = (p, sel = '#main') => p.evaluate(s => document.querySelector(s)?.innerText ?? '', sel);
  L.setup = async (p, code = CODE, pw = PW) => { await p.evaluate(h => { location.hash = h; }, 'setup-' + code); await p.waitForSelector('#new-password'); await p.fill('#new-password', pw); await p.fill('#new-password2', pw); await p.click('#setup-go'); await p.waitForSelector('[data-act=setup-done]'); };
  /** 在頁內跑一段：f 收到 (模組, 參數) */
  L.run = (p, mod, f, a) => p.evaluate(`(async()=>{const m=await import('./js/${mod}.js'),a=${JSON.stringify(a ?? null)};return (${f})(m,a)})()`);
  L.shot = async (p, name, full = true) => { if (!SHOTS) return; await mkdir(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, name + '.png'), fullPage: full }); };
  /** 中途停了：說明停在哪裏、畫面上是甚麼 */
  L.crash = async e => { L.bad++; console.log('FAIL 中途停了：', String(e.message).slice(0, 600), '\n', (e.stack || '').split('\n').filter(l => /test\/\w/.test(l)).join('\n')); for (const c of b.contexts()) for (const g of c.pages()) console.log('  畫面', g.url(), (await g.locator('#main').innerText().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ')); };
  L.end = async () => { await b.close(); await down(); L.ok('頁面沒有錯誤', !L.errs.length, L.errs); L.ok('後端沒有內部錯誤', !/"kind":"crash"|"internal"/.test(logs), logs.match(/.*(?:crash|internal).*/)?.[0]); console.log(`\n${L.n} 項，${L.bad ? `${L.bad} 項失敗` : '全部通過'}，${((Date.now() - T0) / 1000).toFixed(0)} 秒`); process.exit(L.bad ? 1 : 0); };
  return L;
}
/** 在瀏覽器攔截 /v1/respond：f(body) 傳回物件（JSON）、字串（文字）或 undefined（交給假 OpenAI）；也可傳 {status, error} 之外的 {__error:code} */
export async function brain(L, c, f) {
  const seen = []; await c.route(new RegExp(`:${L.API}/v1/(respond|claude)`), async r => {
    if (r.request().method() !== 'POST') return r.continue(); const b = JSON.parse(r.request().postData()); if (r.request().url().endsWith('/claude')) { b.claude = true; b.text = { format: { name: b.schema ? 'claude' : '' } }; } seen.push(b); let v = await f(b, seen.length); if (v === undefined) return r.continue(); const cors = { 'Access-Control-Allow-Origin': `http://localhost:${L.WEB}`, Vary: 'Origin' };
    if (v?.__error) return r.fulfill({ status: 502, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: { code: v.__error, message: 'x' } }) });
    if (v?.__wait) { await L.wait(v.__wait); v = v.v; } const text = typeof v === 'string' ? v : JSON.stringify(v), msg = { id: 'm', type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text, annotations: [] }] }, ev = x => `data: ${JSON.stringify(x)}\n\n`;
    let s = ''; for (let i = 0; i < text.length; i += 40) s += ev({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text.slice(i, i + 40) });
    await r.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: s + ev({ type: 'response.output_item.done', output_index: 0, item: msg }) + ev({ type: 'response.completed', response: { output: [msg], usage: { input_tokens: 10, output_tokens: 10 } } }) }).catch(() => {});
  }); return seen;
}
export const said = b => { const c = b.input.at(-1).content; return typeof c === 'string' ? c : c.map(x => x.text || '').join('\n'); };
