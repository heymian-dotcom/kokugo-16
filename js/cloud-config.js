// 後端網址寫死在這裏，不可由連結、參數或 fragment 指定：否則假後端可以騙取密碼並轉發 passkey 簽名。
// 只有網頁本身在本機時才用本機後端；測試伺服器可以用 <meta name="k16-dev" content="埠號"> 換埠號。
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const port = local && document.querySelector('meta[name="k16-dev"]')?.content;
const selfHosted = ['kokugo.cloud.run', 'kokugo-ai-280226917634.asia-northeast1.run.app', 'kokugo-ai-oeitrxrzyq-an.a.run.app'].includes(location.hostname);
export const CLOUD = local ? `http://localhost:${/^\d{2,5}$/.test(port || '') ? port : 8787}` : selfHosted ? '' : 'https://kokugo-ai-280226917634.asia-northeast1.run.app';
