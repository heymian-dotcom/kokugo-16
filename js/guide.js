// 安裝教程：複製指令、記住做到哪一步。不連線，只在這部裝置存剔號。
(function () {
  var KEY = 'kokugo16.guide', box = document.querySelectorAll('[data-k]'), done = {}, toast = document.getElementById('toast'), timer;
  try { done = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* 存不到就不記 */ }
  function say(t) { toast.textContent = t; toast.hidden = false; clearTimeout(timer); timer = setTimeout(function () { toast.hidden = true; }, 2600); }
  function draw() {
    var n = 0; [].forEach.call(box, function (e) { e.checked = !!done[e.dataset.k]; e.parentNode.classList.toggle('on', e.checked); if (e.checked) n++; });
    document.getElementById('done').textContent = n ? '完成 ' + n + '／' + box.length + ' 步' : '';
  }
  [].forEach.call(box, function (e) { e.addEventListener('change', function () { done[e.dataset.k] = e.checked; try { localStorage.setItem(KEY, JSON.stringify(done)); } catch (x) { /* 同上 */ } draw(); }); });
  function old(el) { var r = document.createRange(), s = getSelection(); r.selectNodeContents(el); s.removeAllRanges(); s.addRange(r); try { return document.execCommand('copy'); } catch (e) { return false; } }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]'); if (!b) return; var el = document.getElementById(b.dataset.copy), ok = function () { say('已複製，去 Cloud Shell 貼上'); }, no = function () { old(el) ? ok() : say('未能自動複製。指令已選取，請自己按複製'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(el.textContent.trim()).then(ok, no); else no();
  });
  draw();
})();
