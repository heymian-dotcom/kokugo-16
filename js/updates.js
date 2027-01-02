// 目前版本來自已打開的文件。GitHub Pages 每次發佈都會重建 index.html，
// 即使只改 JS 或教材也會有新的 Last-Modified。開發伺服器可只用靜態版本。
import { $, html, put, raw } from './dom.js';
import { api, cloud, onCloud } from './cloud.js';
import { CLOUD } from './cloud-config.js';
import { flushNow, store } from './store.js';
import { live } from './live.js';

const marker = 'kokugo-release', key = 'kokugo16.pending-update';
const semver = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const pages = location.hostname.endsWith('.github.io');
const upgrade = 'd=$(mktemp -d) && git clone -q --depth 1 --filter=blob:none --sparse https://github.com/heymian-dotcom/kokugo-16 "$d" && git -C "$d" sparse-checkout set server && python3 "$d/server/setup.py" --update';
function version(number, date) {
  if (typeof number!=='string' || !semver.test(number)) throw Error('version');
  const stamp = pages ? Date.parse(date) : 0;
  if (!Number.isFinite(stamp)) throw Error('date');
  const build = stamp ? new Date(stamp + 8*3600000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','.') : '';
  return { number, stamp, label:'v' + number + (build ? ' · ' + build : '') };
}
const number = document.querySelector('meta[name="'+marker+'"]')?.content;
let current;
try { current = version(number, document.lastModified); }
catch { current = { number:number || '0.0.0', stamp:0, label:number ? 'v'+number : '未知' }; }

function compare(a,b) {
  const A = a.split('.'), B = b.split('.');
  for (let i=0;i<3;i++) if (+A[i] !== +B[i]) return +A[i] - +B[i];
  return 0;
}
// 同一次發佈在不同 GitHub Pages 節點上可有數秒差異，甚至橫跨分鐘。
// 主版號不同一律按版號比較；同一版號才容許節點時間差。
function order(a,b=current) {
  const delta=a.stamp-b.stamp;
  return compare(a.number,b.number) || (Math.abs(delta)<15000 ? 0 : delta);
}

let site, backend, checking = false, applying = false, checked = 0, message = '', restored = '';
const fresh = () => !!site && order(site)>0;
const clock = t => new Date(t).toLocaleTimeString('zh-HK',{hour:'2-digit',minute:'2-digit',hour12:false});
const badge = (msg,warn) => html`<span class="release-tag ${warn ? 'warn' : ''}">${msg}</span>`;

export function restoreUpdate() {
  const url = new URL(location.href);
  if (!url.searchParams.has('k16-update')) {
    try { sessionStorage.removeItem(key); } catch { /* 此瀏覽器不提供暫存 */ }
    return;
  }
  const id = url.searchParams.get('k16-update');
  url.searchParams.delete('k16-update');
  history.replaceState(history.state,'',url);
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    sessionStorage.removeItem(key);
    if (!saved || id !== saved.id || saved.who !== store.who || saved.cut !== store.cut || Date.now()-saved.at>600000) return;
    Object.assign(live,saved.live);
    const match = saved.target ? order(saved.target)===0 : saved.label===current.label;
    restored = match ? '已更新至 ' + current.label : '載入的版本與預期不同，請再檢查更新。';
  } catch { restored = '請重新檢查目前版本。'; }
}

function serverView() {
  if (!cloud.allowed) return '';
  if (!backend) return html`<div class="release-server note">按「檢查更新」亦會連接 AI 後端查看狀態，毋須使用 AI 額度。</div>`;
  const { version:v, target, ready, error, busy, details } = backend;
  const old = v && target && compare(target,v)>0;
  return html`<div class="release-server">
    <div class="row sp"><b>AI 後端${v ? '　v'+v : ''}</b>
    ${busy ? html`<span class="think">檢查中</span>` : badge(error ? '未能連線' : ready ? '連線正常' : '未設定擁有者',error || !ready)}</div>
    ${busy ? '' : error ? html`<p class="note">未能取得後端狀態，請稍後重試。仍可使用課文和裝置朗讀。</p>` : html`
      <p class="note">${old ? '可更新至 v'+target+'。' : !target ? '暫時查不到後端最新版本。' : compare(target,v)===0 ? '已是最新版本。' : '目前版本比網站列出的更新。'}${compare(v,'1.1.0')<0 ? '此版本未支援 Claude。' : ''}${compare(v,'1.2.0')<0 ? html`更新後可以<a href="guide.html#google">改用 Google 帳戶登入</a>。` : ''}</p>
      ${details && cloud.in ? html`<p class="note">${details}</p>` : ''}
      ${old ? html`<details><summary>如何更新後端</summary>
       <p>網站擁有者可用 Google Cloud 帳戶開啟 Cloud Shell，貼上以下指令更新後端。現有金鑰、登入和學習記錄會保留。</p>
       <textarea id="upgrade-cmd" readonly aria-label="Cloud Shell 更新指令" rows="4" spellcheck="false">${upgrade}</textarea>
       <div class="row"><button data-act="copy-upgrade">複製後端更新指令</button>
       <a class="btn" href="https://shell.cloud.google.com/?show=terminal" target="_blank" rel="noopener noreferrer">開啟 Cloud Shell ↗</a></div>
       <p>如果要同時加入 Claude 金鑰，請改用<a href="guide.html#claude" target="_blank" rel="noopener">選單第 6 項</a>。</p>
       <p>完成後回來再按「檢查更新」。</p></details>` : ''}
      ${ready ? html`<p class="note">要驗證模型和朗讀，請${cloud.in ? html`<a href="#aitest">執行 AI 自我測試</a>` : html`<a href="#login">以擁有者登入</a>`}。</p>` : html`<a href="guide.html#s2">設定擁有者</a>`}
    `}
  </div>`;
}
function contents() {
  const state = checking ? '檢查中…' : applying ? '更新中…' : !site ? '尚未確認' : fresh() ? '有新版本' : order(site)<0 ? '網站同步中' : '已是最新版本';
  return html`<div class="row sp"><h2>國語十六年</h2><span aria-live="polite">${badge(state, fresh() || !site && !!message)}</span></div>
    <dl><div><dt>目前版本</dt><dd>${current.label}</dd></div>
    ${site && order(site)!==0 ? html`<div><dt>網站版本</dt><dd>${site.label}</dd></div>` : ''}</dl>
    ${restored ? html`<p class="release-msg" role="status">${restored}</p>` : ''}
    ${message ? html`<p class="note" role="status">${message}</p>` : ''}
    ${fresh() ? html`<p class="note">確認後會重新載入網頁，保留學習記錄、書籤和設定。請先完成正在進行的錄音或課堂。</p>` : ''}
    <div class="row">
      ${fresh() ? html`<button class="pri" data-act="apply-update" ${raw(checking || applying ? 'disabled' : '')}>${applying ? '正在更新…' : '確認更新'}</button>` : ''}
      <button data-act="check-update" ${raw(checking || applying || backend?.busy ? 'disabled' : '')}>檢查更新</button>
      ${checked && !fresh() ? html`<span class="note">上次檢查　${clock(checked)}</span>` : ''}
    </div>
    ${serverView()}`;
}
export const versionPanel = () => html`<section id="release" aria-label="版本與更新">${contents()}</section>`;
const roomLink = () => html`<a href="#prefs">${fresh() ? '有新版本 · 查看更新' : '國語十六年 ' + current.label}　›</a>`;
export const roomVersion = () => html`<div id="room-version">${roomLink()}</div>`;

function draw() {
  const el=$('#release');
  if (el) {
    const open=[...el.querySelectorAll('details')].map(d=>d.open);
    put(el,contents());
    el.querySelectorAll('details').forEach((d,i)=>{ if (open[i]) d.open=true; });
  }
  put($('#room-version'),roomLink());
  const b=$('[data-nav=prefs]');
  b?.classList.toggle('has-update',!!fresh());
  b?.setAttribute('aria-label', fresh() ? '設定，有新版本' : '設定');
}

// 只連到本站及固定的 Cloud Run 狀態頁，不夾帶登入資料。
async function get(path, read, cache='no-store', wait=12000, allow404=false) {
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),wait);
  try {
    const r=await fetch(path,{cache,credentials:'omit',signal:controller.signal,referrerPolicy:'no-referrer',redirect:'error'});
    if (allow404 && r.status===404) return null;
    if (!r.ok) throw Error('network');
    return await read(r);
  } finally { clearTimeout(timer); }
}
function latest() {
  return get('index.html?k16-check='+Date.now(),async r=>{
    const source=await r.text();
    const found=source.match(/<meta name="kokugo-release" content="([0-9.]+)">/);
    if (!found) throw Error('index');
    return version(found[1],r.headers.get('Last-Modified'));
  });
}
// 只有登入者主動檢查才讀取帳戶及模型清單。清單可能由伺服器快取，不能當作推論測試。
async function services() {
  const [me,models]=await Promise.all(['/v1/me','/v1/models'].map(path=>api(path,{wait:20000}).catch(()=>null)));
  const account=!me ? '未能核對登入' : me.media ? '已登入，已設定媒體儲存' : '已登入，未設定媒體儲存';
  if (!Array.isArray(models)) return account+'。未能取得模型清單。';
  const { CLAUDE }=await import('./claude.js');
  return account+'。'+(models.some(m=>/^gpt-/.test(m)) ? '已取得 GPT 模型清單' : '清單沒有 GPT 模型')+
    (models.includes(CLAUDE) ? '，已設定 Claude。' : '，未見 Claude。');
}
onCloud(()=>{ backend=null; draw(); });
async function checkBackend() {
  if (backend?.busy || !cloud.allowed) return;
  const pending=backend={busy:true}; draw();
  const read=r=>r.json();
  const [health, pkg, details]=await Promise.all([
    get(CLOUD+'/v1/status',read,'no-store',20000).catch(()=>null),
    get('server/package.json?k16-check='+Date.now(),read).catch(()=>null),
    cloud.in ? services().catch(()=>'未能核對 AI 服務。') : null,
  ]);
  if (pending!==backend) return;
  backend=health?.ok===true && typeof health.ready==='boolean' && typeof health.version==='string' && semver.test(health.version)
    ? {version:health.version,ready:health.ready,details,target:typeof pkg?.version==='string' && semver.test(pkg.version) ? pkg.version : ''}
    : {error:true};
  draw();
}
async function check(manual=false) {
  if (applying) return;
  if (manual) { restored=''; checkBackend(); }
  if (checking) return;
  checking=true; message=''; draw();
  try {
    site=await latest(); checked=Date.now();
    if (order(site)<0) message='網站暫時回傳較早的版本，稍後再試。';
  } catch { site=null; message='未能查到最新版本。請確認網絡連線後再試。'; }
  checking=false; draw();
}

// 頁面重新整理不一定會重取模組。先重新驗證本頁實際載入的本地程式及樣式。
// 不動其他網站、個人資料、離線聲音或任何儲存區的其餘內容。
async function refreshFiles() {
  const root=new URL('./',location.href).href;
  const core=new Set(['./','index.html','js/boot.js','js/app.js','css/app.css','data/index.json']);
  const files=new Set(core);
  for (const entry of performance.getEntriesByType('resource')) {
    if (!entry.name.startsWith(root)) continue;
    const path=entry.name.slice(root.length).split('?')[0];
    if (/^(js|css)\/[\w-]+\.(js|css)$/.test(path)) files.add(path);
  }
  const list=[...files];
  await Promise.all(Array.from({length:6},async ()=>{
    while(list.length) {
      const path=list.pop();
      await get(path,async r=>{
        const text=await r.text();
        if (path==='./' || path==='index.html') {
          if (!text.includes('<meta name="kokugo-release"')) throw Error('index');
          return;
        }
        if (!text.length || /^\s*</.test(text)) throw Error('asset');
        if (path==='data/index.json' && !Array.isArray(JSON.parse(text).units)) throw Error('index');
      },'reload',20000,!core.has(path));
    }
  }));
}
async function apply() {
  if (!fresh() || applying || checking) return;
  const target=site;
  applying=true; message=restored=''; draw();
  try {
    await refreshFiles();
    const actual=await latest();
    if (order(actual,target)!==0) { site=actual; message='發佈版本剛有變動，請核對後再確認。'; return; }
    if (!$('#release')) return;
    flushNow();
    if (store.lsBad) throw Error('save');
    const id=Date.now().toString(), url=new URL(location.href);
    try { sessionStorage.setItem(key,JSON.stringify({id,at:Date.now(),who:store.who,cut:store.cut,target,live})); }
    catch { throw Error('save'); }
    url.searchParams.set('k16-update',id);
    location.replace(url);
  } catch(e) {
    message=e.message==='save' ? '未能儲存學習進度，已暫停更新。請先下載備份。' : '未能下載完整更新，仍使用目前版本。請稍後再試。';
  } finally { applying=false; draw(); }
}
async function copyUpgrade(_,button) {
  try { await navigator.clipboard.writeText(upgrade); button.textContent='已複製指令'; }
  catch { const box=$('#upgrade-cmd'); if (box) { box.focus(); box.select(); button.textContent='請手動複製已選文字'; } }
}
export const updateActs = { 'check-update':()=>check(true), 'apply-update':apply, 'copy-upgrade':copyUpgrade };
export function startUpdates() {
  if (window.claude?.use) return;
  check();
  const resume=()=>{ if (!document.hidden && Date.now()-checked>15*60000) check(); };
  document.addEventListener('visibilitychange',resume);
  addEventListener('online',()=>{ if (!site) check(); else resume(); });
  addEventListener('pageshow',e=>{ if (e.persisted) resume(); });
  addEventListener('hashchange',()=>{ if (location.hash==='#prefs') resume(); });
}
