import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { brain, lab, said } from './lab.mjs';
// 第二位老師 Claude 在網頁上的行為：真的網頁＋真的後端＋假 OpenAI＋假 Anthropic。不連外、不收費。
//   node test/claude-web.mjs            全部，各開一個程序同時跑，約半分鐘
//   node test/claude-web.mjs taidan     只跑一部分：ask taidan judge aitest off。環境變數：BASE（每部分用三個埠）、SHOTS
const Q1 = 'ある日の暮方の事である。', TID = 'rashomon';
const PARTS = {
  async ask(L) { // 問老師：揀邊位答
    const { ok, until } = L, p = await L.device(); await L.setup(p); const seen = await brain(L, p.context(), b => b.claude && said(b).includes('壞') ? { __error: 'upstream_quota' } : undefined);
    await L.go(p, 'u-h1-rashomon--class', '#ask'); ok('接上了才有得選，預設兩位都問', await until(async () => await p.locator('[data-act=ask-who]').count() === 3 && await p.locator('[data-act=ask-who][aria-pressed=true]').innerText() === '兩位各自答'), await L.text(p));
    const say = async t => { const n = await p.locator('#chat > .cl').count(); await p.fill('#ask', t); await p.click('[data-act=ask]'); return until(async () => await p.locator('#chat > .cl').count() > n && !await p.locator('#chat > [id^=ask-live]').count(), 15000); };
    ok('答完', await say('下人は何歳ですか')); const who = () => p.locator('#chat .who').allInnerTexts(); ok('各自一個回答，寫明是誰', (await who()).join() === 'GPT,Claude', await who()); await L.shot(p, 'ask-both');
    const first = seen.slice(); ok('一個給 GPT，一個給 Claude，最高強度', first.filter(b => b.claude && b.effort === 'max').length === 1 && first.filter(b => !b.claude).length === 1, first.map(b => [b.claude, b.effort]));
    ok('整串只存一次，記下是誰說的', await until(async () => { const d = await L.docs('ai/talk-'); return d.length === 1 && d[0].data.turns.map(t => t.who || '').join() === ',gpt,claude'; }), await L.docs('ai/talk-'));
    seen.length = 0; await say('もう少し詳しく'); const c = JSON.stringify(seen.find(b => b.claude).input), g = JSON.stringify(seen.find(b => !b.claude).input); ok('追問時分得清哪句是對方說的', c.includes('另一位老師 GPT 的回答') && !c.includes('另一位老師 Claude') && g.includes('另一位老師 Claude 的回答'), [c, g]); ok('仍然是同一份記錄', (await L.docs('ai/talk-')).length === 1);
    seen.length = 0; await say('壞'); let t = await L.text(p); ok('一位失敗，另一位的回答照留，並說明原因', /Claude 這次未能回答/.test(t) && /餘額用完/.test(t) && (await who()).length === 5, t.slice(-600)); ok('沒有暗中用 GPT 代替 Claude', seen.filter(b => !b.claude).length === 1);
    await p.click('[data-act=ask-who][data-arg=claude]'); seen.length = 0; await say('Claude だけに'); ok('只問 Claude', seen.length === 1 && seen[0].claude && (await who()).at(-1) === 'Claude');
    await p.reload(); await L.go(p, 'u-h1-rashomon--class', '#ask'); ok('記住選擇', await until(async () => await p.locator('[data-act=ask-who][data-arg=claude][aria-pressed=true]').count() === 1)); await p.click('[data-act=ask-who][data-arg=gpt]'); await say('GPT だけに'); ok('只問 GPT', await until(async () => (await p.locator('#chat > .cl').count()) >= 1));
    await L.go(p, 'seidoku', 'h1'); await p.click('#main a[href^="#seidoku-c-"] >> nth=0'); await p.waitForSelector('.chat'); ok('翻看記錄也看到是誰', (await L.text(p, '.chat')).includes('Claude') || await p.locator('.chat .cl').count() > 0); await L.end();
  },
  async taidan(L) {
    const { ok, until, wait } = L, p = await L.device(); await L.setup(p); const parts = await L.run(p, 'works', `async(m,a)=>(await m.works()).by.get(a).parts.map(p=>p.filter(Boolean))`, TID), text = parts.flat(), pick = i => [...text.filter(x => x.length > 30)[i]].slice(0, 24).join(''); let badOnce = true, fail = '', slow = 0;
    const seen = await brain(L, p.context(), async b => {
      const me = b.claude ? 'C' : 'G', want = JSON.stringify(b.schema || b.text.format.schema), t = said(b); if (slow) await wait(slow);
      if (want.includes('"thesis"')) { if (!b.claude && fail === 'read') return { __error: 'upstream_error' }; const bad = b.claude && badOnce; if (bad) badOnce = false; return { thesis: me + 'の読みです。', zh: me + ' 的讀法', points: [0, 1, 2].map(i => ({ quote: bad && i === 1 ? '本文にはない文をここに書きました。' : pick(i + (b.claude ? 3 : 0)), ja: me + 'の説明' + i, zh: '說明' })), weak: me + ' 的弱處' }; }
      if (want.includes('"attack"')) return { accept: me + 'は認めます。', attack: me + 'は反論します。', quote: pick(6), zh: '中文', now: me + 'の結論。', now_zh: '結論', ask: me + ' 的問題？' };
      if (want.includes('"fix"')) return { ja: me + 'の返事' + t.length, zh: '回應', quote: pick(7), fix: '' };
    });
    await L.go(p, 'ai', 'h1'); ok('職員室有入口', await p.locator('a[href^="#taidan"]').count() === 1); await L.go(p, 'taidan', '#td-l'); await L.shot(p, 'taidan-home'); await p.fill('#td-f', '羅生門'); ok('可以找作品', await until(async () => await p.locator('#td-l a').count() === 1)); await p.click('#td-l a');
    await p.waitForSelector('#td-q'); await L.shot(p, 'taidan-setup'); await p.click('[data-act="taidan.start"]'); ok('沒有題目不開始', await L.toast(p, '題目') && !seen.length); await p.click('[data-act="taidan.q"][data-arg="2"]'); ok('選了的題目可以再改', /結末/.test(await p.inputValue('#td-q'))); await p.click('[data-act="taidan.start"]');
    ok('讀法、反駁都做好', await until(async () => await p.locator('#td-a').count() === 1, 20000), await L.text(p)); let t = await L.text(p); await L.shot(p, 'taidan-done'); ok('兩邊都有，分得清', t.includes('Gの読みです') && t.includes('Cの読みです') && t.includes('Gは反論') && t.includes('Cは反論') && t.includes('C 的問題'), t);
    const reads = seen.filter(b => JSON.stringify(b).includes('"thesis"') && !JSON.stringify(b).includes('對方的讀法')); ok('第一輪各讀全文，互不知道對方', reads.filter(b => !b.claude).length === 1 && reads.filter(b => b.claude).length === 2 && reads.every(b => JSON.stringify(b).includes(text.at(-1).slice(0, 12)) && !/[GC]の読み/.test(JSON.stringify(b.claude ? b.input.slice(0, 1) : b.input))), reads.length);
    ok('造假的引文要更正，更正後全部核對到', await p.locator('.cite.bad').count() === 0 && await p.locator('a.cite').count() === 8, await p.locator('a.cite').count()); ok('Claude 用最高強度', seen.filter(b => b.claude).every(b => b.effort === 'max'));
    await p.fill('#td-a', '短い'); await p.click('[data-act="taidan.judge"]'); ok('太短不送', await L.toast(p, '判斷')); await p.fill('#td-a', '私はCの読みに賛成します。下人は変わったからです。'); await p.click('[data-act="taidan.judge"]'); ok('兩位回應我的判斷', await until(async () => /Gの返事/.test(await L.text(p)) && /Cの返事/.test(await L.text(p)), 10000)); ok('可以再回應', await until(async () => await p.locator('#td-a').count() === 1 && await p.inputValue('#td-a') === ''));
    const url = await p.evaluate(() => location.hash); await p.reload(); await p.waitForSelector('.td'); t = await L.text(p); ok('重開仍在', /#taidan-open-/.test(url) && t.includes('Cの返事') && t.includes('賛成します')); await L.shot(p, 'taidan-end');
    // 一位失敗：做好的一份留着，只重做欠的；離開這一頁照樣做
    fail = 'read'; await L.go(p, 'taidan-' + TID, '#td-q'); await p.fill('#td-q', '下人の行方は？'); await p.click('[data-act="taidan.start"]'); ok('失敗時說明，做好的留着', await until(async () => await p.locator('[role=alert]').count() === 1 && (await L.text(p)).includes('Cの読みです'), 15000), await L.text(p)); fail = ''; seen.length = 0; slow = 700; await p.click('[data-act="taidan.on"]'); await wait(200); await L.go(p, 'dict'); ok('離開了照樣做，做好會通知', await L.toast(p, '輪到你判斷'), await L.text(p, '#toast')); ok('只重做欠的一份', seen.length === 3 && !seen[0].claude, seen.map(b => !!b.claude)); await p.click('#toast button, #toast a'); ok('通知可以帶你回去', await until(async () => await p.locator('#td-a').count() === 1)); slow = 0;
    await L.go(p, 'taidan', '#td-l'); ok('列出兩場', await until(async () => await p.locator('a[href^="#taidan-open-"]').count() === 2)); for (let i = 0; i < 2; i++) await p.click('[data-act="taidan.del"] >> nth=0'); ok('可以刪除', await until(async () => (await L.docs('ai/taidan-')).length === 1)); ok('手機上不會左右溢出', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const w = await L.b.newContext({ viewport: { width: 1280, height: 900 } }); await w.close(); await L.end();
  },
  async judge(L) { // 批改、作文、認字、ゼミ、審題：第二位由 Claude 做，它不行就由 GPT 補上
    const { ok } = L, p = await L.device(); await L.setup(p); let down = false; const T = '下人は老婆の話を聞いて、自分も盗人になる勇気が出たから。', seen = await brain(L, p.context(), b => {
      if (b.claude && down) return { __error: 'upstream_busy' }; const w = JSON.stringify(b.schema || b.text.format.schema || ''); if (!/"p1"|"got"|"points"/.test(w)) return undefined; return undefined;
    });
    const mark = () => L.run(p, 'marking', `(m,a)=>m.markAnswer({y:'h1',q:'下人が引剥をしたのはなぜか。',model:'老婆の論理を借りたから。',points:['老婆の論理：4点','勇気：4点'],full:8,text:a,src:'',save:false})`, T);
    let r = await mark(), by = () => seen.filter(b => b.claude).length; ok('批改：第二位是 Claude', by() >= 1 && seen.some(b => !b.claude) && r.duo === true, { n: seen.length, r }); ok('分數在範圍內', r.score >= 0 && r.score <= 8, r.score);
    down = true; seen.length = 0; r = await mark(); ok('Claude 忙：由 GPT 代替，照樣兩次評分', r.marks.length >= 2 && !r.duo && seen.filter(b => !b.claude).length >= 2, { r, n: seen.map(b => !!b.claude) }); down = false; seen.length = 0;
    const pen = await L.run(p, 'marking', `(m,a)=>m.redPen({y:'e4',task:'休みの日のこと（作文，40〜200字）',rubric:[['内容','出来事が分かる'],['構成','順序がよい'],['表記','正しく書く']],text:a,save:false})`, 'きのう、友だちと公園へ行きました。とても楽しいでした。また行きたいです。'); ok('作文：兩位評分', by() >= 1 && pen.duo === true, { n: seen.map(b => [!!b.claude, b.task]), pen });
    seen.length = 0; const read = await L.run(p, 'photo-ask', `async(m)=>{const c=document.createElement('canvas');c.width=600;c.height=300;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,600,300);g.fillStyle='#111';g.font='60px serif';g.fillText('営業中',50,150);const b=await new Promise(f=>c.toBlob(f,'image/jpeg'));return m.readPage(b,{mode:'book'})}`).catch(e => e.message); ok('認字：第二次由 Claude 讀，收到相片', seen.some(b => b.claude && JSON.stringify(b.input).includes('data:image/jpeg')) && read.duo !== undefined, read);
    await L.end();
  },
  async aitest(L) {
    const { ok, until } = L, p = await L.device(); await L.setup(p); let code = ''; await brain(L, p.context(), b => { if (!b.claude) return '図書館前'; if (code) return { __error: code }; return b.schema ? { reading: 'あいにく', zh: '不巧' } : '音楽室前'; }); await L.go(p, 'aitest', 'h1'); const row = k => p.locator('.at', { has: p.locator(`[data-arg="${k}"]`) }).innerText().catch(() => '');
    const again = async k => p.evaluate(k => document.querySelector(`[data-act="aitest.again"][data-arg="${k}"]`)?.click(), k); await p.click('[data-act="aitest.all"]'); ok('兩項 Claude 測試成功', await until(async () => { const L2 = await p.locator('.at').evaluateAll(L => L.filter(e => /Claude/.test(e.querySelector('b').textContent)).map(e => e.querySelector('.mk')?.textContent)); return L2.length === 2 && L2.every(x => x && x !== '×'); }, 45000), await p.locator('.at').allInnerTexts());
    await until(async () => await p.locator('[data-act="aitest.all"]').isEnabled().catch(() => false), 30000); ok('報告有這一項', (await L.text(p)).includes('第二位老師 Claude')); await L.shot(p, 'aitest-claude'); await L.end();
  },
  async off(L) { // 未接上：一切照舊
    const { ok, until, wait } = L, p = await L.device(); await L.setup(p); await L.go(p, 'u-h1-rashomon--class', '#ask'); await wait(600); ok('沒有選擇', await p.locator('[data-act=ask-who]').count() === 0); await p.fill('#ask', '質問です'); await p.click('[data-act=ask]'); ok('照舊由 GPT 答，沒有多餘的名字', await until(async () => await p.locator('#chat > .cl').count() === 1 && !await p.locator('#chat .who, #chat > [id^=ask-live]').count()), await L.text(p, '#chat'));
    await L.go(p, 'taidan-' + TID, 'h1'); ok('対談說明要先接上，並有連結', await p.locator('#main a[href="guide.html#claude"]').count() === 1, await L.text(p)); const r = await L.run(p, 'oai', `m=>m.respond({by:'claude',input:'x'}).then(r=>r.by+r.swap)`); ok('要 Claude 做的功能自動由 GPT 做', r === 'gptno_claude', r); await L.end();
  },
};
const want = process.argv[2], names = Object.keys(PARTS); process.env.CLAUDE = want === 'off' ? '' : '1';
if (want) { if (!PARTS[want]) throw new Error('只有：' + names.join(' ')); const L = await lab((+process.env.BASE || 19060) + names.indexOf(want) * 3); await PARTS[want](L).catch(async e => { await L.crash(e); process.exit(1); }); } else {
  const codes = await Promise.all(names.map(n => new Promise(f => { let out = ''; const c = spawn(process.execPath, [fileURLToPath(import.meta.url), n], { stdio: ['ignore', 'pipe', 'pipe'] }); for (const s of [c.stdout, c.stderr]) s.on('data', d => { out += d; }); c.on('exit', code => { console.log(`\n— ${n}\n${out.trim()}`); f(code); }); })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
