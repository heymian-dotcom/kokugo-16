import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeRTC } from './fake-rtc.mjs';
// 即時語音課的瀏覽器測試：真的網頁＋真的後端＋假 OpenAI，WebRTC 由網頁內的假物件扮演，測試自己扮老師和學生。不連外、不收費。
//   node test/live-class.mjs        五部分同時跑，約半分鐘
//   node test/live-class.mjs 3      只跑第三部分
// 要先有 Playwright。環境變數：BASE（埠號由這裏起，每部分用三個）、SHOTS（截圖存放的目錄）
const ONLY = +process.argv[2] || 0, PARTS = {};
if (!ONLY) { const ends = await Promise.all([1, 2, 3, 4, 5].map(n => new Promise(ok => { let out = ''; const c = spawn(process.execPath, [fileURLToPath(import.meta.url), String(n)], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }); for (const s of [c.stdout, c.stderr]) s.on('data', d => { out += d; }); c.on('exit', code => { console.log(`— 第 ${n} 部分\n${out}`); ok(code); }); }))); process.exit(ends.some(Boolean) ? 1 : 0); }

const base = (+process.env.BASE || 18810) + (ONLY - 1) * 3, API = base, WEB = base + 1, MOCK = base + 2, HERE = fileURLToPath(new URL('..', import.meta.url)), DIR = join(tmpdir(), 'kokugo-live-' + base), SHOTS = process.env.SHOTS;
const SITE = `http://localhost:${WEB}/kokugo-16/index.html`, PW = 'coral-ferry-lantern-42', wait = ms => new Promise(f => setTimeout(f, ms));
const picture = async (p, name, o) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, name + '.png'), ...o }); } };
const T0 = Date.now(); let bad = 0, n = 0; const ok = (name, c, x = '') => { n++; if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}s ${name}`, c ? '' : typeof x === 'string' ? x : JSON.stringify(x)?.slice(0, 1500)); };
const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; ;) { const v = await f().catch(() => false); if (v) return v; if (Date.now() > end) return false; await wait(60); } };
const mock = (what, v) => fetch(`http://127.0.0.1:${MOCK}/__mock/${what}`, v && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) }).then(r => r.json());
const log = async path => (await mock('log')).filter(l => l.path.startsWith(path));
let back, logs = '';
async function up() {
  rmSync(DIR, { recursive: true, force: true }); const code = randomBytes(32).toString('base64url');
  back = spawn(process.execPath, ['dev.mjs', '--fresh'], { cwd: HERE, env: { ...process.env, PORT: API, WEB_PORT: WEB, MOCK_PORT: MOCK, DEV_DIR: DIR, SETUP_CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; for (const s of [back.stdout, back.stderr]) s.on('data', d => { out += d; logs += d; });
  if (!await until(async () => /設定登入/.test(out) || back.exitCode !== null, 10000) || back.exitCode !== null) throw new Error(out); return code;
}
process.on('exit', () => { back?.kill('SIGKILL'); rmSync(DIR, { recursive: true, force: true }); }); for (const x of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(x, () => process.exit(1));
const playwright = createRequire(join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'x'))('playwright');
const browser = await playwright.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.gstatic.com ~NOTFOUND'] });
const errs = [];
async function open(code, opt = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone', 'camera'], ...opt }), p = await c.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  await c.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`))); await c.addInitScript(fakeRTC);
  const cdp = await c.newCDPSession(p); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await p.goto(SITE + '#room'); await p.waitForFunction(() => !document.querySelector('#boot, #main .think'));
  await p.evaluate(h => { location.hash = h; }, 'setup-' + code); await p.waitForSelector('#new-password'); await p.fill('#new-password', PW); await p.fill('#new-password2', PW); await p.click('#setup-go'); await p.waitForSelector('[data-act=setup-done]'); p.cdp = cdp; return p;
}
const go = async (p, hash, sel = '*') => { await p.evaluate(h => { document.querySelector('#main').firstElementChild?.setAttribute('data-old', ''); location.hash = h; }, hash); await p.waitForFunction(s => !document.querySelector('#main [data-old]') && document.querySelector('#main ' + s), sel); };
const text = (p, sel) => p.evaluate(s => document.querySelector(s)?.innerText ?? '', sel);
/** 下課：未夠時間要按兩下 */
const bye = async p => { await p.click('[data-act="live.end"]'); if ((await text(p, '[data-act="live.end"]')).includes('確定')) await p.click('[data-act="live.end"]'); };
const done = async () => { ok('頁面沒有錯誤', !errs.length, errs); console.log(`\n${n - bad}/${n}`); await browser.close(); back.kill('SIGTERM'); await wait(300); process.exit(bad ? 1 : 0); };

// —— 1 整堂課 ——
PARTS[1] = async () => {
  const p = await open(await up()); const shot = n => picture(p, n), rtc = (f, a) => p.evaluate(`(${f})(window.__rtc,${JSON.stringify(a ?? null)})`);
  await go(p, 'live-e4-gon', '#lv-go'); ok('選課頁', (await text(p, '#main')).includes('即時語音課') && await p.inputValue('#lv-unit') === 'e4-gon'); await picture(p, 'pick', { fullPage: true });
  await p.click('[data-act="live.kind"][data-arg=ondoku]'); ok('音読要選由哪一句讀起', await p.locator('#lv-rng option').count() > 5); await p.click('[data-act="live.kind"][data-arg=jugyo]'); ok('一堂上一個時', await p.locator('#lv-step option').count() > 2);
  await p.click('#lv-go'); ok('接通，進入課室', await until(async () => (await text(p, '#lv-now')).includes('收音中')), await text(p, '#main'));
  const s = (await log('/v1/live/sessions'))[0].body.session; ok('session 設定', s.model === 'gpt-live-1.2' && s.audio.output.voice === 'harema' && s.speech_eagerness === 'low' && s.delegation.responses.model === 'gpt-6.3-astra' && s.delegation.responses.include_input_audio && s.delegation.responses.tools.length === 6 && s.delegation.responses.tools.every(t => t.strict && t.parameters.additionalProperties === false) && s.store === false && s.instructions.includes('ごんぎつね') && s.instructions.includes('兵十') && !('tools' in s), { ...s, instructions: s.instructions.length });
  ok('offer 預先有 video，鏡頭未開', await rtc('r=>r.hadVideo&&r.pc.video.direction==="sendonly"&&r.pc.video.sender.track===null&&!r.tracks.some(t=>t.kind==="video")')); ok('沒有送 session.start', !(await rtc('r=>r.sent.some(e=>e.type==="session.start")')));
  await rtc(`r=>r.say('t','これから、国語の学習を始めましょう。お願いします。')`); await rtc(`r=>r.say('me','お願いします。')`); await rtc(`r=>r.say('t','では、一つ目です。ごんは、どんなきつねですか。一の場面から分かることを言いましょう。')`);
  ok('老師一問，発問就出現', await until(async () => (await text(p, '#lv-q')).includes('どんなきつね'))); ok('字幕是最後一句', (await text(p, '#lv-cap')).includes('分かることを言いましょう')); await shot('class1');
  await rtc(`r=>r.say('me','ええと、いたずらばかりする、一人ぼっちのきつねだと思います。',900)`); 
  let v = await rtc(`r=>r.tool('highlight',{quote:'ごんは、一人ぼっちの小狐で、しだの一ぱいしげった森の中に穴をほって住んでいました。'})`); ok('標出本文', v.ok && await until(() => p.locator('#txt .on').count().then(n => n > 0)), v);
  v = await rtc(`r=>r.tool('highlight',{quote:'ごんはとても悲しくて泣きました。'})`); ok('本文沒有的句子不標，並告訴老師', v.ok === false && v.error.includes('文はない'), v);
  v = await rtc(`r=>r.tool('show_board',{heading:'一・二の場面',items:['一人ぼっちの小ぎつね','いたずらばかり','<img src=x>'],matome:''})`); ok('黑板寫字，HTML 照字面顯示', v.ok && (await text(p, '#lv-board')).includes('一人ぼっちの小ぎつね') && await p.locator('#lv-board img').count() === 0, v); await wait(900); await shot('class2');
  v = await rtc(`r=>r.tool('lookup',{word:'つぐない',reading:''})`); ok('查字典有本文或作品用例', v.entries?.length && (v.本文の用例.length || v.作品の用例.length), v);
  v = await rtc(`r=>r.tool('note_mistake',{k:'助詞',said:'いたずらばかりする',fix:'いたずらばかりしている',what:'持續的習慣要用「している」',ok:false})`); ok('記錯處', v.ok, v);
  v = await rtc(`r=>r.tool('next_question',{n:1,q:'ごんは、どんなきつねですか。',result:'一人でできた',comment:'答到一人ぼっち和いたずら'})`); ok('下一條発問附答案給老師', v.次の発問?.n === 2 && v.次の発問.聞きたいこと, v); ok('畫面換到第二條', (await text(p, '#lv-q')).includes('いたずらをしなけりゃよかった')); await p.click('#lv-q'); ok('按一下看中文', (await text(p, '#lv-q')).length > 60);
  v = await rtc(`r=>r.tool('no_such',{})`); ok('不存在的工具也有回覆', !!v.error);
  const order = await rtc(`r=>r.sent.filter(e=>/^response\\./.test(e.type)).map(e=>e.type)`); ok('每輪先送結果，再 response.create 一次', order.join().replace(/response\.item\.create,response\.create/g, 'x').split(',').every(x => x === 'x'), order);
  await p.click('[data-act="live.cue"][data-arg=hint]'); ok('提示用 instructions.append', await rtc(`r=>r.sent.some(e=>e.type==='session.instructions.append'&&e.delegation_id===null&&e.content.includes('ヒント'))`)); await wait(1700);
  await p.click('[data-act="live.mute"]'); ok('靜音：軌道和上游都關', await rtc(`r=>r.tracks.every(t=>!t.enabled)&&r.sent.at(-1).type==='session.input_audio.mute'`) && (await text(p, '#lv-now')).includes('已靜音')); await p.click('[data-act="live.mute"]'); ok('開咪', await rtc(`r=>r.tracks.every(t=>t.enabled)&&r.sent.at(-1).type==='session.input_audio.unmute'`));
  await p.click('[data-act="live.typing"]'); await p.fill('#lv-in', '後悔している気持ちです'); await p.keyboard.press('Enter'); ok('打字回答', await rtc(`r=>r.sent.at(-1).type==='session.thinking.append'&&r.sent.at(-1).content.includes('後悔している')`)); await p.click('[data-act="live.typing"]');
  await p.click('[data-act="live.cam"]'); ok('開鏡頭：接上直播並告訴老師', await until(() => rtc(`r=>r.pc.video.sender.track?.kind==='video'&&r.sent.some(e=>e.content?.includes('カメラをつけた'))`)) && await p.locator('#lv-cam video').isVisible()); await wait(700); await shot('cam');
  await mock('next', { json: { text: 'ごんは、つぐなの気もちでくりをとどけた。', good: '「くりをとどけた」が正しく書けている。', points: [{ quote: 'つぐなの気もち', fix: 'つぐないの気もち', why: '漏了「い」', k: '漢字寫法' }, { quote: '相片沒有的字', fix: 'x', why: 'y', k: '助詞' }] } });
  await p.click('[data-act="live.snap"]'); ok('影低：best 看相，結果交給老師說', await until(() => rtc(`r=>r.sent.some(e=>e.type==='session.commentary.append'&&e.content.includes('つぐないの気もち')&&!e.content.includes('相片沒有的字'))`))); const im = (await log('/v1/responses')).at(-1).body; ok('相片用原尺寸送', im.input.at(-1).content.some(c => c.type === 'input_image' && c.detail === 'original' && c.image_url.startsWith('data:image/jpeg')) && im.model === 'gpt-6.3-astra'); await until(async () => (await text(p, '#lv-feed')).includes('AI 讀到')); await shot('photo');
  await p.click('[data-act="live.tab"][data-arg=cam]'); await p.click('[data-act="live.cam"]'); ok('關鏡頭：軌道停止', await until(() => rtc(`r=>r.pc.video.sender.track===null&&r.tracks.filter(t=>t.kind==='video').every(t=>t.readyState==='ended')`)));
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); ok('切走：立刻靜音，老師知道', await rtc(`r=>r.tracks.filter(t=>t.kind==='audio').every(t=>!t.enabled)&&r.sent.slice(-2).some(e=>e.type==='session.input_audio.mute')&&r.sent.some(e=>e.content?.includes('画面を離れて'))`)); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); ok('回來：接回', await rtc(`r=>r.tracks.filter(t=>t.kind==='audio').every(t=>t.enabled)&&r.sent.some(e=>e.content?.includes('画面に戻った'))`));
  await p.evaluate(() => { location.hash; document.querySelector('.brand')?.click?.(); }); ok('按到其他連結不會一按就下課', await p.evaluate(() => location.hash) === '#live-e4-gon' && (await text(p, '#toast')).includes('課堂還未完'));
  await p.evaluate(() => history.back()); ok('按返回（或由邊緣滑動）先問，課堂照舊', await until(async () => (await text(p, '#toast')).includes('課堂還未完')) && await p.evaluate(() => location.hash) === '#live-e4-gon' && await p.locator('#lv').count() === 1); await p.evaluate(() => { document.querySelector('#toast').hidden = true; });
  // 矮的手機畫面：本文要看得到，「下課」要按得到；黑板變成分頁
  for (const [w, h] of [[390, 664], [375, 553], [320, 454], [844, 390], [667, 331], [932, 430]]) {
    await p.setViewportSize({ width: w, height: h }); await p.click('[data-act="live.tab"][data-arg=text]'); await wait(120); const m = await p.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), t = r('#lv-text'), e = r('[data-act="live.end"]'); return { text: Math.round(t.height), end: Math.round(e.bottom), wide: document.documentElement.scrollWidth - innerWidth, cover: t.bottom > e.top && t.right > e.left && t.left < e.right }; });
    ok(`${w}×${h}：本文 ${m.text}px，下課在畫面之內`, m.text >= (h < 340 ? 170 : 180) && m.end <= h && m.wide <= 0 && !m.cover, m); await shot(`size-${w}x${h}`);
    await p.click('[data-act="live.tab"][data-arg=board]'); ok(`${w}×${h}：黑板分頁`, await p.locator('#lv-board').isVisible() && !await p.locator('#lv-text').isVisible() && (await p.locator('#lv-board').boundingBox()).height > 150);
  }
  await p.setViewportSize({ width: 390, height: 500 }); await p.click('[data-act="live.tab"][data-arg=text]'); await p.click('[data-act="live.typing"]'); await wait(150); { const m = await p.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); return { text: Math.round(r('#lv-text').height), input: Math.round(r('#lv-in').bottom), end: Math.round(r('[data-act="live.end"]').bottom) }; }); ok('開鍵盤打字：本文、輸入欄、下課都在', m.text >= 180 && m.input <= 500 && m.end <= 500, m); await shot('size-typing'); } await p.click('[data-act="live.typing"]'); await p.setViewportSize({ width: 390, height: 844 });
  // 斷線
  await rtc(`r=>{r.pc.connectionState='failed';r.pc.onconnectionstatechange()}`); ok('斷線：自動重連', await until(async () => (await log('/v1/live/sessions')).filter(l => l.method === 'POST').length === 2 && (await text(p, '#lv-now')).includes('收音中'), 15000), await text(p, '#lv-now'));
  const s2 = (await log('/v1/live/sessions')).filter(l => l.method === 'POST')[1].body.session; ok('重連時交上近段對話，叫老師不用重頭開始', s2.input.some(x => x.role === 'user' && x.content[0].text.includes('一人ぼっちのきつね')) && s2.input.some(x => x.role === 'assistant' && x.content[0].type === 'output_text') && s2.input.at(-1).content[0].text.includes('つながり直した') && s2.input.at(-1).content[0].text.includes('一人ぼっちの小ぎつね'), s2.input); ok('舊的一節有報結束', (await log('/v1/live')).length && await rtc('r=>r.closed>=1'));
  await p.setViewportSize({width:1200,height:800}); await wait(300); await shot('desk'); await p.setViewportSize({width:390,height:844}); await rtc(`r=>{r.gap(500);r.say('t','お待たせしました。続けましょう。')}`);
  v = await rtc(`r=>r.tool('show_board',{heading:'',items:[],matome:'思いは通じた。しかし、おそかった。'})`); ok('まとめ', (await text(p, '#lv-board')).includes('おそかった')); await rtc(`r=>r.say('me','思いが通じたけど、遅かったという話だと分かりました。')`); await rtc(`r=>r.say('t','これで、国語の授業を終わります。ありがとうございました。')`);
  await mock('next', { json: { sum: '總評', good: [{ quote: '一人ぼっちのきつねだと思います', why: '用了本文的詞' }, { quote: '我沒有說過', why: 'x' }], fixes: [{ said: '遅かったという話だと分かりました', better: '遅すぎたという話だと分かりました', why: '「過度」用「すぎる」', k: '語域' }, { said: '捏造的一句', better: 'x', why: 'y', k: '助詞' }], words: ['つぐない', '加助', '栗', '一人ぼっち', 'ぴんぽろ'].map(w => ({ w, r: w === '栗' ? 'りつ' : w === '一人ぼっち' ? 'ひとりぼっち' : w === '加助' ? 'かすけ' : w, zh: '意思', why: '課文關鍵詞' })), next: { from: '第二場面', ja: 'つぎは、くりを とどける場面を読みましょう。', redo: '', tasks: ['讀三次「ごん、お前だったのか」'] }, comment: '根拠を言えましたね。' } });
  await mock('next', { json: { sum: '總評二', good: [{ quote: '一人ぼっちのきつねだと思います', why: '用了本文的詞' }, { quote: '我沒有說過', why: 'x' }], fixes: [{ said: '遅かったという話だと分かりました', better: '遅すぎたという話だと分かりました', why: '「過度」用「すぎる」', k: '語域' }, { said: '捏造的一句', better: 'x', why: 'y', k: '助詞' }], words: ['つぐない', '加助', '栗', '一人ぼっち', 'ぴんぽろ'].map(w => ({ w, r: w === '栗' ? 'りつ' : w === '一人ぼっち' ? 'ひとりぼっち' : w === '加助' ? 'かすけ' : w, zh: '意思', why: '課文關鍵詞' })), next: { from: '第二場面', ja: 'つぎは、くりを とどける場面を読みましょう。', redo: '', tasks: ['讀三次「ごん、お前だったのか」'] }, comment: '根拠を言えましたね。' } });
  v = await rtc(`r=>r.tool('end_class',{reason:'あいさつが済んだ'})`); ok('老師下課：等說完再掛線', v.ok); await wait(1200); ok('未說完不會馬上斷', await p.locator('#lv').count() === 1);
  ok('出現課堂記錄', await until(async () => (await text(p, '#main')).includes('帶走的詞'), 20000), await text(p, '#main')); ok('咪、鏡頭全部關掉', await rtc(`r=>r.tracks.every(t=>t.readyState==='ended')&&r.sent.some(e=>e.type==='session.close')`)); ok('網址是記錄頁', (await p.evaluate(() => location.hash)).startsWith('#live-log-'));
  const T = await text(p, '#main'); ok('捏造的原話不會出現', !T.includes('捏造') && !T.includes('我沒有說過') && T.includes('遅すぎた')); ok('讀音以字典為準，字典沒有的標明', T.includes('くり') && !T.includes('りつ') && T.includes('字典未收'), T.slice(0, 900)); ok('課上沒有出現過的詞不列', !T.includes('ぴんぽろ') && T.includes('加助')); await picture(p, 'report', { fullPage: true });
  const D = await p.evaluate(async () => { const c = await import('./js/cloud.js'); return { L: await c.listDocs('ai/'), }; }); const rec = D.L.find(x => x.path.startsWith('ai/live-')).data, kt = D.L.filter(x => x.path.startsWith('ai/karte-')); ok('存檔齊全', rec.unit === 'e4-gon' && rec.turns.length > 6 && rec.rep && rec.asked[0].n === 1 && rec.board.sum && rec.media.length === 1 && rec.usd > 0 && rec.secs > 0, rec); ok('病歷記下', kt.length === 1 && Object.values(kt[0].data.p).length >= 3 && Object.values(kt[0].data.p).every(x => x.s === 'live'), kt);
  ok('用量記到這一堂', (await p.evaluate(async () => (await (await import('./js/cloud.js')).api('/v1/usage')).tasks)).live > 0);
  await p.click('text=上下一堂課'); await p.waitForSelector('#lv-go'); ok('下一堂自動去到第二個時，並記得上次', await p.inputValue('#lv-step') === '1' && (await text(p, '#main')).includes('第二場面') && (await text(p, '#main')).includes('上過的課'));
};

// —— 2 接不通、離開、各課型 ——
PARTS[2] = async () => {
  const p = await open(await up()); const shot = (n, o) => picture(p, n, o), rtc = (f, a) => p.evaluate(`(${f})(window.__rtc,${JSON.stringify(a ?? null)})`);
  const sess = async () => (await log('/v1/live/sessions')).filter(l => l.method === 'POST'), docs = () => p.evaluate(async () => (await (await import('./js/cloud.js')).listDocs('ai/live-'))), on = () => until(async () => (await text(p, '#lv-now')).includes('收音中')), off = () => rtc(`r=>r.tracks.every(t=>t.readyState==='ended')`), usage = () => p.evaluate(async () => (await (await import('./js/cloud.js')).api('/v1/usage')).usd);
  const free = async () => until(async () => { const r = await p.evaluate(async () => { try { await (await import('./js/cloud.js')).api('/v1/live/zzz/beat', { body: {} }); } catch (e) { return e.code; } }); return r === 'not_found'; });
  // 咪被拒
  await go(p, 'live-e4-gon', '#lv-go'); await rtc('r=>{r.deny=true}'); await p.click('#lv-go'); ok('不准用咪：回到選課頁並說明', await until(async () => (await text(p, '[role=alert]')).includes('沒有使用咪高峰的權限')) && !(await sess()).length); await rtc('r=>{r.deny=false}');
  // 上游錯誤
  await mock('next', { path: '/v1/live/sessions', status: 403, json: { error: { message: 'x', code: 'unsupported_country_region_territory', type: 'x' } } }); await p.click('#lv-go'); ok('地區不受支援：說明原因，咪已關', await until(async () => (await text(p, '[role=alert]')).includes('地區')) && await off(), await text(p, '#main'));
  // 帳戶用不到加速通道：退回普通通道，照常開課
  { const k = (await sess()).length; await mock('next', { path: '/v1/live/sessions', status: 400, json: { error: { message: 'x', code: 'invalid_value', type: 'invalid_request_error', param: 'session.delegation.responses.service_tier' } } }); await p.click('#lv-go'); const r = await on(), D = (await sess()).slice(k).map(x => x.body.session.delegation.responses); ok('用不到加速通道就退回普通通道，強度仍是 xhigh', r && D.length === 2 && D[0].service_tier === 'priority' && !('service_tier' in D[1]) && D.every(d => d.reasoning.effort === 'xhigh'), D.map(d => [d.service_tier, d.reasoning])); await bye(p); await until(() => p.locator('#lv-go, a[href="#live"]').count()); await free(); if (!await p.locator('#lv-go').count()) await go(p, 'live-e4-gon', '#lv-go'); }
  // 1.2 沒有權限就用 1.1，不分享鏡頭
  await p.evaluate(async () => { const L = await (await import('./js/oai.js')).models(); }); await mock('next', { path: '/v1/live/sessions', status: 404, json: { error: { message: 'no', code: 'model_not_found', type: 'invalid_request_error' } } }); await p.click('#lv-go'); ok('gpt-live-1.2 用不到就換 1.1', await on() && (await sess()).at(-1).body.session.model === 'gpt-live-1.1', (await sess()).map(x => x.body.session.model));
  await p.click('[data-act="live.cam"]'); await p.waitForSelector('#lv-cam video'); ok('1.1 不直播鏡頭，仍可影低', await rtc('r=>r.pc.video.sender.track===null') && (await text(p, '#lv-cam')).includes('才會送出一張相'));
  // 未說話就下課：不存檔
  await bye(p); ok('沒有說過話就不存檔', await until(async () => (await text(p, '#main')).includes('沒有收到你的聲音')) && !(await docs()).length && await off()); await free();
  // 上課中離開頁面
  await p.click('#lv-go'); await on(); await rtc(`r=>r.say('t','はじめましょう。')`); await rtc(`r=>r.say('me','お願いします。今日はごんぎつねを読みます。')`); await p.evaluate(() => { location.hash = 'dict'; }); ok('離開頁面：咪馬上關', await off() && !(await p.evaluate(() => document.body.classList.contains('in-class')))); ok('離開也有報結束，逐字稿照存', await until(async () => (await docs()).length === 1, 12000) && (await docs())[0].data.why === 'leave' && !(await docs())[0].data.rep); await free();
  const id = (await docs())[0].path.slice(8); await go(p, 'live-log-' + id, 'h1'); ok('之後可以補寫報告', (await text(p, '#main')).includes('請老師寫課堂報告')); await p.click('[data-act="live.report"]'); ok('補寫成功', await until(async () => (await text(p, '#main')).includes('下次由哪裏開始'), 15000));
  // 說完就離開，馬上再開一堂：等上一堂收拾好
  await go(p, 'live-j1-taketori', '#lv-go'); await p.click('[data-act="live.kind"][data-arg=ondoku]'); await p.click('#lv-go'); await on(); await rtc(`r=>{r.secs=3}`); await p.evaluate(() => { location.hash = 'live-e2-shugo'; }); await p.waitForSelector('#lv-go'); await p.click('[data-act="live.kind"][data-arg=jugyo]'); await p.click('#lv-go'); ok('緊接着開下一堂不會相撞', await on(), await text(p, '#main')); let s = (await sess()).at(-1).body.session; ok('講義課的教案', s.instructions.includes('言葉のきまりの扱い') && s.instructions.includes('主語')); await shot('lesson');
  // 老師在說話途中 content 結束
  await rtc(`r=>r.say('me','はい、よろしくお願いします。主語を探します。')`); await rtc(`r=>r.dc.hear({type:'session.closed',reason:'content',usage:{seconds:5}})`); ok('上游中止：存檔並說明', await until(async () => (await text(p, '#main')).includes('OpenAI 中止了'), 15000) && await off()); await free();
  // 各課型的 session
  for (const [u, k, want] of [['u4-koto', 'shimon', ['主査', '講評']], ['h1-rashomon', 'hanashiai', ['健太', '美咲']], ['j1-taketori', 'ondoku', ['追い読み|手本を読む', '読み：今は昔']], ['u3-keigo', 'jugyo', ['著作権', '読み終えた']], ['e1-ninen', 'jugyo', ['書くことの扱い', '赤ちゃん言葉']]]) {
    await go(p, `live-${u}--${k}`, '#lv-go'); if (k === 'shimon') await p.fill('#lv-topic', '題目：決めない語り'); await p.click('#lv-go'); const good = await on(); s = (await sess()).at(-1).body.session; ok(`${u} ${k}`, good && want.every(w => new RegExp(w).test(s.instructions)) && (k !== 'shimon' || s.instructions.includes('決めない語り')), s.instructions.slice(0, 200)); await shot('t-' + k + '-' + u);
    if (k === 'shimon') ok('口試沒有提示鍵，也不顯示発問', await p.locator('[data-arg=hint]').count() === 0 && !(await p.locator('#lv-q').isVisible())); if (u === 'u3-keigo') ok('沒有原文的課有說明', (await text(p, '#lv-text')).includes('沒有原文')); await bye(p); await until(async () => await p.locator('#lv-go').count() === 1, 12000); await free();
  }
  await go(p, 'live', '#lv-go'); await p.click('[data-act="live.kind"][data-arg=free]'); await p.selectOption('#lv-year', ''); await p.waitForFunction(() => !document.querySelector('#lv-unit')); await p.fill('#lv-topic', '明日の報告の練習'); await p.click('#lv-go'); ok('自由對話不用選課', await on() && (await sess()).at(-1).body.session.instructions.includes('明日の報告')); await shot('free'); await p.click('[data-act="live.sub"]'); await rtc(`r=>r.say('t','今日はどんな一日でしたか。')`); await shot('nosub'); ok('字幕關了之後模糊，按一下才看', await p.evaluate(() => getComputedStyle(document.querySelector('.chat .cl')).filter !== 'none')); await p.click('.chat .cl'); ok('按一下看到', await p.evaluate(() => getComputedStyle(document.querySelector('.chat .cl')).filter === 'none'));
  // 登出
  await rtc(`r=>r.say('me','今日は会議がありました。')`); await p.evaluate(async () => { (await import('./js/cloud.js')).logout(); }); ok('登出：咪關掉，叫上游停', await until(async () => await off() && await rtc(`r=>r.sent.at(-1).type==='session.close'`))); await wait(500); ok('自己登出不留逐字稿在裝置', await p.evaluate(() => localStorage.getItem('kokugo16.livelog')) === null && (await text(p, '#main')).includes('只有網站擁有者'));
};

// —— 3 沉默、額度、時限、失聯 ——
PARTS[3] = async () => {
  const p = await open(await up()); const shot = (n, o) => picture(p, n, o), rtc = (f, a) => p.evaluate(`(${f})(window.__rtc,${JSON.stringify(a ?? null)})`);
  const docs = () => p.evaluate(async () => (await (await import('./js/cloud.js')).listDocs('ai/live-'))), on = () => until(async () => (await text(p, '#lv-now')).includes('收音中')), off = () => rtc(`r=>r.tracks.every(t=>t.readyState==='ended')`), said = t => rtc(`(r,t)=>r.sent.some(e=>e.content?.includes(t))`, t), n = t => rtc(`(r,t)=>r.sent.filter(e=>e.content?.includes(t)).length`, t), beats = async () => nb; let nb = 0; p.on('request', r => { if (r.url().endsWith('/beat') && r.method() === 'POST') nb++; });
  const run = async s => { for (; s > 0; s -= 5) { await p.clock.runFor(Math.min(5, s) * 1000); await wait(6); } };
  await go(p, 'live-e4-gon', '#lv-go'); await p.clock.install({ time: new Date() });
  const start = async () => { const c = p.click('#lv-go'); for (let i = 0; i < 40; i++) { await p.clock.runFor(100); await wait(15); if ((await text(p, '#lv-now')).includes('收音中')) break; } await c; return (await text(p, '#lv-now')).includes('收音中'); };
  const spin = async (f, k = 80) => { for (let i = 0; i < k; i++) { if (await f().catch(() => false)) return true; await p.clock.runFor(250); await wait(20); } return false; };
  await p.clock.pauseAt(new Date(Date.now() + 1000)); ok('接通', await start());
  // 老師用最高強度慢慢想：六分鐘也不催、不下課、不扣課時
  await rtc(`r=>r.say('me','いたずらが好きだからです。')`); const clk = async () => { const [m, s] = (await text(p, '#lv-t')).match(/\d+/g).map(Number); return m * 60 + s; }; await run(3); const t1 = await clk(); await rtc(`r=>r.dc.hear({type:'session.delegation.created',delegation_id:'slow'})`); await run(360);
  ok('老師在想：畫面顯示秒數', /老師在想（3[56]\d 秒）/.test(await text(p, '#lv-now')), await text(p, '#lv-now')); ok('想的時候不催學生，也不提早下課', !await said('沈黙が続いて') && !(await text(p, '#lv-bar')).includes('還在嗎') && await p.locator('#lv-now').count() === 1); ok('想的時間不算入課時', t1 - await clk() < 12, [t1, await clk()]);
  await rtc(`r=>r.say('t','ごんは、どんなきつねですか。')`); await run(30); ok('三十秒內不出聲', !await said('沈黙が続いて')); await run(15); ok('四十秒後只催一次', await n('ゆっくりで大丈夫') === 1); await run(45); ok('再等一輪才問要不要提示', await n('ヒントを出しましょうか') === 1); await run(60); ok('之後不再出聲', await n('沈黙が続いて') === 2); ok('有定時報到，附鏡頭秒數', await beats() >= 2);
  await p.click('[data-act="live.cue"][data-arg=hold]'); await run(3); await run(90); ok('按「等一等」多等兩分鐘', await n('沈黙が続いて') === 2 && await said('等一等'));
  await rtc(`r=>r.say('me','一人ぼっちで、いたずらが好きなきつねです。')`); await rtc(`r=>r.say('t','どこから分かりましたか。')`); await run(50); ok('學生開過口之後重新計', await n('ゆっくりで大丈夫') === 2);
  await run(200); ok('太久沒有人說話先提醒', (await text(p, '#lv-bar')).includes('還在嗎')); await run(130); ok('再沒有人就自動下課，咪關掉', await spin(async () => (await text(p, '#main')).includes('太久沒有人說話')) && await off(), await text(p, '#main'));
  // 後端說沒有時間了
  await go(p, 'live-e4-gon', '#lv-go').catch(() => {}); await spin(async () => await p.locator('#lv-go').count()); ok('第二堂', await start()); await rtc(`r=>r.say('me','お願いします。')`); await p.route('**/beat', r => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{"left":100}' })); await run(46); ok('額度快用完：提醒並叫老師收尾', await spin(async () => (await text(p, '#lv-bar')).includes('快到上限')) && await said('あと2分')); await p.unroute('**/beat'); await p.route('**/beat', r => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{"left":0}' })); await run(46); ok('到上限就下課', await spin(async () => (await text(p, '#main')).includes('到了你設定的上限')) && await off(), await text(p, '#main')); await p.unroute('**/beat');
  // 後端失聯
  await go(p, 'live-e4-gon', '#lv-go').catch(() => {}); await spin(async () => await p.locator('#lv-go').count()); ok('第三堂', await start()); await rtc(`r=>r.say('me','お願いします。')`); await p.route('**/v1/live/**', r => r.abort()); for (let i = 0; i < 4; i++) { await rtc(`r=>r.say('me','続けます。')`); await run(46); } ok('後端失聯兩分半：自己結束', await spin(async () => (await text(p, '#main')).includes('連不到後端計時')) && await off(), await text(p, '#main')); ok('留着編號，下次補報', !!(await p.evaluate(() => localStorage.getItem('kokugo16.livenow')))); await p.unroute('**/v1/live/**');
  await run(120); await p.evaluate(() => { location.hash = 'room'; }); await wait(100); await go(p, 'live-e4-gon', '#lv-go').catch(() => {}); ok('再打開就補報結束', await spin(async () => !(await p.evaluate(() => localStorage.getItem('kokugo16.livenow')))));
  // 切走太久（系統凍結計時器）
  await spin(async () => await p.locator('#lv-go').count()); ok('第四堂', await start(), await text(p, '#main')); await rtc(`r=>r.say('me','お願いします。')`); const hide = v => p.evaluate(v => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, v); await hide(true); await p.clock.setSystemTime(new Date(Date.now() + 40 * 60000)); await hide(false); ok('切走太久：回來時已下課', await spin(async () => (await text(p, '#main')).includes('離開畫面超過兩分鐘')) && await off(), await text(p, '#main'));
  // 上到時限
  await go(p, 'live-e4-gon', '#lv-go').catch(() => {}); await spin(async () => await p.locator('#lv-go').count()); await p.selectOption('#lv-mins', '15'); ok('第五堂', await start()); for (let i = 0; i < 16; i++) { if (i * 60 < 15 * 60 + 40) { await rtc(`r=>r.say('t','つぎの問いです。')`); await rtc(`r=>r.say('me','はい。こう思います。')`); } await run(58); } ok('臨完結前提醒老師兩次', await said('あと5分') && await said('あと2分')); await run(95); ok('超時就收尾並下課', await said('時間になった') && await spin(async () => await p.locator('#lv').count() === 0) && await off());
};

// —— 4 重新整理、相撞、來電、重連 ——
PARTS[4] = async () => {
  const p = await open(await up(), { colorScheme: 'dark' }); const shot = (n, o) => picture(p, n, o), rtc = (f, a) => p.evaluate(`(${f})(window.__rtc,${JSON.stringify(a ?? null)})`);
  const sess = async () => (await log('/v1/live/sessions')).filter(l => l.method === 'POST'), docs = () => p.evaluate(async () => (await (await import('./js/cloud.js')).listDocs('ai/live-'))), on = () => until(async () => (await text(p, '#lv-now')).includes('收音中')), off = () => rtc(`r=>r.tracks.every(t=>t.readyState==='ended')`), api = (path, body) => p.evaluate(async ([a, b]) => { try { return await (await import('./js/cloud.js')).api(a, b && { body: b }); } catch (e) { return { code: e.code, id: e.id }; } }, [path, body]);
  // 上課途中重新整理
  await go(p, 'live-h2-sangetsu', '#lv-go'); await p.click('#lv-go'); ok('接通', await on()); await rtc(`r=>r.say('t','では、始めます。')`); await rtc(`r=>r.say('me','李徴が虎になった理由を、臆病な自尊心から考えたいと思います。')`); await wait(300); await shot('dark'); p.on('dialog', d => d.accept()); await p.reload(); await p.waitForSelector('#lv-go'); ok('重新整理：報了結束', await until(async () => (await log('/v1/live')).some(l => l.method === 'WS'))); 
  ok('剩下的逐字稿可以救回', (await text(p, '#main')).includes('未下課就關掉了')); await p.click('[data-act="live.rescue"]'); ok('整理成記錄並寫報告', await until(async () => (await text(p, '#main')).includes('下次由哪裏開始'), 15000) && (await docs()).length === 1 && (await docs())[0].data.why === 'crash', await text(p, '#main')); await shot('dark-report', { fullPage: true }); ok('本機那份已清走', !(await p.evaluate(() => localStorage.getItem('kokugo16.livelog'))));
  await until(async () => (await api('/v1/usage')).tasks?.live > 0); 
  // 另一部裝置正在上課
  const sdp = 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'; let other = await api('/v1/live', { sdp, session: { model: 'gpt-live-1.2' } }); ok('（另一部裝置開了一節）', !!other.id, other);
  await go(p, 'live-h2-sangetsu', '#lv-go'); await p.click('#lv-go'); ok('相撞：說明並讓人選擇', await until(async () => (await text(p, '[role=alert]')).includes('同一時間只可以上一堂')) && await p.locator('[data-act="live.force"]').count() === 1 && await off()); const n = (await sess()).length; await shot('conflict');
  const c = await api('/v1/live', { sdp, session: { model: 'gpt-live-1.2' } }); console.log('conflict 帶 id？', c); if (!c.id) await p.evaluate(id => localStorage.setItem('kokugo16.livenow', JSON.stringify({ id, at: Date.now() })), other.id);
  await p.click('[data-act="live.force"]'); ok('結束那一堂，在這裏上', await on() && (await sess()).length === n + 1, await text(p, '#main')); 
  // 咪被電話佔用、被收回
  await rtc(`r=>{const t=r.tracks.filter(t=>t.kind==='audio').pop();t.onmute();}`); ok('來電：說明並叫老師等', (await text(p, '#lv-bar')).includes('被電話') && await rtc(`r=>r.sent.some(e=>e.content?.includes('画面を離れて'))`)); await rtc(`r=>{const t=r.tracks.filter(t=>t.kind==='audio').pop();t.onunmute();}`); ok('掛線後接回', !(await text(p, '#lv-bar')).includes('被電話')); await rtc(`r=>{const t=r.tracks.filter(t=>t.kind==='audio').pop();t.onended();}`); await p.click('[data-act="live.remic"]'); ok('咪被收回：按一下重新接上', await until(async () => !(await text(p, '#lv-bar')).includes('咪高峰斷了')) && await rtc(`r=>{const a=r.tracks.filter(t=>t.kind==='audio');return a.length>=2&&r.pc.senders[0].track===a[a.length-1]&&a[a.length-1].readyState==='live'}`)); 
  // 重畫（設定同步過來）不影響課堂
  await rtc(`r=>r.say('t','李徴は、なぜ虎になったと言っていますか。')`); await p.click('[data-act=vert]'); ok('改橫排：課堂照舊', (await text(p, '#lv-cap')).includes('なぜ虎に') && await p.locator('#txt.h').count() === 1 && await rtc(`r=>r.tracks.some(t=>t.readyState==='live')`)); await wait(200); await shot('horiz');
  // 第二次斷線
  for (let i = 0; i < 2; i++) { await rtc(`r=>{r.pc.connectionState='failed';r.pc.onconnectionstatechange()}`); if (!i) ok('第一次重連', await until(async () => (await sess()).length === n + 2 && (await text(p, '#lv-now')).includes('收音中'), 12000)); } ok('第二次斷線就下課，不會無限重連', await until(async () => (await text(p, '#main')).includes('斷線後接不回') || await p.locator('#lv').count() === 0, 12000) && await off());
};

// —— 5 真的 WebRTC ——
PARTS[5] = async () => {
  const p = await open(await up(), {}); 
  await go(p, 'live-e4-gon', '#lv-go');
  // 真的 RTCPeerConnection：檢查 offer 和 answer 接得上（沒有對方，所以二十秒後逾時）
  const q = await p.context().newPage(); q.on('pageerror', e => console.log('ERR', e.message)); 
  await q.goto(p.url().split('#')[0] + '#live-e4-gon'); await q.evaluate(() => {}); 
  const real = await q.evaluate(async () => { const R = window.__Real; window.RTCPeerConnection = function (...a) { const c = new R(...a); window.__real = c; return c; }; const { LiveLink } = await import('./js/live-link.js'); const states = []; const k = new LiveLink({ tool() {}, on: { state: s => states.push(s) }, make: ({ model, brain }) => ({ model, instructions: 'x', delegation: { type: 'responses', responses: { model: brain } } }) }); let code = ''; const t = setTimeout(() => {}, 0); try { const s = k.start(); await new Promise(f => setTimeout(f, 6000)); const c = window.__real, sdp = c.localDescription?.sdp || ''; const info = { sig: c.signalingState, dir: c.getTransceivers().map(t => t.mid + t.currentDirection), h264: /H264/.test(sdp), video: /m=video/.test(sdp), app: /m=application/.test(sdp), cand: /a=candidate/.test(sdp) }; await s.catch(e => { code = e.code; }); return { states, code, info, over: (await k.end()).why }; } catch (e) { return { states, err: String(e) }; } });
  console.log(JSON.stringify(real)); ok('真的 WebRTC：offer 有聲音、H.264、data channel，answer 收得下，逾時會收拾', real.code === 'timeout' && real.info.sig === 'stable' && real.info.video && real.info.app && real.info.h264 && real.info.dir.some(d => d.includes('sendonly')), real);
};

try { await PARTS[ONLY](); } catch (e) { bad++; console.log('FAIL', e.stack); }
await done();
