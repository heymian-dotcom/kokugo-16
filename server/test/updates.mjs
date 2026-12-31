// node test/updates.mjs — 模擬 GitHub Pages 連續發佈兩次，使用真實的網頁和讀寫進度。
import { lab } from './lab.mjs';
import { resolve, sep } from 'node:path';
import { readFile } from 'node:fs/promises';

process.env.CLAUDE = '1';
const L = await lab(+process.env.BASE || 19325);
const { ok } = L;
try {
  const origin = 'https://kokugo-test.github.io', root = resolve(L.HERE,'..') + sep;
  const p = await L.b.newPage({ viewport:{ width:390,height:844 }, isMobile:true, hasTouch:true });
  p.setDefaultTimeout(12000);
  let stamp = Date.UTC(2026,4,3,1,2,59), version='1.4.0', offline=false, broken=false, calls=0, health=0;
  p.on('pageerror',e=>L.errs.push(e.message));
  await p.route('**/*',async r=>{
    const req=r.request(), u=new URL(req.url());
    if (u.hostname.endsWith('.run.app')) {
      calls++;
      if (u.pathname!=='/v1/status' || req.headers().authorization) return r.abort();
      health++;
      if (offline) return r.abort();
      return r.fulfill({ headers:{'access-control-allow-origin':origin},json:{ok:true,ready:true,version:'1.0.0'} });
    }
    if (u.origin!==origin) return r.abort();
    if (offline && u.searchParams.has('k16-check')) return r.abort();
    const file=u.pathname.replace(/^\/kokugo-16\//,'') || 'index.html', path=resolve(root,file);
    if (!path.startsWith(root) || broken && file==='css/app.css') return r.abort();
    // 重新載入與檢查版本分別由不同節點回應。
    const skew=u.searchParams.has('k16-update') ? 3000 : 0;
    const headers={'Last-Modified':new Date(stamp + skew).toUTCString()};
    if (file==='index.html') {
      const source=(await readFile(path,'utf8')).replace(/kokugo-release" content="[0-9.]+"/,'kokugo-release" content="'+version+'"');
      return r.fulfill({body:source,contentType:'text/html; charset=utf-8',headers});
    }
    return r.fulfill({path,headers});
  });
  const check=()=>p.click('[data-act=check-update]'), apply=()=>p.click('[data-act=apply-update]');
  const release=p.locator('#release');
  const wait=t=>release.getByText(t,{exact:false}).first().waitFor();
  await p.goto(origin+'/kokugo-16/#room');
  await p.locator('#room-version a').click();
  await wait('已是最新版本');
  ok('教室和設定顯示這次發佈的版本', (await release.innerText()).includes('v1.4.0 · 20260503.090259'));
  ok('訪客不會自動連後端',!calls);
  await p.fill('#name','青空'); await p.locator('#name').blur();
  await L.store(p,"s=>s.saveItem('prog','t-ao211',{part:0,x:0.31,bookmarks:{0:{token:75}}})");
  await p.evaluate(async()=>{const {live}=await import('./js/live.js'); live.drafts.haiku='夏の雲'; live.quiz.demo={a:{0:'の'}};});
  const old=stamp;
  for (const skew of [-3000,3000]) {
    stamp=old+skew;
    await check(); await p.waitForSelector('[data-act=check-update]:enabled');
    ok('容許發佈節點偏差 '+skew, (await release.innerText()).includes('已是最新版本') && !await p.locator('[data-act=apply-update]').count());
  }
  stamp=old+86400000;
  await check(); await wait('有新版本'); await wait('可更新至');
  ok('同一版號重新發佈，確認前仍然是舊版', (await release.innerText()).includes('20260503.090259') && (await release.innerText()).includes('20260504.090259'));
  ok('正確標示後端落後，沒有調用付費服務',health===3 && calls===3 && (await release.innerText()).includes('未支援 Claude'));
  await release.locator('summary').click();
  ok('後端更新指令只指定更新', (await p.inputValue('#upgrade-cmd')).endsWith(' --update'));
  for (const width of [320,390,810]) {
    await p.setViewportSize({width,height:780});
    ok('設定頁寬度 '+width,await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  broken=true;
  await apply(); await wait('未能下載完整更新');
  ok('下載不完整不重新載入', (await p.inputValue('#name'))==='青空');
  broken=false; stamp+=3600000;
  await apply(); await wait('發佈版本剛有變動');
  ok('中途有另一個版本要再次確認',!(new URL(p.url())).search);
  await apply(); await wait('已更新至');
  await wait('已是最新版本');
  ok('更新後返回設定，沒有循環刷新',p.url()===origin+'/kokugo-16/#prefs' && !await p.locator('[data-act=apply-update]').count());
  ok('名字、書籤和作答仍在',await L.store(p,"(_,s)=>s.prefs.name==='青空'&&s.prog['t-ao211'].bookmarks[0].token===75") && await p.evaluate(async()=>{
    const {live}=await import('./js/live.js');
    return live.drafts.haiku==='夏の雲' && live.quiz.demo.a[0]==='の' && !sessionStorage.getItem('kokugo16.pending-update');
  }));
  stamp=old; await check(); await wait('網站同步中');
  ok('不降級',!await p.locator('[data-act=apply-update]').count());
  offline=true; await check(); await wait('未能查到最新版本'); await wait('未能取得後端狀態');
  ok('斷線不誤報最新版',!(await release.innerText()).includes('已是最新版本'));
  offline=false; version='1.10.0'; await check(); await wait('有新版本');
  ok('語意版本用數字比較', (await release.innerText()).includes('v1.10.0'));
  const owner=await L.device();
  await L.setup(owner);
  await owner.route('**/server/package.json?*',r=>r.fulfill({json:{version:'1.2.0'}}));
  await L.go(owner,'prefs','#release');
  await owner.click('[data-act=check-update]');
  ok('登入後核對媒體設定和雙師模型清單',await L.until(async()=>{
    const t=await L.text(owner,'#release');
    return t.includes('已設定媒體儲存') && t.includes('已取得 GPT 模型清單') && t.includes('已設定 Claude');
  }));
  ok('檢查狀態沒有送出生成請求',!(await L.asked()).length && !(await L.asked('/v1/messages')).length);
  await L.end();
} catch(e) {await L.crash(e); process.exit(1);}
