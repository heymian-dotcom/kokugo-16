import './old.js';
import { $, html, put } from './dom.js';
import { cloud, googleLogin, googleReauth } from './cloud.js';
import { aiMessage } from './oai.js';
import { forget, loadLocal, strays } from './store.js';
// signin.html：用 Google 帳戶登入，或者在重要操作之前再確認一次（#confirm）。完成後回到 index.html。
// 彈出視窗要在按下按鈕的一刻打開，所以 Firebase 的程式一打開這頁就載入，準備好才讓人按。
const confirm = location.hash === '#confirm', title = confirm ? '確認是你本人' : '擁有者登入', back = 'index.html#' + (confirm ? 'security' : 'room');
const MSG = {
  'auth/popup-closed-by-user': '未選好帳戶，視窗就關閉了。請再按一次。', 'auth/cancelled-popup-request': '', 'auth/user-cancelled': '你沒有准許登入。請再按一次。', 'auth/popup-blocked': '瀏覽器擋住了 Google 的視窗。請准許這個網站開啟彈出視窗，再按一次。',
  'auth/network-request-failed': '連不上 Google，檢查網絡後再試。', 'auth/unauthorized-domain': 'Firebase 未准許這個網址登入。請重新執行部署程式，選「設定 Google 登入」。', 'auth/operation-not-allowed': 'Firebase 未開啟 Google 登入。請重新執行部署程式，選「設定 Google 登入」。', 'auth/web-storage-unsupported': '這個瀏覽器擋住了登入需要的儲存空間。請關閉「阻擋所有 Cookie」，或者改用另一個瀏覽器。',
  'auth/internal-error': '載入不到 Google 的登入元件，可能是網絡中斷，或者被內容攔截器擋住。檢查後重新整理這一頁再試。',
  not_owner: '這個 Google 帳戶不是網站的擁有者。請再按一次，選另一個帳戶。', bad_login: '登入不成功，請再試一次。如果一直不行，檢查這部裝置的日期和時間是否準確。', google_down: '後端暫時連不上 Google，過一會再試。', offline: '連不上後端，檢查網絡後再試。', timeout: '後端太久沒有回應，請再試一次。',
};
const say = e => MSG[e?.code] ?? (/^auth\//.test(e?.code) ? `Google 登入出錯（${e.code.slice(5)}），請再試一次。` : e?.code ? aiMessage(e) : '載入不到登入程式，檢查網絡後重新整理這一頁。');
const page = body => put($('#main'), html`<div class="band"><div class="in auth"><h1>${title}</h1>${body}</div></div>`);
const note = (t, bad) => { const e = $('#msg'); if (e) { e.className = bad ? 'red' : 'note'; e.textContent = t; } };
const failed = e => { page(html`<p class="red" role="status" style="margin-top:12px">${say(e)}</p><div class="row"><button class="pri" id="again">再試一次</button><a class="btn" href="index.html">回到教室</a></div>`); $('#again').onclick = () => location.reload(); };

/** 登入前這部裝置留下的記錄，要由本人決定併不併入帳戶 */
const yours = n => n ? html`<div class="ans"><label class="row" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="mine" checked><span>這部裝置有 ${n} 項未登入時留下的記錄，是我本人的，合併到我的帳戶</span></label><p class="note" style="margin:6px 0 0">如果有其他人用過這部裝置，就取消勾選：登入後，這部裝置的本機記錄（包括未傳到雲端的）會清走，改用雲端的一份。</p></div>` : '';

async function start() {
  if (!cloud.allowed) return page(html`<p style="margin-top:12px">登入只可以在 kokugo.cloud.run 或 heymian-dotcom.github.io/kokugo-16 直接打開的頁面進行，不可以在別的網站或 app 內嵌的畫面登入。</p>`);
  if (confirm ? !cloud.in : cloud.in) return location.replace(confirm ? 'index.html#login' : back);
  let s; try { s = await cloud.status(); } catch (e) { return failed(e); }
  if (!s.google) return location.replace('index.html#' + (confirm ? 'security' : 'login')); // 後端還未設定 Google 登入
  loadLocal();
  page(html`<p class="dim" style="margin-top:10px">${confirm ? '這項操作比較重要，請用擁有者的 Google 帳戶再確認一次。之後五分鐘內不用再確認。' : 'AI 老師和跨裝置同步只給這個網站的擁有者使用。訪客不用登入，課文、字典、測驗全部照常。'}</p>
    ${confirm ? '' : yours(strays())}<button class="wide google" id="go" disabled><img src="img/google.svg" alt="" width="20" height="20"><span>${confirm ? '用 Google 帳戶確認' : '用 Google 帳戶登入'}</span></button><p id="msg" class="note" role="status" style="margin-top:10px">正在準備 Google 登入</p>
    <details><summary>按了沒有反應？</summary><ul class="tips"><li>先看看有沒有被瀏覽器擋住的彈出視窗，或者被蓋在後面的 Google 視窗。</li><li>在 LINE、Instagram 等 app 內打開的畫面，Google 不准登入。請用 Safari 或 Chrome 打開。</li>${s.passkey && !confirm ? html`<li>也可以<a href="index.html#login-passkey">用以前的 passkey 和密碼</a>。</li>` : ''}</ul></details>
    <p class="note" style="margin-top:14px"><a href="${confirm ? back : 'index.html'}">${confirm ? '取消' : '不登入，回到教室'}</a></p>`);
  let pick; try { pick = await (await import('./firebase-auth.js')).openGoogle(s.google); } catch (e) { return failed(e); }
  const b = $('#go'); let choose = false, turn = 0; b.disabled = false; note('');
  b.onclick = async () => {
    // Google 的視窗打開時按鈕仍然可以按：視窗不見了，或者手機沒有把結果交回來，可以重來
    const t = ++turn; note('請在 Google 的視窗選擇帳戶');
    try {
      const token = await pick(choose); if (t !== turn) return; b.disabled = true; note('正在核對');
      const mine = $('#mine')?.checked ?? true;
      if (confirm) await googleReauth(token); else await googleLogin(token, () => mine || forget());
      note(confirm ? '已確認' : '已登入'); location.replace(back);
    } catch (e) {
      if (t !== turn) return;
      if (confirm && e?.code === 'login_required') { location.replace('signin.html'); return; }
      b.disabled = false; choose = e?.code === 'not_owner'; note(say(e), true);
    }
  };
}
start().catch(failed);
