// 同一個課文節點在課堂和專注閱讀之間切換，保留點字、選字及朗讀標記。
import { $, $$, html, put, raw, toast } from './dom.js';
import { setPrefs, store, saveItem, saveLocal } from './store.js';
import { book } from './live.js';
import { cloud } from './cloud.js';

const sizes = [18, 22, 25, 28, 32, 36, 40];
const size = () => Math.min(sizes.length - 1, Math.max(0, Math.round(+store.prefs.size || 0)));
export const fontSize = () => {
  const px = sizes[size()];
  return `--fs:clamp(${px - 1}px,calc(${px - 3}px + .9vmin),${px + 3}px)`;
};
const options = (name, values) => html`<select aria-label="${values[0]}" data-change="paper" data-arg="${name}">
  ${values.slice(1).map(([v,l]) => html`<option value="${v}" ${raw((store.prefs[name] || values[1][0]) === v ? 'selected' : '')}>${l}</option>`)}
</select>`;
function settings() {
  return html`<div class="type-row"><button data-act="size" data-arg="-1" aria-label="縮小文字" ${raw(!size() ? 'disabled' : '')}>A−</button>
    <output class="points"></output><button data-act="size" data-arg="1" aria-label="放大文字" ${raw(size() === sizes.length-1 ? 'disabled' : '')}>A＋</button>
    <button data-act="vert">${store.prefs.vert ? '改為橫排' : '改為直排'}</button></div>
    <div class="type-grid">
    ${options('paper',['紙色',['system','跟隨系統'],['ivory','米色紙'],['white','白紙'],['night','夜讀']])}
    ${options('face',['字體',['auto','課本字體'],['min','明朝體'],['gothic','黑體']])}
    ${options('leading',['行距',['normal','標準行距'],['tight','緊湊行距'],['wide','寬鬆行距']])}
    ${options('margin',['頁邊',['normal','標準頁邊'],['thin','窄頁邊'],['wide','寬頁邊']])}
    </div><div class="type-row"><span>注音</span><span class="ruby-control"></span></div>`;
}
let current, pending;
const STAY = 3000; // 短文打開多久才算讀過；即開即走的不算
const vertical = b => b.classList.contains('v');
const extent = b => Math.max(0, vertical(b) ? b.scrollWidth - b.clientWidth : b.scrollHeight - b.clientHeight);
const offset = b => Math.max(0, Math.min(extent(b), vertical(b) ? -b.scrollLeft : b.scrollTop));
/** 已在末尾。scrollWidth 是取整的，實際可以差一兩個像素，短文尤其明顯（只可捲 8px 時會停在 88%） */
const ended = b => extent(b) - offset(b) < 2;
const move = (b, x) => { if (vertical(b)) b.scrollLeft = -x; else b.scrollTop = x; };
// 二分找第一個可見詞。字級、行距和直橫排改變後仍然回到同一個詞。
function anchor(b) {
  const pos = offset(b), max = extent(b), r = b.getBoundingClientRect();
  let lo = 0, hi = b.words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1, rect = b.words[mid].getBoundingClientRect();
    if (vertical(b) ? rect.left >= r.right - 2 : rect.bottom <= r.top + 2) lo = mid + 1;
    else hi = mid;
  }
  // 一頁放得下的短文 x 是 0：之後放大字級，要由篇首讀起，不可以跳到篇末
  return { x: max < 2 ? 0 : ended(b) ? 1 : +(pos / max).toFixed(5), token: lo };
}
function restore(b, p) {
  if (!p) return;
  const el = b.words[p.token];
  if (!el || p.x === 1 || p.x === 0) return move(b, extent(b) * (p.x || 0));
  const a = el.getBoundingClientRect(), r = b.getBoundingClientRect(), v = vertical(b);
  const first = b.words[0]?.getBoundingClientRect();
  const gap = first ? (v ? r.right - first.right : first.top - r.top) + offset(b) : 0;
  move(b, offset(b) + (v ? r.right - a.right : a.top - r.top) - gap);
}
function save(c) {
  if (!c?.key || !c.b.isConnected) return;
  const prev = store.prog[c.key] || {}, read = { ...prev.read }, p = anchor(c.b);
  if (p.x > .99 || c.stayed) read[c.part] = 1;
  if (prev.part != null && prev.part < c.part) read[prev.part] = 1;
  if (prev.part !== c.part || p.x !== prev.x || p.token !== prev.token || read[c.part] && !prev.read?.[c.part]) saveItem('prog', c.key, { ...prev, ...p, part: c.part, read });
}
// 注音會把某幾欄撐寬（尤其是 WebKit）。依實際字框找頁尾，而非假定每欄等寬。
function trimEdge(c) {
  const b = c.b, v = vertical(b), page = b.getBoundingClientRect();
  let lo = 0, hi = b.words.length;
  const end = r => v ? r.left - page.left : page.bottom - r.bottom;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (end(b.words[mid].getBoundingClientRect()) < 0) hi = mid;
    else lo = mid + 1;
  }
  const line = Array.from(b.words[lo]?.getClientRects() || []).find(r => end(r) < 0);
  const cut = line && (v ? line.right - page.left : page.bottom - line.top);
  const gap = parseFloat(getComputedStyle(b).fontSize) * .55;
  const inset = cut > -gap && cut < gap * 2.4 ? Math.ceil(cut + gap) : 0;
  b.style.clipPath = inset && extent(b) - offset(b) > 1
    ? (v ? `inset(0 0 0 ${inset}px)` : `inset(0 0 ${inset}px)`) : '';
  c.edge = line;
}
function refresh(c) {
  const { b, frame } = c, max = extent(b), x = offset(b);
  const pct = ended(b) ? 100 : Math.round(x / max * 100);
  $('.percent',frame).textContent = pct + '%';
  $('.seek',frame).value = max ? Math.round(x / max * 1000) : 1000;
  $('.seek',frame).disabled = !max;
  $('.seek',frame).setAttribute('aria-valuetext', pct + '%');
  $('.prev',frame).disabled = x < 1;
  $('.next',frame).disabled = x >= max - 1;
  $('.points',frame).textContent = Math.round(parseFloat(getComputedStyle(b).fontSize)) + ' px';
  c.spot = anchor(b); trimEdge(c);
  // 一頁放得下的短文不用捲動，所以改為看有沒有停留。放大字級後要捲動，就照平常計
  if (max >= 2) { clearTimeout(c.stay); c.stay = 0; }
  else if (c.key && !c.stayed) c.stay ||= setTimeout(() => { c.stayed = true; save(c); }, STAY);
}
export function syncSpot() { if (current) refresh(current); }
function focus(c, open, menu = false) {
  const { b, frame } = c, spot = anchor(b);
  frame.classList.toggle('focused', open);
  document.documentElement.classList.toggle('reading', open);
  $('.type-panel',frame).hidden = !menu;
  $('.type-toggle',frame).setAttribute('aria-expanded', menu);
  // 專注模式下停用背景的鍵盤焦點，字典對話框仍可打開。
  for (let e = frame; e && e !== document.body; e = e.parentElement) {
    for (const other of e.parentElement.children) {
      if (other === e || other.matches('dialog,#toast,#dock,script')) continue;
      if (open && !other.inert) { other.inert = true; other.dataset.behind = ''; }
    }
  }
  if (!open) {
    release();
    if (c.koten) {
      b.style.clipPath = '';
      unmountReader(true); frame.replaceWith(b); b.scrollIntoView({block:'center'}); return;
    }
  }
  restore(b, spot); refresh(c);
  (open ? b : $('.expand',frame)).focus({ preventScroll:true });
  if (!open) frame.scrollIntoView({block:'center'});
}
function release() {
  document.documentElement.classList.remove('reading');
  $$('[data-behind]').forEach(e => { e.inert = false; delete e.dataset.behind; });
}
export function unmountReader(clear = false) {
  if (current) {
    const c = current;
    save(c);
    pending = { koten:c.koten, title:c.title, id:c.id, part:c.part, spot:c.spot, open:c.frame.classList.contains('focused'), menu:!$('.type-panel',c.frame).hidden };
    clearTimeout(c.timer); clearTimeout(c.stay); c.observer.disconnect(); c.ac.abort(); release(); current = null;
  }
  if (clear) pending = null;
}
export function mountReader(info) {
  const koten = info?.koten || pending?.koten;
  if (koten && !info) info = pending;
  const b = koten ? $(`[data-koten="${koten}"]`) : $('#txt'); if (!b || !info || b.closest('#lv')) { pending = null; return; }
  const { id, title, part } = info, key = book.text[id] ? 't-' + id : '';
  const prior = pending?.id === id ? pending : null; pending = null;
  const p = store.prog[key], v = vertical(b);
  const frame = document.createElement('section');
  frame.className = 'folio';
  for (const k of ['paper','face','leading','margin']) frame.dataset[k] = store.prefs[k] || '';
  const ac = new AbortController(), opts = { signal:ac.signal };
  const c = current = { b, frame, id, part, key, ac, koten, title };
  b.words = b.querySelectorAll('[data-l]');
  const chapter = $('#part, #tpart');
  put(frame, html`<div class="folio-head">
    <button class="collapse" data-act="shrink" aria-label="退出專注閱讀">‹ 返回</button>
    <span class="folio-title" lang="ja">${title}</span>
    ${cloud.in ? html`<button data-act="read-tutor">雙師練習</button>` : ''}
    <button class="folio-voice" data-act="folio-voice" aria-label="朗讀或停止">朗讀</button>
    <button class="expand" data-act="expand">專注閱讀</button></div>
    <div class="folio-page"></div>
    <div class="listen-controls" hidden></div>
    <div class="folio-foot">
      <button class="${v ? 'next' : 'prev'}" data-act="turn" data-arg="${v ? 1 : -1}" aria-label="${v ? '下一頁' : '上一頁'}">‹</button>
      <input class="seek" type="range" dir="${v ? 'rtl' : 'ltr'}" min="0" max="1000" aria-label="本節進度">
      <span class="percent"></span>
      <button class="${v ? 'prev' : 'next'}" data-act="turn" data-arg="${v ? -1 : 1}" aria-label="${v ? '上一頁' : '下一頁'}">›</button>
      <button class="type-toggle" data-act="typeset" aria-expanded="false" aria-label="排版設定">Aa</button>
    </div>
    <div class="type-panel" hidden>${settings()}
    ${key ? html`<div class="type-row"><button data-act="bookmark">放書籤</button>
    <button data-act="return-mark" ${raw(p?.bookmarks?.[part] ? '' : 'disabled')}>回到本節書籤</button></div>` : ''}</div>`);
  b.before(frame); $('.folio-page',frame).append(b);
  const f = $('#furi')?.cloneNode(true);
  if (f) { f.removeAttribute('id'); f.setAttribute('aria-label','注音方式'); $('.ruby-control',frame).append(f); }
  if (chapter) {
    const select = chapter.cloneNode(true);
    select.removeAttribute('id'); select.className = 'folio-chapter'; select.setAttribute('aria-label','章節');
    $('.folio-title',frame).replaceWith(select);
  }
  if (prior?.open || koten) focus(c,true,prior?.menu);
  else if (prior?.menu) panel(c);
  restore(b, prior?.part === part ? prior.spot : p?.part === part ? p : null);
  refresh(c);
  if (key && p?.part !== part) save(c);
  b.addEventListener('scroll', () => {
    refresh(c); clearTimeout(c.timer); c.timer = setTimeout(() => save(c), 450);
  }, { passive:true, ...opts });
  if (v) b.addEventListener('wheel', e => {
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const x = offset(b);
    if (e.deltaY > 0 ? x < extent(b)-1 : x > 1) { move(b,x + e.deltaY); e.preventDefault(); }
  }, { passive:false, ...opts });
  $('.seek',frame).addEventListener('input', e => move(b, extent(b)*e.target.value/1000));
  document.addEventListener('keydown', e => {
    if ($('dialog[open]') || e.target.closest('select,textarea,input') || !frame.classList.contains('focused')) return;
    if (e.key === 'Escape') return $('.type-panel',frame).hidden ? focus(c,false) : panel(c);
    const dir = { ArrowLeft:v ? 1 : -1, ArrowRight:v ? -1 : 1, PageDown:1, PageUp:-1 }[e.key];
    if (dir) { e.preventDefault(); turn(dir); }
  }, opts);
  let lastW = b.clientWidth, lastH = b.clientHeight;
  c.observer = new ResizeObserver(() => {
    if (b.clientWidth === lastW && b.clientHeight === lastH) return;
    lastW = b.clientWidth; lastH = b.clientHeight;
    restore(b,c.spot); refresh(c);
  });
  c.observer.observe(b);
  document.fonts.ready.then(() => { if (c === current && !c.jumped) { restore(b,c.spot); refresh(c); } });
}
function panel(c) {
  const el = $('.type-panel',c.frame);
  el.hidden = !el.hidden; $('.type-toggle',c.frame).setAttribute('aria-expanded', !el.hidden);
}
function turn(dir) {
  const b = current.b, v = vertical(b), step = parseFloat(getComputedStyle(b).lineHeight);
  // 保留行首附近的餘量，避免跨頁漏掉半行或注音。
  const lines = Math.max(1, Math.floor((v ? b.clientWidth : b.clientHeight) / step) - 1);
  const r = b.getBoundingClientRect(), first = b.words[0]?.getBoundingClientRect();
  if (dir > 0 && current.edge && first) {
    const line = current.edge, gap = (v ? r.right-first.right : first.top-r.top) + offset(b);
    const target = offset(b) + (v ? r.right-line.right : line.top-r.top) - gap;
    if (target > offset(b)+1) return move(b,target);
  }
  move(b,offset(b) + dir * lines * step);
}
async function practice() {
  const c = current;
  if (!c || !cloud.in) return;
  const { b, id } = c, v = vertical(b), page = b.getBoundingClientRect();
  let text = '', para;
  for (let i = anchor(b).token; i < b.words.length && text.length < 650; i++) {
    const el = b.words[i], r = el.getBoundingClientRect();
    if (v ? r.right <= page.left : r.top >= page.bottom) break;
    const node = el.cloneNode(true); node.querySelectorAll('rt').forEach(rt => rt.remove());
    if (para && el.parentElement !== para) text += '\n';
    para = el.parentElement; text += node.textContent;
  }
  if (!text.trim()) { toast('先翻到有文字的一頁。'); return; }
  const t = book.text[id], unit = t?.unit || (c.koten ? id : '');
  try {
    const { openTutor } = await import('./tutor.js');
    if (current === c) openTutor({ text:text.trim(), goal:t?.q || book.unit[unit]?.meate || '', unit });
  } catch { toast('練習載入不到，檢查網絡後再試。'); }
}
export function markJumped() { if (current) { current.jumped = true; refresh(current); } }
export const folioActs = {
  bookmark:() => {
    const { key, b, part, frame } = current, p = store.prog[key] || {};
    saveItem('prog',key,{ ...p, bookmarks:{ ...p.bookmarks, [part]:anchor(b) } });
    $('[data-act=return-mark]',frame).disabled = false;
    toast('已記下這一頁');
  },
  'return-mark':() => {
    const { b, key, part } = current;
    restore(b,store.prog[key]?.bookmarks?.[part]); panel(current);
  },
  'read-tutor':practice,
  'folio-voice':() => $('#aloud')?.click(),
  'read-koten':k => {
    const id = location.hash.slice(3).split('--')[0];
    mountReader({ koten:k, id, part:+k-1, title:book.unit[id]?.title });
  },
  expand: () => focus(current,true), shrink: () => focus(current,false),
  typeset: () => panel(current), turn,
  size: a => setPrefs({ size:Math.min(sizes.length-1,Math.max(0,size() + +a)) }),
};
addEventListener('pagehide', () => { if (current?.key) { save(current); saveLocal(true); } });
