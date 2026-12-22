// 要在 app.js 之前執行，而且不可以是 module：app.js 有語法錯誤或載入不到時，仍能在畫面說明原因。
addEventListener('error', function (e) {
  var b = document.getElementById('boot'); if (!b || !(e.filename || (e.target && e.target.tagName === 'SCRIPT'))) return;
  b.className = ''; b.textContent = '打不開，請重新整理一次。如果仍然不行，把這一頁截圖回報：' + (e.message || '有檔案載入不到') + '（' + (e.filename || '').split('/').pop() + (e.lineno ? ':' + e.lineno : '') + '；' + (navigator.userAgent.match(/(iPhone OS|CPU OS|Android|Version)[ \/][\d_.]+/g) || []).join(' ') + '）';
}, true);
