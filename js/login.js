import { $, html, raw, put, toast, ago } from './dom.js';
import { cloud, api, prepare, login, setup, reauth, logout, addPasskey, deviceName, unsentDocs } from './cloud.js';
import { aiMessage } from './oai.js';
import { flushNow, forget, strays, unsent } from './store.js';
import { go } from './live.js';
// 擁有者登入、首次設定、登入與安全。後端設定了 Google 登入，就交給 signin.html；passkey 加密碼是舊方法，留作後備（#login-passkey）。
const HOME = 'heymian-dotcom.github.io/kokugo-16';

// 設定碼在網址的 # 後面，不會送到任何伺服器；一讀到就從網址列和瀏覽記錄拿走
let code = '';
function takeCode() { const m = location.hash.match(/^#setup-(.+)$/); if (!m) return; try { code = decodeURIComponent(m[1]).trim(); } catch { code = ''; } history.replaceState(history.state, '', location.pathname + location.search + '#setup'); }
takeCode(); addEventListener('hashchange', takeCode);

const MSG = {
  bad_login: '登入不成功。', passkey_cancelled: '沒有完成 passkey 確認，請再按一次。', passkey_exists: '這部裝置已經有這個網站的 passkey，不用再加。', passkey_none: '這個瀏覽器用不了 passkey，請改用新版的 Safari、Chrome 或 Edge。', passkey_domain: `這個網址不能使用 passkey，請由 ${HOME} 打開。`, passkey_failed: '裝置沒有交出 passkey，請再試一次。',
  setup_closed: '設定連結已經用過或過期。請重新執行部署程式，取得新的連結。', offline: '連不上後端，檢查網絡後再試。',
};
const say = e => e?.code === 'locked' ? `錯得太多次，暫時鎖定。${e.retry > 90 ? Math.ceil(e.retry / 60) + ' 分鐘' : Math.ceil(e.retry || 60) + ' 秒'}後再試。` : MSG[e?.code] ?? aiMessage(e);
/** 訊息直接寫入，不重畫整頁，否則已輸入的密碼會不見 */
const note = (id, t, bad) => { const e = $('#' + id); if (e) { e.className = bad ? 'red' : 'note'; e.textContent = t; } };
const lock = (id, on, t) => { const b = $('#' + id); if (b) { b.disabled = on; if (t) b.textContent = t; } };
/** 密碼管理程式要見到帳戶名稱才會把密碼和 passkey 存在同一項 */
const who = html`<input class="sr" type="text" name="username" autocomplete="username" value="國語十六年" readonly tabindex="-1" aria-hidden="true">`;
const field = (id, label, auto, more = '') => html`<label for="${id}">${label}</label><div class="pw"><input id="${id}" type="password" name="${id}" autocomplete="${auto}" maxlength="200" required autocapitalize="off" autocorrect="off" spellcheck="false" ${raw(more)}><button type="button" class="quiet" data-act="pw-show" data-arg="${id}" aria-pressed="false">顯示</button></div>`;
const page = (title, body) => html`<div class="band"><div class="in auth"><h1>${title}</h1>${body}</div></div>`;
const elsewhere = html`<p style="margin-top:12px">登入只可以在 ${HOME} 直接打開的頁面進行，不可以在別的網站或 app 內嵌的畫面登入。</p>`;

/** 預先取好 passkey 的 challenge，並在過期前更新。iOS 要求按下按鈕的一刻就叫出 Face ID，不能先等網絡 */
let warm = 0;
function keep(kind, body, id) {
  clearInterval(warm); let hold = 0; const f = () => document.hidden || !$('#' + id) || Date.now() < hold ? null : prepare(kind, body?.()).then(() => { if ($('#' + id)?.dataset.wait) { delete $('#' + id).dataset.wait; note(id, ''); } }, e => { note(id, say(e), true); hold = Date.now() + (e.retry || 0) * 1000; if (e.code === 'setup_closed') clearInterval(warm); });
  warm = setInterval(f, 20000); return f();
}

// —— 登入 ——
let state = '', old = false; // state：'' 未知、passkey、closed、down
const loginView = {
  async enter(arg) { state = ''; old = arg === 'passkey'; },
  render() {
    if (!cloud.allowed) return page('擁有者登入', elsewhere);
    if (cloud.in) return page('已經登入', html`<div class="row" style="margin-top:14px"><a class="btn pri" href="#room">回到教室</a><a class="btn" href="#security">登入與安全</a></div>`);
    if (state === 'closed') return page('擁有者登入', html`<p style="margin-top:12px">後端已經運作，但未有擁有者。請重新執行部署程式，它會設定好 Google 登入。</p><p><a href="guide.html#s2">看教程這一步</a></p>`);
    if (state === 'down') return page('擁有者登入', html`<p class="red" role="status" style="margin-top:12px">${err}</p><button class="pri" data-act="retry">再試一次</button>`);
    if (!state) return page('擁有者登入', html`<p class="think" style="margin-top:14px">正在連接後端</p>`);
    return page('擁有者登入', html`<p class="dim" style="margin-top:10px">AI 老師和跨裝置同步只給這個網站的擁有者使用。訪客不用登入，課文、字典、測驗全部照常。</p>
      <form data-submit="login">${who}${field('password', '密碼', 'current-password')}${yours()}<button class="pri wide" id="login-go">登入</button><p id="login-msg" class="note" role="status" data-wait="1">正在連接後端</p></form>
      <p class="note">按下後會先用 Face ID、指紋或裝置密碼確認 passkey，再核對密碼。</p>
      <details><summary>這部裝置沒有 passkey？</summary>${other}</details><p class="note" style="margin-top:14px">還未安裝 AI 老師？看<a href="guide.html">安裝教程</a>。${old ? html`<br><a href="signin.html">改用 Google 帳戶登入</a>` : ''}</p>`);
  },
  mount() {
    if (!cloud.allowed || cloud.in) return; if (state) return state === 'passkey' ? keep('login', null, 'login-msg') : null; const go = s => { state = s; loginView.draw(); };
    cloud.status().then(s => s.google && !(old && s.passkey) ? location.hash.startsWith('#login') && location.replace('signin.html') : go(s.passkey ?? s.ready ? 'passkey' : 'closed'), e => { err = say(e); go('down'); });
  },
  leave() { clearInterval(warm); },
};
/** 這部裝置可能有其他人用過：未登入時寫下的東西，要由本人決定併不併入自己的帳戶 */
const yours = () => { const n = strays(); return n ? html`<div class="ans"><label class="row" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="mine" checked><span>這部裝置有 ${n} 項未登入時留下的記錄，是我本人的，合併到我的帳戶</span></label><p class="note" style="margin:6px 0 0">如果有其他人用過這部裝置，就取消勾選：登入後，這部裝置的本機記錄（包括未傳到雲端的）會清走，改用雲端的一份。</p></div>` : ''; };
const other = html`<ul class="tips"><li><b>iPhone、iPad、Mac：</b>登入同一個 Apple 帳戶，並開啟 iCloud 鑰匙圈，passkey 會自動同步，直接登入便可。</li><li><b>Windows 或其他電腦：</b>按「登入」後，在瀏覽器的視窗選「使用手機或平板電腦」，用手機相機掃描 QR code。兩部裝置都要開着藍牙。</li><li>登入後，可以在「登入與安全」為這部電腦加一個 passkey，以後就不用拿手機。</li></ul>`;

// —— 首次設定 ——
const COMMON = /^(.)\1+$|^(0?123456789\d*|abcdefgh\w*|qwerty\w*|password\w*|iloveyou\w*|kokugo\w*)$/i;
const checks = (a, b) => [[[...a].length >= 12, `至少 12 個字元（現在 ${[...a].length} 個）`], [!!a && !COMMON.test(a) && new Set(a).size > 4, '不是常見密碼，也不是重複的字'], [!!a && a === b, '兩次輸入一樣']];
const list = (a, b) => html`${checks(a, b).map(([ok, t]) => html`<li class="${ok ? 'ok' : ''}">${ok ? '✓' : '・'} ${t}</li>`)}`;
let finished = false;
const setupView = {
  async enter() { takeCode(); },
  render() {
    if (!cloud.allowed) return page('設定擁有者', elsewhere);
    if (finished) return page('設定完成', html`<p style="margin-top:12px"><b>現在就記低密碼。</b>把它存入密碼管理程式，或者寫在紙上收好。後端只存了無法還原的雜湊，忘記了就沒有辦法找回，只可以重新執行部署程式再設定一次（學習記錄會保留）。</p><p>這部裝置的 passkey 已經登記。建議再加多一個在另一部裝置，萬一遺失手機仍可以登入。</p><div class="row"><button class="pri" data-act="setup-done">已記低，開始使用</button><a class="btn" href="#security">再加一個 passkey</a></div>`);
    if (!code) return page('設定擁有者', html`<p style="margin-top:12px">${cloud.in ? '已經設定好，不用再設定。' : '請用部署程式最後印出的設定連結打開。連結只可以用一次，過期後要重新執行部署程式。'}</p><div class="row"><a class="btn" href="#${cloud.in ? 'security' : 'login'}">${cloud.in ? '登入與安全' : '已經設定過，去登入'}</a></div>`);
    return page('設定擁有者', html`<p class="dim" style="margin-top:10px">先想好密碼，然後在這部裝置建立 passkey。以後登入兩樣都要。</p>
      <form data-submit="setup" novalidate>${who}${field('new-password', '密碼', 'new-password', 'data-input="pw" minlength="12" passwordrules="minlength: 12;"')}${field('new-password2', '再輸入一次', 'new-password', 'data-input="pw" minlength="12"')}<ul class="need" id="need">${list('', '')}</ul><p class="note">四五個不相關的詞連起來，比夾雜符號的短密碼更難猜，也更易記。</p>
      <label for="device">裝置名稱</label><input type="text" id="device" maxlength="40" value="${deviceName()}"><button class="pri wide" id="setup-go">建立 passkey 並完成設定</button><p id="setup-msg" class="note" role="status" data-wait="1">正在核對設定連結</p></form>`);
  },
  mount() { if (cloud.allowed && code && !finished) keep('setup', () => ({ code }), 'setup-msg'); },
  leave() { clearInterval(warm); finished = false; },
};

// —— 登入與安全 ——
let me = null, err = '', ask = null, making = false, limit = false, wiping = '';
const load = async () => { try { me = await api('/v1/me', { wait: 30000 }); err = ''; } catch (e) { err = say(e); } };
const usd = n => 'US$' + (n < 1 && n > 0 ? n.toFixed(3) : (+n || 0).toFixed(2));
const when = d => `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const at = t => { const n = typeof t === 'number' ? t : Date.parse(t); return n ? when(new Date(n)) : '—'; }, since = t => { const n = typeof t === 'number' ? t : Date.parse(t); return n ? ago(n) : '未用過'; };
/** 記帳的標籤 → 名稱；「photo-read」這類分步的，按前半歸類 */
const TASK = { mark: '批改記述題', redpen: '批改作文', review: '考卷講評', explain: '解釋課文', talk: '問老師', seidoku: '精讀', usage: '詞語用例', define: '生詞釋義', coach: '朗讀老師', cast: '分角色朗讀', speak: '朗讀聲音', transcribe: '聽寫', radio: '通勤電台', photo: '影相', enikki: '繪日記的批改', image: '繪日記和場景圖', drill: '補習班', seminar: 'ゼミ', taidan: '対談', karte: '面談', live: '即時語音課', selftest: '自我測試', other: '其他' }, taskName = k => TASK[k] || TASK[k.split('-')[0]] || '其他';
const EVENT = { setup: '首次設定', google_login: '用 Google 登入', reset: '重新設定擁有者', login: '登入', reauth: '再次確認身分', logout: '登出', logout_all: '登出所有裝置', passkey_added: '新增 passkey', passkey_removed: '刪除 passkey', session_removed: '登出一部裝置', password_changed: '更改密碼', limit_raised: '調高用量上限', bad_password: '密碼錯誤', locked: '密碼錯得太多次，暫時鎖定' };
/** 先試；後端說要再確認身分，就叫出確認表格，確認後接着做 */
async function guard(label, act, tap) { try { await act(); } catch (e) { if (e.code !== 'reauth_required') { toast(say(e)); return; } ask = { label, act, tap, google: !!me?.google }; securityView.draw(); $('#again')?.scrollIntoView({ block: 'center' }); $('#reauth-pw')?.focus({ preventScroll: true }); } }
const again = () => ask?.done ? html`<section class="ans" id="again"><p><b>${ask.label}</b></p>${ask.form || ''}<div class="row"><button class="pri" data-act="sec-go">${ask.tap}</button><button data-act="sec-cancel">取消</button></div><p id="again-msg" class="note" role="status"></p></section>`
  : ask.google ? html`<section class="ans" id="again"><p><b>${ask.label}</b>：請先用 Google 帳戶確認是你本人。確認後會回到這一頁，再按一次剛才的按鈕就可以。</p><div class="row"><a class="btn pri" href="signin.html#confirm">用 Google 確認</a><button data-act="sec-cancel">取消</button></div></section>`
  : html`<section class="ans" id="again"><p><b>${ask.label}</b>：請再確認一次是你本人。</p><form data-submit="reauth">${who}${field('reauth-pw', '密碼', 'current-password')}<div class="row"><button class="pri" id="reauth-go">確認</button><button type="button" data-act="sec-cancel">取消</button></div><p id="again-msg" class="note" role="status"></p></form></section>`;
/** passkey 和密碼兩節 */
const backup = keys => html`
      <h2>Passkey</h2><ul class="rows">${keys.map(k => html`<li><div><b>${k.name || '未命名'}</b><span class="note">${at(k.created)} 建立・${since(k.used)}${k.used ? '用過' : ''}</span></div>${keys.length > 1 || me.google ? html`<button class="quiet" data-act="sec-key-del" data-arg="${k.id}">刪除</button>` : ''}</li>`)}</ul>
      <button data-act="sec-key-add">為這部裝置新增 passkey</button>${keys.length < 2 && !me.google ? html`<p class="note" style="margin-top:8px">現在只有一個。最好在另一部裝置多加一個，遺失手機時仍可以登入。</p>` : ''}
      <details><summary>換另一部裝置時怎樣登入</summary>${other}</details>
      <h2>密碼</h2>${making ? html`<form data-submit="password" novalidate>${who}${field('new-password', '新密碼', 'new-password', 'data-input="pw" minlength="12" passwordrules="minlength: 12;"')}${field('new-password2', '再輸入一次', 'new-password', 'data-input="pw" minlength="12"')}<ul class="need" id="need">${list('', '')}</ul><div class="row"><button class="pri" id="pw-go">更改密碼</button><button type="button" data-act="sec-pw">取消</button></div><p id="pw-msg" class="note" role="status"></p></form>` : html`<button data-act="sec-pw">更改密碼</button>`}`;
const securityView = {
  async enter() { if (!cloud.in) { me = null; return; } await load(); },
  render() {
    if (!cloud.in) return page('登入與安全', html`<p style="margin-top:12px">要先登入。</p>${cloud.allowed ? html`<a class="btn pri" href="#login">登入</a>` : elsewhere}`);
    if (!me) return page('登入與安全', html`<p style="margin-top:12px">${err || '讀取不到資料。'}</p><div class="row"><button class="pri" data-act="sec-reload">再試一次</button><button data-act="sec-out">登出</button></div>`);
    const u = me.usage || {}, cap = u.cap || 0, pc = cap ? Math.min(100, u.usd / cap * 100) : 0, tasks = [...Object.entries(u.tasks || {}).reduce((m, [k, v]) => m.set(taskName(k), (m.get(taskName(k)) || 0) + v), new Map())].sort((a, b) => b[1] - a[1]), models = Object.entries(u.models || {}).sort((a, b) => b[1] - a[1]), keys = me.passkeys || [];
    return page('登入與安全', html`${ask ? again() : ''}
      <h2>本月用量</h2><p class="usage"><b>${usd(u.usd)}</b> ／ 上限 ${usd(cap)}<span class="dim">${u.month || ''}</span></p><div class="meter" role="img" aria-label="用了 ${Math.round(pc)}%"><i style="width:${pc}%" class="${pc > 85 ? 'hot' : ''}"></i></div>
      ${tasks.length ? html`<details><summary>用在哪裏</summary><table><tbody>${tasks.map(([k, v]) => html`<tr><td>${k}</td><td class="num">${usd(v)}</td></tr>`)}</tbody></table>${models.length ? html`<p class="note" style="margin-top:8px">按模型：${models.map(([k, v]) => `${k} ${usd(v)}`).join('、')}</p>` : ''}</details>` : ''}
      ${limit ? html`<form data-submit="limit" class="row" style="margin-top:8px"><label for="cap">每月上限（美元）</label><input type="number" id="cap" inputmode="decimal" min="1" max="10000" step="1" value="${cap}" style="width:120px"><button class="pri">更新</button><button type="button" data-act="sec-limit">取消</button></form>` : html`<button data-act="sec-limit" style="margin-top:6px">更改上限</button>`}
      <p class="note" style="margin-top:8px">到了上限，AI 功能會停到下個月，其他功能照常。金額是按價目表估算，OpenAI 和 Claude 合計；實際以兩邊的帳單為準。</p>
      ${me.google ? html`<h2>Google 帳戶</h2><p>只有 <b>${me.google}</b> 可以登入。要換帳戶，重新執行部署程式，選「設定 Google 登入」。</p>` : raw('')}
      <h2>登入中的裝置</h2><ul class="rows">${(me.sessions || []).map(s => html`<li><div><b>${s.device || '裝置'}${s.current ? '（這一部）' : ''}</b><span class="note">${at(s.created)} 登入・${since(s.seen)}用過</span></div>${s.current ? '' : html`<button class="quiet" data-act="sec-kick" data-arg="${s.id}">登出</button>`}</li>`)}</ul>
      <p class="note">14 日沒有使用，或者登入滿 60 日，就要重新登入。</p>
      ${me.google ? keys.length ? html`<h2>後備登入</h2><p class="note">以前設定的 passkey 和密碼仍然有效，Google 登入有問題時可以用。不想保留，刪除全部 passkey，密碼會一併移除。</p><details${ask || making ? raw(' open') : ''}><summary>passkey 和密碼</summary>${backup(keys)}</details>` : '' : backup(keys)}
      <h2>最近登入記錄</h2>${me.events?.length ? html`<details><summary>最近 ${me.events.length} 項</summary><table><tbody>${me.events.map(e => html`<tr><td>${at(e.t)}</td><td>${EVENT[e.kind] || e.kind}</td><td>${e.device || ''}</td></tr>`)}</tbody></table></details><p class="note">見到不認得的登入，馬上登出所有裝置，然後${me.google ? '到 myaccount.google.com 檢查 Google 帳戶' : '更改密碼'}。</p>` : html`<p class="note">未有記錄。</p>`}
      <h2>登出</h2><div class="row"><button data-act="sec-out">登出這部裝置</button><button data-act="sec-out-all">登出所有裝置</button>${wiping ? '' : html`<button data-act="sec-wipe">登出並清走本機記錄</button>`}</div>
      ${wiping ? html`<section class="ans" id="wipe" style="margin-top:12px"><p><b>登出並清走本機記錄</b>：作文、生詞、進度、設定、朗讀錄音和已下載的聲音會由這個瀏覽器移除，雲端的一份不受影響，再登入就會取回；朗讀錄音只存在這部裝置，清走之後就沒有了。</p>${wiping === 'sure' ? html`<p class="red">還有 ${unsent() + unsentDocs()} 項未能傳到雲端，清走之後就沒有了。可以先取消，在「設定」下載備份檔。</p>` : ''}<div class="row"><button class="pri" data-act="sec-wipe-go">${wiping === 'sure' ? '照樣清走' : '登出並清走'}</button><button data-act="sec-wipe">取消</button></div></section>` : ''}
      <p class="note" style="margin-top:8px">只按「登出」，學習記錄、你的朗讀錄音和已下載的聲音仍留在這個瀏覽器，任何用這部裝置的人都可能看到。借用或共用的電腦，請選「登出並清走本機記錄」。</p>`);
  },
  mount() { if (ask && !ask.done && !ask.google) keep('reauth', null, 'again-msg'); },
  leave() { clearInterval(warm); ask = null; making = limit = false; wiping = ''; },
};
const refresh = async () => { await load(); securityView.draw(); };


/** 由 app.js 併入全站的事件表 */
export const views = { login: loginView, setup: setupView, security: securityView };
export const acts = {
  'pw-show': (id, b) => { const e = $('#' + id), on = e.type === 'password'; e.type = on ? 'text' : 'password'; b.textContent = on ? '隱藏' : '顯示'; b.setAttribute('aria-pressed', on); },
  'setup-done': () => go('room'),
  'sec-reload': refresh,
  'sec-cancel': () => { ask = null; clearInterval(warm); securityView.draw(); },
  'sec-limit': () => { limit = !limit; securityView.draw(); if (limit) $('#cap')?.focus(); },
  'sec-pw': () => { making = !making; securityView.draw(); if (making) $('#new-password')?.focus(); },
  'sec-out': async (_, b) => { b.disabled = true; flushNow(); try { await logout(); } catch (e) { toast(say(e)); } toast('已登出，學習記錄仍留在這部裝置'); go('prefs'); },
  'sec-out-all': () => guard('登出所有裝置', async () => { flushNow(); await logout(true); toast('已登出所有裝置'); go('prefs'); }),
  'sec-wipe': () => { wiping = wiping ? '' : 'ask'; securityView.draw(); if (wiping) $('#wipe').scrollIntoView({ block: 'center' }); },
  'sec-wipe-go': async (_, b) => {
    b.disabled = true; b.textContent = '正在儲存'; flushNow(); for (let i = 0; i < 50 && unsent() + unsentDocs(); i++) await new Promise(f => setTimeout(f, 100));
    if (unsent() + unsentDocs() && wiping !== 'sure') { wiping = 'sure'; securityView.draw(); return; }
    await logout(false, true); forget(); try { indexedDB.deleteDatabase('kokugo16-audio'); } catch { /* 沒有下載過聲音 */ } toast('已登出，這部裝置的記錄已清走'); history.replaceState(null, '', location.pathname + location.search + '#prefs'); setTimeout(() => location.reload(), 900); // 重新載入，連記憶體裏的草稿、相片也不留
  },
  'sec-kick': id => guard('登出一部裝置', async () => { await api('/v1/sessions/' + encodeURIComponent(id), { method: 'DELETE' }); await refresh(); toast('已登出那部裝置'); }),
  'sec-key-del': id => guard('刪除 passkey', async () => { await api('/v1/passkeys/' + encodeURIComponent(id), { method: 'DELETE' }); await refresh(); toast('已刪除。記得在裝置的密碼設定一併移除'); }),
  // 建立 passkey 也要在按鈕的一刻觸發，所以先確認身分、取好 options，再出第二個按鈕
  'sec-key-add': () => guard('新增 passkey', async () => { await prepare('passkeys'); ask = { done: true, label: '在這部裝置建立 passkey', tap: '建立', form: html`<label for="key-name">名稱</label><input type="text" id="key-name" maxlength="40" value="${deviceName()}" style="margin-bottom:10px">`, act: async () => { await addPasskey($('#key-name').value.trim() || deviceName()); ask = null; await refresh(); toast('已新增 passkey'); } }; securityView.draw(); $('#again')?.scrollIntoView({ block: 'center' }); }),
  'sec-go': async (_, b) => { b.disabled = true; try { await ask.act(); } catch (e) { b.disabled = false; note('again-msg', say(e), true); prepare('passkeys').catch(() => {}); } },
};
export const submit = {
  async login() {
    const pw = $('#password').value; if (!pw) return; lock('login-go', true, '確認中'); note('login-msg', '');
    const mine = $('#mine')?.checked ?? true;
    try { await login(pw, () => mine || forget()); toast('已登入，正在同步學習記錄'); go('room'); }
    catch (e) { lock('login-go', false, '登入'); note('login-msg', say(e), true); prepare('login').catch(() => {}); if (e.code === 'bad_login') $('#password')?.select(); }
  },
  async setup() {
    const a = $('#new-password').value, b = $('#new-password2').value; if (checks(a, b).some(x => !x[0])) { note('setup-msg', '密碼還未符合上面的要求。', true); return; }
    lock('setup-go', true, '建立中'); note('setup-msg', '');
    try { finished = true; await setup(code, a, $('#device').value.trim()); code = ''; setupView.draw(); scrollTo(0, 0); }
    catch (e) { finished = false; lock('setup-go', false, '建立 passkey 並完成設定'); note('setup-msg', e.code === 'bad_request' && e.param === 'password' ? '這個密碼太常見，或者包含網站名稱，換一個再試。passkey 已經建好，不用再做。' : say(e), true); prepare('setup', { code }).catch(() => {}); }
  },
  async reauth() {
    const pw = $('#reauth-pw').value, job = ask; if (!pw || !job) return; lock('reauth-go', true, '確認中'); note('again-msg', '');
    try { await reauth(pw); clearInterval(warm); ask = null; securityView.draw(); await guard(job.label, job.act, job.tap); }
    catch (e) { lock('reauth-go', false, '確認'); note('again-msg', say(e), true); prepare('reauth').catch(() => {}); }
  },
  async limit() { const v = +$('#cap').value; if (!(v > 0)) return; guard('更改每月上限', async () => { await api('/v1/limit', { method: 'PUT', body: { usd: v } }); limit = false; await refresh(); toast('已更改上限'); }); },
  async password() {
    const a = $('#new-password').value, b = $('#new-password2').value; if (checks(a, b).some(x => !x[0])) { note('pw-msg', '密碼還未符合上面的要求。', true); return; }
    guard('更改密碼', async () => { try { await api('/v1/password', { body: { password: a } }); } catch (e) { if (e.param !== 'password') throw e; making = true; securityView.draw(); note('pw-msg', '這個密碼太常見，或者包含網站名稱，換一個再試。', true); return; } making = false; await refresh(); toast('密碼已更改，記得更新你的記錄'); });
  },
};
export const input = { pw: () => put($('#need'), list($('#new-password').value, $('#new-password2').value)) };
