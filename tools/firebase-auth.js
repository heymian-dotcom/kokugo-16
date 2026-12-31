// Google 登入用的 Firebase SDK。網站沒有打包步驟，所以先打包成一個檔案 js/firebase-auth.js，只有 signin.html 會下載它。
// 更新方法（在一個空的目錄）：
//   npm i --ignore-scripts firebase@13.5.1 esbuild
//   cp <儲存庫>/tools/firebase-auth.js . && npx esbuild firebase-auth.js --bundle --minify --format=esm --target=safari15 --legal-comments=none --banner:js="/* Firebase JS SDK 13.5.1, Copyright Google LLC, Apache-2.0，見 licenses/firebase-Apache-2.0.txt。由 tools/firebase-auth.js 打包 */" --outfile=<儲存庫>/js/firebase-auth.js
import { initializeApp } from 'firebase/app';
import { browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithPopup, signOut } from 'firebase/auth';

/** SDK 在電腦上會等到按下按鈕才載入 Google 的元件，慢的話彈出視窗會被瀏覽器擋住。所以一律預先載入 */
class Ready extends browserPopupRedirectResolver { get _shouldInitProactively() { return true; } }

/** config 是 Firebase 的網頁設定。傳回 pick(choose)：開 Google 的視窗，傳回 ID token。choose：一定要重新選帳戶 */
export async function openGoogle(config) {
  const auth = initializeAuth(initializeApp(config), { persistence: inMemoryPersistence, popupRedirectResolver: Ready }); // 登入狀態由自己的後端管，Firebase 的一份不寫入瀏覽器
  auth.useDeviceLanguage(); await auth.authStateReady();
  return async choose => {
    const p = new GoogleAuthProvider(); if (choose) p.setCustomParameters({ prompt: 'select_account' });
    const { user } = await signInWithPopup(auth, p); try { return await user.getIdToken(); } finally { signOut(auth).catch(() => {}); }
  };
}
