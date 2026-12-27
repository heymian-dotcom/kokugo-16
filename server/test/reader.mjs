// node test/reader.mjs — 真的網頁及登入，攔截兩個模型的回覆，不收費。
import { lab, brain } from './lab.mjs';
process.env.CLAUDE = '1';
const L = await lab(+process.env.BASE || 19220);
const { ok, until, go } = L;
try {
  const p = await L.device();
  const click = sel => p.locator(sel).first().click();
  const act = k => click(`[data-act="${k}"]`), tutor = k => click(`#tutor [data-do="${k}"]`);
  await go(p,'u-e1-kabu','.companion');
  ok('指定版本另列', (await L.text(p)).includes('指定版本全文'));
  await click('.companion a'); await p.waitForSelector('.folio');
  ok('訪客只讀課文', await p.locator('[data-act=read-tutor]').count() === 0);
  await go(p,'t-ao211','.folio');
  await act('expand'); await click('.next'); await click('.next');
  await act('typeset'); await act('bookmark');
  ok('書籤記住詞的位置', await L.store(p,'(_,s)=>s.prog["t-ao211"].bookmarks[0].token > 0'));
  const spot = () => p.locator('#txt').evaluate(e => {
    const r = e.getBoundingClientRect(), vertical = e.classList.contains('v');
    return Array.from(e.words).findIndex(w => {
      const a = w.getBoundingClientRect();
      return vertical ? a.left < r.right-2 : a.bottom > r.top+2;
    });
  });
  const before = await spot();
  ok('每次只翻一頁', await p.locator('#txt').evaluate(e => Math.abs(e.scrollLeft) <= 2*e.clientWidth+1));
  await click('.type-panel [data-act=vert]');
  await p.selectOption('.type-panel [data-arg=paper]','night');
  ok('直排轉橫排及換紙色後仍然看得見原來的詞', Math.abs(before - await spot()) < 25);
  await act('typeset'); await click('.next');
  ok('橫排記住進度', await until(() => L.store(p,'(_,s)=>s.prog["t-ao211"].x > 0')));
  await p.reload(); await p.waitForSelector('.folio[data-paper=night]');
  ok('恢復到書內', await p.locator('#txt').evaluate(e => e.scrollTop > 0));
  await go(p,'u-j2-makura','[data-koten]');
  await act('read-koten'); await p.waitForSelector('.focused [data-koten]'); await act('shrink');
  ok('古文可回到譯文', !(await p.locator('[inert],[data-behind],.focused').count()));
  await L.setup(p);
  let broken = true;
  const evidence = 'ある日の暮方の事である。', quote = '夕方';
  const seen = await brain(L,p.context(),b => {
    if (b.task !== 'reader-tutor') return;
    if (JSON.stringify(b.schema || b.text.format.schema).includes('taskJa')) return { evidence, taskJa:'いつですか。', hint:'看第一句' };
    if (b.claude && broken) return {__error:'upstream_quota'};
    return {evidence, quote, comment:b.claude ? '語感建議' : '讀解建議', revision:'夕方です。', next:'根拠は何ですか。', point:{ k:'讀解根據', what:'能判斷時間', quote, fix:'', ok:true }};
  });
  await go(p,'t-rashomon','.folio');
  await act('expand'); await act('read-tutor'); await p.waitForSelector('[data-do=ask-gpt]');
  ok('開啟不會送課文', !seen.length);
  await tutor('ask-gpt'); await p.fill('#tutor-a','夕方です。'); await tutor('submit');
  await p.waitForSelector('[data-do=retry-claude]');
  ok('Claude 失敗，GPT 結果仍在', (await L.text(p,'#tutor')).includes('讀解建議'));
  broken = false; const count = seen.length;
  await tutor('retry-claude'); await p.waitForSelector('[data-do=follow-claude]');
  ok('只補欠的評語，不互相抄答案', seen.length === count+1 && seen.at(-1).claude && !JSON.stringify(seen.at(-1)).includes('讀解建議'));
  await tutor('save-gpt'); ok('可把一點寫入病歷', await until(async () => (await L.text(p,'#tutor')).includes('已記入病歷')));
  await tutor('follow-claude'); ok('追問可以直接作答', (await L.text(p,'#tutor')).includes('根拠は何ですか。') && !await p.inputValue('#tutor-a'));
  await tutor('close');
  await act('folio-voice'); await p.waitForSelector('#dock .dk');
  ok('朗讀列在課文下方',await p.evaluate(() => {
    const dock = document.querySelector('#dock'), b = document.querySelector('#txt');
    return !dock.inert && b.getBoundingClientRect().bottom <= dock.getBoundingClientRect().top;
  }));
  await act('narrate.echo'); await act('narrate.recital');
  ok('整句讀完輪到學生', await until(async () => (await L.text(p,'#dock')).includes('到你跟讀'), 15000));
  await act('narrate.replay'); await act('narrate.close');
  await act('shrink'); await L.end();
} catch(e) { await L.crash(e); process.exit(1); }
