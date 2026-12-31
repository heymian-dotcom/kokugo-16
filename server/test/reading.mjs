// node test/reading.mjs — 網站的預設：以讀課文為主，習題收起。包括課文旁邊老師的提問、讀完算完成、足跡、總覽、打開和收起習題。不連外，不收費。
import { lab } from './lab.mjs';
const L = await lab(+process.env.BASE || 19260), { ok, until, go, part } = L;
try {
  const p = await L.device({ read: true, isMobile: true, hasTouch: true }), t = (sel = '#main') => L.text(p, sel), tap = sel => p.locator(sel).first().tap(), n = sel => p.locator(sel).count(), prog = id => L.store(p, '(_,s,a)=>s.prog[a]||null', id);
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  part('教室'); const home = await t(); ok('教室以課文為主，沒有時間割、測驗、宿題', home.includes('小学一年生讀甚麼') && !/時間割|測驗|宿題|溫習|分合格/.test(home), home.slice(0, 600)); ok('導覽最後一格是足跡', await t('[data-nav=report]') === '足跡');
  await tap('.cta a'); await p.waitForSelector('#main .tabs, #main [role=tablist]'); ok('由黑板直接去到課文', (await p.evaluate(() => location.hash)).startsWith('#u-e1-'));

  part('課文和老師的提問'); await go(p, 'u-e4-gon', '.folio'); const tabs = () => p.locator('#main [role=tab]').allInnerTexts(); ok('只有課文、日本課堂、語句三頁', (await tabs()).join() === '課文,日本課堂,語句', await tabs());
  ok('課文頁沒有答題框和練習按鈕', !await n('#main textarea') && !await n('[data-act="coach.here"], [data-act=recite], [data-act=read-tutor]')); const marks = await n('#txt .hatsu'); ok('課文裏標出老師提問的地方', marks >= 4, marks);
  ok('標記不會混入課文文字', await p.evaluate(() => !document.querySelector('#txt').textContent.includes('問') && [...document.querySelectorAll('.hatsu')].every(b => !b.textContent)));
  await p.locator('.hatsu').first().scrollIntoViewIfNeeded(); await tap('.hatsu'); await p.waitForSelector('#sheet[open]'); const s = await t('#sheet'); ok('點開看到問題，答案先收起', s.includes('老師在這裏會問') && s.includes('ごんは、どんなきつねですか') && !await p.locator('#sheet details p').first().isVisible(), s);
  await tap('#sheet summary'); ok('再點就看到學生的答法和老師的用意', (await t('#sheet')).includes('一人ぼっち') && (await t('#sheet')).includes('老師想帶出甚麼')); await L.shot(p, 'reading-ask', false); await tap('[data-act=close-sheet]');
  const hit = await p.locator('.hatsu').first().evaluate(b => { const r = b.getBoundingClientRect(), f = (x, y) => document.elementFromPoint(x, y)?.closest('.hatsu') === b; return f(r.x - 6, r.y + r.height / 2) && f(r.x + r.width / 2, r.bottom + 9); }); ok('手指點得中（範圍比字大）', hit);
  await p.locator('#txt .hatsu ~ .t').first().evaluate(e => e.click()); await p.waitForSelector('#sheet[open]'); ok('標記後面的字照樣查得到', (await t('#sheet')).length > 10 && !(await t('#sheet')).includes('老師在這裏')); await tap('[data-act=close-sheet]');
  await tap('.tool [data-act=vert]'); ok('改橫排，標記仍在', await n('#txt.h .hatsu') === marks || await n('#txt:not(.v) .hatsu') === marks); await tap('.tool [data-act=vert]');
  await tap('[data-act=expand]'); await p.waitForSelector('.focused'); await p.locator('.hatsu').nth(1).scrollIntoViewIfNeeded(); await p.locator('.hatsu').nth(1).tap(); ok('專注閱讀時一樣點得開', await until(async () => (await t('#sheet')).includes('老師在這裏會問'))); await tap('[data-act=close-sheet]');
  await tap('[data-act=typeset]'); await tap('.type-panel [data-act=asks]'); ok('可以收起標記', await until(async () => !await n('.hatsu'))); if (!await n('.type-panel [data-act=asks]')) await tap('[data-act=typeset]'); await tap('.type-panel [data-act=asks]'); ok('再顯示', await until(async () => await n('.hatsu') === marks)); await p.keyboard.press('Escape'); if (await n('.focused')) await tap('[data-act=shrink]');

  part('讀完之後看日本課堂'); await tap('[data-act=finish]'); await until(async () => (await t()).includes('老師問甚麼，學生怎樣答')); const cls = await t(); ok('課堂頁講日本老師怎樣教', ['這一課想學生學到甚麼', '這幾堂課怎樣上', '黑板上寫了甚麼', '讀懂這一課的背景', '放學之後，學生要做甚麼'].every(x => cls.includes(x)), cls.slice(0, 400)); ok('學生的答法直接看得到，沒有答題框', cls.includes('一人ぼっちで森の中の穴に') && !await n('.q textarea') && !await n('[data-act=see-again], [data-act=ask-q]')); ok('讀完就算讀過', (await prog('e4-gon'))?.rd > 0); ok('不會橫向溢出', await wide() <= 0, await wide()); await L.shot(p, 'reading-class');
  await go(p, 'u-h2-dearu'); const g0 = await t(); await go(p, 'u-h2-dearu--class'); ok('只有導讀的作品也有課堂頁', g0.length > 200 && (await t()).includes('老師問甚麼') && !await n('.q textarea'));
  await go(p, 'u-e4-shinbun'); ok('寫作課先看題目、範文和評法，原稿用紙收起', (await t()).includes('學生寫得好是甚麼樣子') && !await p.locator('.genko').isVisible()); await tap('details:has(.genko) summary'); await p.fill('.genko', 'きのう友だちと公園であそびました。'); ok('想寫也可以打開來寫，會自動儲存', await until(() => L.store(p, "(_,s)=>/公園/.test(s.notes['w-e4-shinbun']?.text)")));
  await go(p, 'u-e1-kabu--test'); ok('舊連結仍然去得到測驗', (await tabs()).includes('測驗')); await go(p, 'u-e1-kabu'); ok('離開後測驗頁收起', !(await tabs()).includes('測驗'), await tabs());

  part('圖書室'); await go(p, 't-gon', '.folio'); ok('圖書室的課文也有老師的提問', await n('.hatsu') === marks); ok('可以去看課堂怎樣教', await n('a[href="#u-e4-gon--class"]') >= 1); await go(p, 't-ao211', '.folio'); ok('延伸閱讀沒有提問', !await n('.hatsu'));
  await p.evaluate(() => { location.hash = 't-gon'; }); await p.waitForSelector('.folio'); await tap('.next'); await until(async () => (await prog('t-gon'))?.x > 0);

  part('足跡、學年、總覽'); await go(p, 'report'); const r = await t(); ok('足跡列出讀過的字和課', /讀過的字\s*[1-9]/.test(r) && r.includes('最近讀的') && r.includes('1／174') && !r.includes('通知表\n知識'), r.slice(0, 300)); ok('月曆記到今天讀過', await L.store(p, "(s)=>s.active(new Date(Date.now()-4*36e5).toLocaleDateString('sv'))>1")); await L.shot(p, 'reading-trail');
  await go(p, 'room'); ok('讀到一半的課文排在教室', (await t()).includes('讀到一半') && (await t()).includes('ごんぎつね'), (await t()).slice(0, 500)); await L.shot(p, 'reading-room');
  await go(p, 'year-e4'); ok('學年頁先講學甚麼和讀甚麼，考試摺起', (await t()).includes('這一年要學會甚麼') && !await p.locator('a[href^="#exam-"]').first().isVisible()); ok('學年頁不會橫向溢出', await wide() <= 0); await L.shot(p, 'reading-year');
  await go(p, 'project-j'); ok('總覽直接去到初中一段', await until(() => p.evaluate(() => Math.abs(document.querySelector('#st-j').getBoundingClientRect().top) < 200))); ok('總覽有四個階段、比較表、十六篇', (await t()).includes('同一種文章，三個階段怎樣加深') && await n('.route li') === 16); ok('總覽不會橫向溢出', await wide() <= 0); await L.shot(p, 'reading-project');

  part('打開和收起習題'); await go(p, 'u-e4-gon--class'); await tap('[data-act=drill-mode][data-arg="1"]'); ok('打開後五頁都在，答題框回來', await until(async () => (await tabs()).length === 5 && await n('.q textarea') > 2)); ok('導覽改為成績', await t('[data-nav=report]') === '成績'); await go(p, 'room'); ok('教室有時間割', (await t()).includes('時間割'));
  await go(p, 'prefs'); await p.selectOption('#drill', ''); ok('設定可以收起', await until(async () => await t('[data-nav=report]') === '足跡') && !await n('#newKanji')); await p.reload(); await p.waitForFunction(() => !document.querySelector('#boot')); ok('重新整理後仍然記得', await L.store(p, '(_,s)=>s.prefs.drill===false'));

  part('擁有者'); await L.setup(p); await p.tap('[data-act=setup-done]'); await go(p, 'ai', '.shoku'); const a = await t(); ok('職員室以讀和聽為先，練習收起', a.indexOf('精讀與提問') > 0 && a.indexOf('精讀與提問') < a.indexOf('通勤電台') && !await p.locator('a[href^="#drill"]').first().isVisible(), a.slice(0, 500)); ok('建議的是接着讀', a.includes('接着讀「ごんぎつね')); await L.shot(p, 'reading-ai');
  await go(p, 'u-e4-gon', '.folio'); ok('登入後課文頁仍然簡潔', await n('[data-act="narrate.page"]') === 1 && !await n('[data-act=read-tutor], [data-act="coach.here"], #main textarea')); await go(p, 'u-e4-gon--class'); ok('課堂頁只留問老師一個輸入欄', await n('#main textarea') === 1 && await n('#ask') === 1);
  await L.end();
} catch (e) { await L.crash(e); process.exit(1); }
