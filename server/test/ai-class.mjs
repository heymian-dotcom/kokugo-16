import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { brain, lab, said } from './lab.mjs';
// 補習班、ゼミ、面談、職員室、自我測試、離線補交隊伍：真的網頁＋真的後端＋假 OpenAI。不連外、不收費。
//   node test/ai-class.mjs            全部，各開一個程序同時跑，約一分鐘
//   node test/ai-class.mjs drill      只跑一部分：drill seminar karte room aitest cloudq。環境變數：BASE（埠號由這裏起，每部分用三個）、SHOTS
const PARTS = {
  async drill(L) {
    const { ok, until, wait } = L;
    const p = await L.device(); await L.setup(p); const c = p.context(); let mats = [], answers = null, badRound = true;
    const seen = await brain(L, c, b => {
      const n = b.text?.format?.name, t = said(b);
      if (n === 'drill') {
        mats = [...t.matchAll(/^(m\d+)｜([^｜]*)｜([^｜\n]*)(?:｜(.*))?$/gm)].map(m => ({ id: m[1], src: m[2], ja: m[3], tag: m[4] || '' })); const items = [], used = new Set(), want = Object.fromEntries([...t.split('\n')[0].matchAll(/(讀音|助詞|活用|填空|同形異義|改錯) (\d+) 題/g)].map(m => [m[1], +m[2]]));
        const mk = (o) => ({ k: '助詞', wrong: '', base: '', options: [], point: '考點' + Math.random().toString(36).slice(2, 6), why: '因為句子裏的動詞。', traps: [], tip: '先找動詞。', word: '', reading: '', zh: '', ...o });
        for (const T of Object.keys(want)) for (let k = 0; k < want[T]; k++) for (const m of mats) { if (used.has(m.id)) continue; const w = m.tag.match(/生詞：([^（]+)（([^）]*)）/);
          if ((T === '助詞' || T === '改錯') && m.ja.split('を').length === 2) { used.add(m.id); items.push(mk({ src: m.id, type: T, sentence: m.ja, target: 'を', wrong: T === '改錯' ? 'ヶ' : '', options: ['を', 'に', 'で', 'と'], answer: 'を', traps: [{ o: 'に', why: '這個動詞要を。' }] })); break; }
          if (T === '讀音' && w && m.ja.split(w[1]).length === 2 && /[一-龯]/.test(w[1])) { used.add(m.id); items.push(mk({ src: m.id, type: T, k: '讀音', sentence: m.ja, target: w[1], answer: w[2], word: w[1], reading: w[2], zh: '意思' })); break; }
          if (T === '填空' && w && m.ja.split(w[1]).length === 2) { used.add(m.id); items.push(mk({ src: m.id, type: T, k: '和語', sentence: m.ja, target: w[1], options: [w[1], 'あああ', 'いいい', 'ううう'], answer: w[1], word: w[1], reading: w[2], zh: '意思' })); break; }
        }
        if (badRound) { items.push(mk({ src: 'm1', type: '助詞', sentence: '素材裏沒有的句子を作る', target: 'を', options: ['を', 'に', 'で', 'と'], answer: 'を' })); if (items[0]) items[0] = { ...items[0], ambiguous: 1 }; badRound = false; }
        answers = items; return { items };
      }
      if (n === 'solve') { const L2 = t.split(/\n(?=\d+（)/); return { answers: L2.filter(x => /^\d+（|題目/.test(x)).flatMap(x => [...x.matchAll(/(?:^|\n)(\d+)（(.+?)）/g)].map(m => { const n = +m[1], T = m[2], s = x, it = answers.find(a => s.includes(a.sentence.split(a.target)[0]) && s.includes(a.sentence.split(a.target)[1])); if (!it) return { n, ok: ['A'], readings: [], flaw: '' }; const L = it.options.length ? [...s.matchAll(/([ABCD]) ([^\s　]+)/g)].filter(o => o[2] === it.answer).map(o => o[1]) : []; return { n, ok: !answers.done && L.length ? (answers.done = true, L.length ? [...new Set([...L, 'A', 'B'])] : L) : L, readings: it.options.length ? [] : [it.answer], flaw: '' }; })) }; }
      if (n === 'wago') return { ja: '会議の開始時刻を延期し、参加者全員に連絡します。', words: ['開始', '延期', '連絡'], say: '会議の始まりを遅らせて、みんなに知らせます。' };
      if (n === 'tanbun') return t.includes('MISS') ? { part: 'MISS', why: '詞義用錯。', mark: '△', hear: '聽的人會以為是另一件事。', better: '友だちに相談した。' } : { part: '友だち', why: '搭配正確。', mark: '◎', hear: '', better: '友だちに話した。' };
      if (/看了講解仍然不明白/.test(JSON.stringify(b.input[0]))) return '「に」是到達點。[[これは原文ではない文です]]';
    });
    await L.run(p, 'karte-core', `m=>m.noteKarte({kind:'mark',points:[{k:'助詞',what:'把「を」寫成「に」',quote:'山に登るを見た',fix:'山を登る',ok:false},{k:'助詞',what:'助詞漏了',quote:'本読む',fix:'本を読む',ok:false}]})`);
    await L.run(p, 'store', `m=>{m.saveItem('own','oaaa',{w:'相談',r:'そうだん',zh:'商量',at:1});m.saveItem('own','obbb',{w:'便宜',r:'べんぎ',zh:'方便',at:1});m.saveItem('prog','e4-gon',{on:1,w:1})}`);
    await L.go(p, 'drill', '.pick'); ok('開始頁說明按病歷多出哪類', (await L.text(p)).includes('助詞錯 2 次'), await L.text(p)); await L.shot(p, 'drill-start');
    await p.click('[data-act="drill.begin"]'); ok('等待時說明在做甚麼，可以取消', await until(async () => /作品|出題|病歷/.test(await L.text(p, '#job-t')) && await p.locator('[data-act="drill.stop"]').count() === 1));
    await p.waitForSelector('.drill .paper', { timeout: 30000 }).catch(async () => console.log(await L.text(p)));
    const D = async () => (await L.docs('ai/drill-')).at(-1)?.data; let d = await D(); ok('出了十題（或補足），每句都逐字取自素材', d?.items.length >= 8 && d.items.every(q => q.wago || q.s.split(q.g).length === 2), d?.items.length + ' ' + JSON.stringify(d?.items.map(q => q.t)));
    console.log('  出了', d.made, '丟掉', d.dropped, '輪數', seen.filter(b => b.text?.format?.name === 'drill').length, d.items.map(q => q.t + ':' + q.g).join(' ')); ok('不合格和答案不一致的被丟掉', d.dropped >= 2, d.dropped);
    ok('病歷摘要放進了出題的背景', seen.some(b => JSON.stringify(b.input).includes('學習病歷摘要'))); ok('審題請求不含答案', !seen.filter(b => b.text?.format?.name === 'solve').some(b => /answer|答案：/.test(said(b))));
    await L.shot(p, 'drill-q');
    ok('最後兩題是短文：一題用今日的詞，一題把漢語改成和語', d.items.slice(-2).every(q => q.t === '短文') && d.items.at(-1).wago === 1 && d.items.filter(q => q.t === '短文').length === 2, d.items.map(q => q.t).join());
    let wrong = 0; const total = d.items.length; for (let n = 0; n < total; n++) { d = await D(); const t = await L.text(p, '.drill .n'), k = +t.match(/第 (\d+)／/)[1] - 1, q = d.items[k]; const miss = n % 3 === 1;
      if (q.t === '短文') { await p.fill('#dr-w', miss ? '友だちに MISS した。' : '友だちに話した。'); await p.click('[data-submit="drill.write"] button'); } else if (q.t === '讀音') { if (miss) await p.click('[data-act="drill.pass"]'); else { await p.fill('#dr-in', q.a); await p.keyboard.press('Enter'); } } else { const o = miss ? q.o.findIndex(x => x !== q.a) : q.o.indexOf(q.a); await p.click(`[data-act="drill.pick"][data-arg="${o}"]`); } wrong += miss;
      await p.waitForSelector('#dr-res'); if (miss && wrong === 1) { await wait(300); await L.shot(p, 'drill-wrong'); await p.click('.ans details:last-of-type summary'); await p.fill('#dr-q', '為甚麼不可以用に？'); await p.click('[data-act="drill.ask"]'); ok('再解釋：引文對不上會標明', await until(async () => (await L.text(p, '#dr-res')).includes('未能在本文找到')), await L.text(p, '#dr-res')); await L.shot(p, 'drill-more'); }
      await wait(120); await p.click('[data-act="drill.next"]'); await wait(60); }
    ok('成績頁', await until(async () => (await L.text(p, 'h1')).includes(`${total - wrong}／${total}`)), await L.text(p, 'h1')); await L.shot(p, 'drill-done'); await wait(600);
    const notes = await L.run(p, 'karte-core', `m=>m.karteNotes()`); ok('錯題寫回病歷', notes.filter(x => x.kind === 'drill' && !x.ok).length === wrong, notes.filter(x => x.kind === 'drill'));
    let box, own; ok('文法錯題留起再考，錯的詞入生詞簿', await until(async () => { box = await L.doc('ai/drillbox'); own = await L.run(p, 'store', `m=>Object.values(m.store.own).map(x=>x.w)`); return (box ? Object.keys(box.items).length : 0) + own.length - 2 >= 1; }), [box, own]);
    d = await D(); ok('做完的一份標記完成並存檔', d.done && Object.keys(d.a).length === total); await p.click('[data-act="drill.home"]'); await p.waitForSelector('.rows'); ok('可以重看', await until(async () => (await L.text(p)).includes('題對'))); await L.shot(p, 'drill-home'); await p.click('.rows a'); await p.waitForSelector('[data-act="drill.see"]'); ok('打開舊的一份', (await L.text(p)).includes('題對'));
    // 中途取消、出錯
    await L.go(p, 'drill', '.pick'); await c.unroute(new RegExp(`:${L.API}/v1/respond`)); await brain(L, c, () => ({ __error: 'upstream_quota' })); await p.click('[data-act="drill.begin"]'); ok('額度用完有說明', await until(async () => (await L.text(p, '[role=alert]')).includes('OpenAI'), 15000), await L.text(p));
    await p.click('.rows [data-act="drill.del"]'); await p.click('.rows [data-act="drill.del"]'); ok('可以刪除', await until(async () => !(await L.docs('ai/drill-')).length));
    await L.go(p, 'drill-助詞', '.pick'); ok('連結可以指定題型', await p.locator('.pick [aria-pressed=true]').count() === 1); await L.end();
  },
  async seminar(L) {
    const { ok, until, wait } = L;
    const p = await L.device(); await L.setup(p); const c = p.context(); let turn = 0, judged = 0; const RES = '【問い】下人はなぜ最後に老婆の着物を剥いだのか。\n【本文の根拠】「では、己が引剥をしようと恨むまいな」という一言がある。\n【主張】下人は老婆の論理を借りて、自分の行為を正当化した。勇気が生まれたのではなく、言い訳を手に入れたのだと考える。';
    const seen = await brain(L, c, b => {
      const n = b.text?.format?.name, t = said(b), me = turn;
      if (n === 'turn') { if (/程式核對後/.test(t)) return { react: '分かりました。', quote_me: '下人は老婆の論理を借りて', quote_text: '本文にはない一文である。', ask: `直した質問${turn}？`, zh: '（中文）', hint: '看最後一段' }; turn++; return { react: '着眼点は面白いです。', quote_me: turn === 2 ? '学生が言っていないこと' : turn === 1 ? '言い訳を手に入れたのだと考える' : '下人は老婆の論理を借りて', quote_text: turn === 1 ? '己もそうしなければ、饑死をする体なのだ。' : '', ask: `「勇気」という語をどう読みますか（${turn}）。`, zh: '着眼點有意思。你怎樣讀「勇気」這個詞？', hint: '看老婆說話之後的一段。' }; }
      if (n === 'judge_again') return { replies: [{ ask: '「勇気」をどう読むか', done: '正面回答', why: '答了' }], items: ['日本語の表現', '質疑への応答', '論証の筋道', '本文の根拠', '問いの設定'].map((k, i) => ({ k, quote: '下人は老婆の論理を借りて', why: '第二次的理由。', score: i === 4 ? 8 : 18 - i })) };
      if (n === 'judge') { judged++; const bad = judged === 1; return { items: ['問いの設定', '本文の根拠', '論証の筋道', '質疑への応答', '日本語の表現'].map((k, i) => ({ k, quote: bad && !i ? '言っていない言葉です' : '下人は老婆の論理を借りて', why: '有根據。', score: 14 + i, next: '再引一句。' })), best: { quote: '言い訳を手に入れたのだと考える', why: '清楚' }, weak: { quote: '下人は老婆の論理を借りて', why: '太快', better: '「勇気」という語は…' }, ja: '本文に即した発表でした。', zh: '緊扣本文。', next: ['a', 'b', 'c'], ways: [{ t: '比較《今昔物語集》和小說的改動', how: '對讀', words: '羅生門 今昔物語' }, { t: bad ? '『羅生門論』田中（1998年）的論文' : '語り手的介入', how: '數', words: '語り手' }], points: [{ k: '論證', what: '結論跳得快', quote: '下人は老婆の論理を借りて', fix: '', ok: false }] }; }
    });
    await L.go(p, 'seminar', '.unit'); ok('選課題頁', (await L.text(p)).includes('ゼミ')); await L.shot(p, 'sem-pick');
    await L.go(p, 'seminar-h1-rashomon', '#sem-r'); ok('レジュメ範本', (await p.inputValue('#sem-r')).includes('【問い】')); await p.click('[data-act="seminar.start"]'); ok('空的不可以開始', await until(async () => (await L.text(p, '#toast')).includes('先寫下')));
    await p.fill('#sem-r', RES); await wait(1700); await L.go(p, 'dict'); await L.go(p, 'seminar-h1-rashomon', '#sem-r'); ok('寫到一半離開，草稿仍在', await p.inputValue('#sem-r') === RES);
    await L.shot(p, 'sem-prep'); await p.click('[data-act="seminar.n"][data-arg="3"]'); ok('選長短後文字不變', await p.inputValue('#sem-r') === RES); await p.check('[data-change="seminar.done"]'); await p.click('[data-act="seminar.start"]');
    await p.waitForSelector('#sem-a'); let t = await L.text(p); ok('第一條質疑：引用我的話，本文引文核對到並有出處', t.includes('你說：「言い訳を手に入れたのだと考える') && await p.locator('a.cite').count() === 1, t); await p.click('[data-act="seminar.see"][data-arg="zh0"]'); await L.shot(p, 'sem-q1');
    const answer = async (x, last) => { await p.fill('#sem-a', x); await p.click('[data-act="seminar.answer"]'); await (last ? p.waitForSelector('#koho', { timeout: 15000 }) : until(async () => await p.locator('#sem-a').count() && await p.inputValue('#sem-a') === '')); };
    await answer('「勇気」は語り手の言葉であって、下人の言葉ではありません。'); await until(async () => await p.locator('.za').count() === 4); t = await L.text(p); ok('不是我說過的引文會叫老師更正；更正後仍找不到的本文引文標明', !t.includes('学生が言っていないこと') && t.includes('未能在本文找到'), t); await L.shot(p, 'sem-q2');
    await p.reload(); await p.waitForSelector('#sem-a'); ok('重新整理後接着上次', await p.locator('.za').count() === 4);
    ok('提示詞有三個立場、不編造學者、學生的話在界線內', seen.some(b => { const s = JSON.stringify(b.input); return /北川（重視本文）/.test(s) && /不可以編造論文/.test(s) && /學生的レジュメ：\\n<<</.test(s); }));
    await p.click('[data-act="seminar.mic"]'); ok('錄音時看得到', await until(async () => await p.locator('.rec').count() === 1)); await wait(1200); await L.shot(p, 'sem-rec'); await p.click('[data-act="seminar.mic"]'); ok('說話轉成文字', await until(async () => (await p.inputValue('#sem-a')).includes('吾輩')), await L.text(p));
    await answer('語り手の介入だと考えます。'); await until(async () => await p.locator('.za').count() === 6); await answer('結論は下人に限ります。', true); t = await L.text(p, '#koho');
    ok('兩次評分取平均，相差五分以上就把兩個理由都列出', t.includes('一次 14 分') && t.includes('另一次 8 分') && t.includes('第二次的理由'), t); ok('講評：五項、總分由程式計、等級', /77\s*／100/.test(t) && t.includes('B') && ['問いの設定', '日本語の表現'].every(k => t.includes(k)), t); ok('假引文和編造的論文經更正後不出現', !t.includes('言っていない言葉') && !t.includes('田中') && t.includes('語り手的介入')); await L.shot(p, 'sem-done');
    await p.click('[data-act="seminar.search"]'); ok('上網找先行研究，有可點擊的來源', await until(async () => await p.locator('#koho a[href^="https://www.bunka"]').count() > 0, 15000), await L.text(p, '#koho')); await L.shot(p, 'sem-web');
    const n = await L.run(p, 'karte-core', 'm=>m.karteNotes()'); ok('寫回病歷', n.some(x => x.kind === 'seminar' && x.k === '論證')); ok('存檔', (await L.docs('ai/seminar-'))[0]?.data.stage === 'done');
    // 仍有著作權的作品
    await L.go(p, 'seminar-u3-keigo', '#sem-upto'); await p.fill('#sem-r', RES); await p.click('[data-act="seminar.start"]'); ok('未寫讀到哪裏不可以開始', await until(async () => (await L.text(p, '#toast')).includes('讀過'))); turn = 5; await p.fill('#sem-upto', '『容疑者Xの献身』第三章まで'); await p.click('[data-act="seminar.start"]'); await p.waitForSelector('#sem-a'); const last = JSON.stringify(seen.at(-1).input); ok('推理小說：只談讀過的範圍，不劇透，不背誦原文', /不要暗示後面有轉折/.test(last) && /不可以背誦/.test(last) && /第三章まで/.test(last));
    await L.go(p, 'seminar', '.rows'); ok('以前的發表可以打開和刪除', await p.locator('.rows li').count() === 2); await p.click('.rows [data-act="seminar.del"]'); await p.click('.rows [data-act="seminar.del"]'); ok('刪除', await until(async () => await p.locator('.rows li').count() === 1)); await L.end();
  },
  async karte(L) {
    const { ok, until, wait } = L;
    const p = await L.device(); await L.setup(p); const c = p.context(); let first = true;
    const seen = await brain(L, c, b => { const t = said(b), n = b.text?.format?.name; if (n !== 'shoken') return; const bad = first; first = false; const src = JSON.stringify(b.input), ids = [...src.matchAll(/(n\d+)｜[^｜]*｜[^｜]*｜助詞｜錯/g)].map(m => m[1]), go = ['u-e4-gon--text', 'coach-e4-gon', 'drill-助詞', 'review-words', 'radio'];
      return { ja: '助詞の「を」と「に」の使い分けに気をつけて書けるようになってきました。来週は音読に取り組みましょう。', zh: '開始留意「を」和「に」的分別。', sum: '反覆把經過點的「を」寫成「に」，因為中文不分。' + '近況。'.repeat(30), weak: [{ k: '助詞', why: '中文沒有這個分別。', ids: bad ? ['n999'] : ids.slice(0, 2), how: '先問動詞要甚麼。' }], good: [], plan: go.map((g, i) => ({ go: bad && i === 0 ? 'u-not-here' : g, what: '做第 ' + (i + 1) + ' 件', why: '因為病歷。', min: 20 })) }; });
    const core = (f, a) => L.run(p, 'karte-core', f, a);
    await L.go(p, 'karte', 'h1'); let t = await L.text(p); ok('沒有記錄時說明怎樣開始', t.includes('還未有記錄') && t.includes('記錄還很少'), t); ok('沒有記錄也有今日建議', t.includes('今日老師建議')); await L.shot(p, 'karte-empty');
    await L.run(p, 'store', `m=>m.saveItem('prog','e4-gon',{on:1})`); ok('不認得的類別不收', await core(`m=>m.noteKarte({kind:'x',points:[{k:'亂寫',what:'a',ok:false},{k:'助詞',what:'',ok:false}]})`) === 0);
    await core(`m=>m.noteKarte({kind:'mark',unit:'e4-gon',points:[1,2,3,4].map(i=>({k:'助詞',what:'經過的地方要用を '+i,quote:'山に越える'+i,fix:'山を越える'+i,ok:false})).concat([{k:'讀音',what:'長音讀對了',quote:'',fix:'',ok:true},{k:'敬語',what:'<img src=x onerror=alert(1)>',quote:'<b>x</b>',fix:'',ok:false}])})`);
    const sum = await core('m=>m.karteSummary()'); ok('摘要有界線和例子', /<<<[\s\S]*助詞 4 次[\s\S]*>>>/.test(sum), sum); await L.go(p, 'dict'); await L.go(p, 'karte', '.kind'); 
    await wait(400); ok('夠記錄也不會自動請老師寫，要自己按', seen.length === 0 && (await L.text(p)).includes('這星期未有所見')); await p.click('[data-act="karte.write"]'); ok('寫這星期的所見，假的頁面和根據經核對後更正', await until(async () => await p.locator('.plan li').count() === 5, 15000), await L.text(p)); t = await L.text(p); ok('所見、五件事、代表錯例', t.includes('所見') && t.includes('山に越える') && !t.includes('u-not-here'), t); ok('第二次才對', seen.length === 2 && /程式核對後發現/.test(said(seen[1])));
    const links = await p.locator('#main a[href^="#"]').evaluateAll(a => [...new Set(a.map(x => x.getAttribute('href').slice(1)))]); const badL = []; for (const h of links) if (!await L.run(p, 'karte', '(m,a)=>m.exists(decodeURIComponent(a))', h)) badL.push(h); ok('每條連結都是存在的頁', links.length > 5 && !badL.length, badL);
    ok('模型和學生的文字不會變成 HTML', !await p.locator('#main img, #main .kind b b').count()); await L.shot(p, 'karte'); await p.click('.kind summary >> nth=0'); await wait(100); await L.shot(p, 'karte-kind'); ok('展開類別有句子和練習', (await L.text(p, '.kind[open]')).includes('做一份補習'), await L.text(p, '.kind[open]'));
    await p.click('.tick >> nth=0'); ok('打勾，建議轉到下一件', await until(async () => (await L.text(p, '.osusume')).includes('做第 2 件') && (await L.text(p, 'h2 small')).includes('1／5')), await L.text(p, '.osusume')); ok('打勾已存', await until(async () => (await L.docs('ai/shoken-'))[0]?.data.done['0'] > 0)); await p.click('.tick >> nth=0'); ok('可以取消打勾', await until(async () => (await L.text(p, 'h2 small')).includes('0／5'))); const osu = await L.text(p, '.osusume'); await until(async () => (await L.text(p, '.osusume')).includes('做第 1 件') || (await L.text(p, '.osusume')) !== osu, 3000);
    ok('摘要已改用老師的整理', (await core('m=>m.karteSummary()')).includes('反覆把經過點')); await p.click('.kind[open] [data-act="karte.del"] >> nth=0'); await L.run(p, 'karte', 'm=>m.default.draw()'); ok('刪除只按一下是問，頁面重畫過也記得', (await L.text(p, '.kind[open] [data-act="karte.del"]')) === '確定刪除' && (await core('m=>m.karteNotes()')).length === 6); await p.click('.kind[open] [data-act="karte.del"] >> nth=0'); ok('刪一條記錯的', await until(async () => (await core('m=>m.karteNotes()')).length === 5));
    // 400 條上限、60 份上限、連帶媒體
    const r = await p.evaluate(async () => { const { setDoc, listDocs } = await import('./js/cloud.js'), K = await import('./js/karte-core.js'), mk = (w, n, t) => setDoc('ai/karte-' + w, { p: Object.fromEntries(Array.from({ length: n }, (_, i) => [w + i, { t: t + i, k: '助詞', w: 'x', q: '', f: '', s: 'a', u: '', ok: false }])) }); await mk('2026-11-02', 300, 1e12); await mk('2026-11-09', 300, 11e11); await mk('2026-11-16', 300, 12e11); await K.noteKarte({ kind: 'x', points: [{ k: '助詞', what: 'z', ok: false }] }); await new Promise(f => setTimeout(f, 600)); const a = (await listDocs('ai/karte-')).map(x => x.path); for (let i = 0; i < 63; i++) await K.saveWork('zz', 'n' + i, { title: 't' + i, at: 1e12 + i }); await new Promise(f => setTimeout(f, 900)); return [a, (await K.listWork('zz')).length, (await K.listWork('zz')).at(-1).title]; }); ok('病歷滿 400 條後整週丟掉最舊的', !r[0].includes('ai/karte-2026-11-02') && r[0].includes('ai/karte-2026-11-16'), r[0]); ok('每種產物最多 60 份', r[1] === 60 && r[2] === 't3', r);
    const med = await p.evaluate(async () => { const O = await import('./js/oai.js'), K = await import('./js/karte-core.js'), v = await O.voiceOf('これは消す文です。'), w = await O.voiceOf('これは残す文です。'), a = await K.saveWork('yy', 'a', { title: 'a', clips: [{ id: v.id }, w.id] }); await K.saveWork('yy', 'b', { title: 'b', x: w.id }); await K.dropWork(a); await new Promise(f => setTimeout(f, 500)); const has = id => import('./js/cloud.js').then(m => m.api('/v1/media/' + id, { raw: true })).then(() => true, () => false); return [await has(v.id), await has(w.id)]; }); ok('刪除產物連同自己的媒體，別人仍在用的保留', !med[0] && med[1], med);
    await L.go(p, 'dict'); await L.go(p, 'karte', '[data-act="karte.clear"]'); await p.click('[data-act="karte.clear"]'); await p.click('[data-act="karte.clear"]'); ok('可以清空病歷', await until(async () => !(await L.docs('ai/karte')).length && !(await L.docs('ai/shoken-')).length)); await L.end();
  },
  async room(L) {
    const { ok, until } = L;
    const p = await L.device(); await L.go(p, 'ai', 'h1'); ok('訪客見到登入說明', (await L.text(p)).includes('擁有者')); await L.setup(p);
    await L.run(p, 'store', `m=>{m.saveItem('prog','e4-gon',{on:1});m.saveItem('own','oq',{w:'狐',r:'きつね',zh:'狐狸',at:1})}`);
    await p.evaluate(async () => { const K = await import('./js/karte-core.js'); for (const [t, n] of [['live', '語音課記錄'], ['drill', '補習'], ['pen', '新聞を作ろう'], ['cast', '角色表'], ['photo', '手寫']]) await K.saveWork(t, 'x' + t, { title: n + '<b>', at: Date.now() - 3600e3, items: [], a: {}, done: true }); });
    await L.go(p, 'dict'); await L.go(p, 'ai', '.shoku'); const t = await L.text(p);
    ok('今日建議、各組功能、產物', /上「|溫習/.test(t) && t.includes('即時語音課') && t.includes('新聞を作ろう<b>') && !t.includes('角色表'), t);
    ok('用量', await until(async () => /本月約用了 US\$0\.00，上限 US\$200/.test(await L.text(p, '#ai-usd'))), await L.text(p, '#ai-usd')); await L.shot(p, 'room');
    const small = await p.evaluate(() => [...document.querySelectorAll('#main a, #main button')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40 && !e.closest('p')).map(e => e.textContent.slice(0, 20) + e.getBoundingClientRect().height)); ok('按鈕夠大', !small.length, small);
    ok('手機沒有左右捲動', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.click('.rows [data-act="ai.del"] >> nth=0'); await p.click('.rows [data-act="ai.del"] >> nth=0'); ok('產物可以由清單移除', await until(async () => await p.locator('.rows li').count() === 3));
    await p.setViewportSize({ width: 1280, height: 900 }); await p.emulateMedia({ colorScheme: 'dark' }); await L.shot(p, 'room-wide'); await L.end();
  },
  async aitest(L) {
    const { ok, until, wait } = L;
    const p = await L.device({ permissions: ['clipboard-read', 'clipboard-write'] }); await L.setup(p); const c = p.context(); let mode = 'good';
    const reply = b => {
      const t = said(b), j = JSON.stringify(b.input);
      if (/webTest|国語に関する世論調査/.test(t)) return undefined; if (b.text?.format?.name === 'word') return { reading: 'ぬぐう', zh: '擦', moras: 3 }; if (b.text?.format?.name === 'ear') return { sentence: '人気のない境内で、老人が一人、古い帳面に何かを綴っていた。', ninki: 'にんき' };
      if (/input_image/.test(j)) return '図書館前'; if (b.tools?.some(x => x.name === 'lookup')) return undefined; if (/今日/.test(t)) return mode === 'verify' && b.model === 'gpt-6.3-astra' ? { __error: 'upstream_verify' } : 'きょう'; return '雪が静かに降っている。'.repeat(20);
    };
    const seen = await brain(L, c, reply); await L.mock('reset', {});
    await L.go(p, 'aitest', 'h1'); let t = await L.text(p); ok('先告知費用、時間、項目數', /US\$0\.\d\d/.test(t) && /分鐘/.test(t), t.slice(0, 300)); ok('要咪和鏡頭的三項不會自動跑', await p.locator('[data-act="aitest.hand"]').count() === 3); await L.shot(p, 'test-start');
    await L.mock('next', { hear: '人気のない境内で、老人が一人、古い帳面に何かを綴っていた。' });
    await p.click('[data-act="aitest.all"]'); await until(async () => /第 \d+／\d+ 項/.test(await L.text(p))); await L.shot(p, 'test-run'); ok('全部跑完', await until(async () => /失敗|全部成功/.test(await L.text(p, 'p[role=status]')), 45000), await L.text(p)); t = await L.text(p); await L.shot(p, 'test-done');
    const marks = await p.locator('.at').evaluateAll(L => L.map(e => [e.querySelector('b').textContent, e.querySelector('.mk')?.textContent || '', e.querySelector('.ans')?.innerText || ''])); console.log(marks.map(m => m.slice(0, 2).join(' ')).join(' | ')); ok('除了查字典（假模型不會自己用工具），其餘成功', marks.filter(m => m[1] === '×').map(m => m[0]).join() === '查本站字典', marks);
    ok('朗讀：兩個引擎各三句，附難讀字和讀音', await p.locator('[data-act="aitest.play"]').count() === 6 && t.includes('ひとけ') && t.includes('あいにく')); ok('聽聲結果對照正確讀音', /讀作「にんき」/.test(t) && /應該讀「ひとけ」/.test(t));
    await p.click('[data-act="aitest.play"] >> nth=0'); ok('可以播放', await until(async () => p.evaluate(() => navigator.mediaSession.playbackState === 'playing' || document.querySelector('#toast')?.textContent === ''))); await p.click('[data-arg="realtime:bad"]'); await p.click('[data-arg="audio:good"]');
    await p.click('[data-act="aitest.copy"]'); const rep = await p.evaluate(() => navigator.clipboard.readText()).catch(() => ''); console.log(rep.split('\n').slice(0, 6).join('\n')); ok('報告有項目、模型、人耳判斷', /\[成功\] 模型清單/.test(rep) && /人耳判斷　朗讀（主要）：有讀錯/.test(rep) && /US\$/.test(rep), rep); const token = await p.evaluate(() => localStorage['kokugo16.cloud']); ok('報告沒有憑證和內容', !rep.includes(token) && !/雪が|人気の|sk-|きょう/.test(rep));
    await L.go(p, 'dict'); await p.reload(); await L.go(p, 'aitest', '.mk'); ok('結果保存，下次打開仍在', (await L.text(p, 'p[role=status]')).includes('失敗'));
    // 逐項重試、錯誤說明
    mode = 'verify'; await p.click('[data-act="aitest.again"][data-arg="best"]'); ok('要核實機構：說明原因並有連結', await until(async () => (await L.text(p)).includes('核實你的機構身分') && await p.locator('.at a[href*="organization/general"]').count() === 1), await L.text(p)); await L.shot(p, 'test-fail'); mode = 'good'; await p.click('[data-act="aitest.again"][data-arg="best"]'); ok('再試後恢復', await until(async () => !(await L.text(p)).includes('核實你的機構身分')));
    for (const [code, want] of [['upstream_quota', '餘額'], ['upstream_region', '地區'], ['upstream_key', '更換 OpenAI 金鑰'], ['budget', '調高每月上限'], ['upstream_model', '權限']]) { await c.unroute(new RegExp(`:${L.API}/v1/respond`)); await brain(L, c, () => ({ __error: code })); await p.click('[data-act="aitest.again"][data-arg="json"]'); ok('說明 ' + code, await until(async () => (await p.locator('.at:has([data-arg="json"]) .ans').innerText()).includes(want), 6000)); }
    await c.unroute(new RegExp(`:${L.API}/v1/respond`)); await brain(L, c, () => ({ __wait: 9000, v: 'x' })); await p.click('[data-act="aitest.all"]'); await wait(1200); await p.click('[data-act="aitest.stop"]'); ok('可以停止', await until(async () => await p.locator('[data-act="aitest.all"]').isEnabled().catch(() => false)));
    // 錄音
    await L.mock('next', { hear: 'こんにちは。' }); await p.click('[data-arg="mic"]'); ok('錄音中看得到', await until(async () => (await L.text(p)).includes('錄音中'))); await L.shot(p, 'test-mic'); ok('五秒後自動停並轉成文字', await until(async () => (await L.text(p)).includes('こんにちは'), 12000), await L.text(p));
    // 語音課：假 OpenAI 的 SDP 接不通，要說明原因、關掉咪、報結束
    await p.click('[data-arg="live"]'); ok('接不通時有說明', await until(async () => (await p.locator('.at:has([data-arg="live"]) .ans').count()) > 0, 35000), await L.text(p)); await L.shot(p, 'test-live'); ok('沒有留下進行中的一節', await until(async () => Object.entries(await L.db()).filter(([k]) => k === 'live/now').every(([, v]) => v.state === 'done'), 12000)); await L.end();
  },
  async cloudq(L) {
    const { ok, until, wait } = L;
    const p = await L.device(); await L.setup(p); const c = p.context(), q = await L.page(c);
    await L.run(p, 'cloud', 'm=>m.listDocs("ai/")'); await L.run(q, 'cloud', 'm=>m.listDocs("ai/")');
    const U = new RegExp(`:${L.API}/`), cut = () => c.route(U, r => r.abort()), mend = () => c.unroute(U); await cut();
    const set = (p, path, v, f = 'setDoc') => L.run(p, 'cloud', `(m,a)=>Promise.race([m.${f}(a[0],a[1]),new Promise(f=>setTimeout(()=>f('slow'),3000))])`, [path, v]);
    await Promise.all([set(p, 'ai/zz-a', { t: 'P' }), set(q, 'ai/zz-b', { t: 'Q' })]);
    await Promise.all([set(p, 'ai/week', { p: { x: 1 } }, 'mergeDoc'), set(q, 'ai/week', { p: { y: 2 } }, 'mergeDoc')]);
    await set(q, 'ai/zz-same', { t: 'old' }); await set(p, 'ai/zz-same', { t: 'new' });
    const keys = () => q.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('kokugo16.cloudq')).map(([k, v]) => [k, JSON.parse(v).map(x => x.path)]));
    let k = await keys(); ok('兩個分頁各有一份隊伍，都沒有被蓋掉', k.length === 2 && k.flatMap(x => x[1]).sort().join() === 'ai/week,ai/week,ai/zz-a,ai/zz-b,ai/zz-same,ai/zz-same', k);
    ok('未送達的份數包括另一分頁', await L.run(p, 'cloud', 'm=>m.unsentDocs()') === 4, await L.run(p, 'cloud', 'm=>m.unsentDocs()'));
    await q.close(); await wait(800); k = await keys0(); async function keys0() { return p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('kokugo16.cloudq')).map(([k, v]) => [k, JSON.parse(v).map(x => x.path + ':' + JSON.stringify(x.data))])); }
    ok('一個分頁關掉，另一個接手它的隊伍；同一份以後寫的為準', k.length === 1 && k[0][1].some(x => x.startsWith('ai/zz-b')) && k[0][1].filter(x => x.startsWith('ai/zz-same')).join() === 'ai/zz-same:{"t":"new"}', k);
    await p.reload(); await p.waitForFunction(() => !document.querySelector('#boot')); await wait(500); k = await keys0(); ok('重新整理後仍在，只有一份', k.length === 1 && k[0][1].length >= 4, k);
    await mend(); await p.evaluate(() => dispatchEvent(new Event('online')));
    ok('恢復後全部補交', await until(async () => (await L.doc('ai/zz-a'))?.t === 'P' && (await L.doc('ai/zz-b'))?.t === 'Q' && (await L.doc('ai/zz-same'))?.t === 'new', 30000), await L.docs('ai/'));
    ok('同時建立的一份合併在一起', await until(async () => { const d = await L.doc('ai/week'); return d?.p?.x === 1 && d?.p?.y === 2; }), await L.doc('ai/week'));
    ok('送完之後本機不留', await until(async () => !(await keys0()).length), await keys0());
    // 另一部裝置先建立，這裏以為未有
    await p.evaluate(async () => { const { api } = await import('./js/cloud.js'); await api('/v1/data', { body: { ops: [{ op: 'set', path: 'ai/other', data: { p: { far: 1 } } }] } }); });
    await set(p, 'ai/other', { p: { here: 2 } }, 'mergeDoc'); ok('以為未有而另一部裝置剛建立：合併，不是蓋掉', await until(async () => { const d = await L.doc('ai/other'); return d?.p?.far === 1 && d?.p?.here === 2; }), await L.doc('ai/other'));
    // 兩頁都開着、都離線，恢復後各自送
    const r = await L.page(c); await L.run(r, 'cloud', 'm=>m.listDocs("ai/")'); await cut(); await set(p, 'ai/zz-c', { t: 1 }); await set(r, 'ai/zz-d', { t: 2 }); await mend(); for (const x of [p, r]) await x.evaluate(() => dispatchEvent(new Event('online')));
    ok('兩頁都開着時各自補交', await until(async () => await L.doc('ai/zz-c') && await L.doc('ai/zz-d'), 30000)); ok('不留', await until(async () => !(await keys0()).length));
    // 登出並清走
    await cut(); await set(p, 'ai/zz-e', { t: 1 }); await L.run(p, 'cloud', 'm=>m.logout(false,true)'); await wait(300); ok('登出並清走，隊伍一併清走', !(await keys0()).length, await keys0());
    await L.end();
  },
};
const want = process.argv[2], names = Object.keys(PARTS);
if (want) { if (!PARTS[want]) throw new Error('只有：' + names.join(' ')); await PARTS[want](await lab((+process.env.BASE || 18960) + names.indexOf(want) * 3)); } else {
  const codes = await Promise.all(names.map(n => new Promise(f => { let out = ''; const c = spawn(process.execPath, [fileURLToPath(import.meta.url), n], { stdio: ['ignore', 'pipe', 'pipe'] }); for (const s of [c.stdout, c.stderr]) s.on('data', d => { out += d; }); c.on('exit', code => { console.log(`\n— ${n}\n${out.trim()}`); f(code); }); })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
