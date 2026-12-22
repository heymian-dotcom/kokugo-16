import { $, $$, html, put, toast } from './dom.js';
import { toHira, diff } from './jp.js';
import { tokenize } from './tok.js';
import { hush } from './voice.js';
import { tally } from './store.js';
// 朗讀檢查：對着咪高峰讀課文，轉成假名後與課文讀音逐字比對，標出漏讀、讀錯的詞
let D = null, on = false, off = [], heard = '', from = 0;
export async function initMic(use) { D = await use('dictation'); document.body.classList.toggle('has-mic', !!D); }

const SAME = { ぢ: 'じ', づ: 'ず', を: 'お', ぉ: 'お', ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え' };
const kana = s => toHira(s).replace(/[^ぁ-ゖ]/g, '').replace(/[ぢづをぉぁぃぅぇ]/g, c => SAME[c]);
const bare = e => { const c = e.cloneNode(true); c.querySelectorAll('rt').forEach(r => r.remove()); return c.textContent; };
const reading = e => {
  if (e.dataset.say) return e.dataset.say;
  const c = e.cloneNode(true); c.querySelectorAll('ruby').forEach(r => { r.textContent = r.querySelector('rt')?.textContent || r.textContent; }); return c.textContent;
};
const page = () => $('#txt') || $('.txt');
/** 畫面上看得見的第一句 */
function firstSeen(box) {
  const R = box.getBoundingClientRect(), v = box.classList.contains('v');
  for (const e of box.querySelectorAll('[data-l]')) { const r = e.getBoundingClientRect(); if (v ? r.left < R.right - 4 && r.right > R.left : r.bottom > Math.max(R.top, 130)) return +e.dataset.l; }
  return 0;
}
function panel(h) {
  let p = $('#recite'); if (!p) { p = document.createElement('div'); p.id = 'recite'; p.className = 'ans'; page().after(p); }
  return put(p, h);
}
const button = t => { const b = $('[data-act=recite]'); if (b) b.textContent = t; };

export const reciteActs = {
  recite: async () => {
    if (on) { try { await D.stop(); } catch { /* 已經停了 */ } if (on) finish(); return; }
    if (!D) { toast('這部裝置用不了咪高峰'); return; }
    const box = page(); hush(); heard = ''; from = firstSeen(box); on = true; button('讀完了');
    $$('.ng').forEach(e => e.classList.remove('ng')); $$(`[data-l="${from}"]`).forEach(e => e.classList.add('on'));
    panel(html`<p class="dim">由標黃的一句開始讀，讀完按「讀完了」。</p><p lang="ja" id="hd"></p>`);
    const show = t => { const e = $('#hd'); if (e) e.textContent = t; };
    off = [D.onFinal(({ text }) => { heard += text; show(heard); }), D.onPartial(({ text }) => show(heard + text)), D.onState(({ state }) => { if (state === 'idle' && on) finish(); })];
    try { await D.start({ language: 'ja' }); }
    catch (e) {
      on = false; off.forEach(f => f?.()); button('朗讀給老師聽');
      panel(html`<p>${e?.code === 'not_granted' ? '你沒有允許使用咪高峰，可以在頁面的權限選單打開。' : '咪高峰開不到，稍後再試。'}</p>`);
      if (e?.code === 'not_granted') { D = null; document.body.classList.remove('has-mic'); }
    }
  },
};

async function finish() {
  on = false; off.forEach(f => f?.()); button('朗讀給老師聽'); $$('.on').forEach(e => e.classList.remove('on'));
  if (heard.trim().length < 4) { panel(html`<p>聽不到聲音，靠近咪高峰再讀一次。</p>`); return; }
  panel(html`<p class="think">老師在對課文</p>`);
  let said;
  try { said = kana((await tokenize(heard)).map(t => t.r || t.s).join('')).slice(0, 1500); }
  catch { panel(html`<p>分詞詞典載入不到，檢查網絡後再試。</p>`); return; }
  const box = page(); if (!box) return;
  // 課文由標黃那句起，取與所讀長度相若的一段
  const target = []; let s = '';
  for (const e of box.querySelectorAll('[data-l]')) {
    if (+e.dataset.l < from || e.closest('p.h')) continue; const k = kana(reading(e)); if (!k) continue;
    target.push([e, s.length, k.length]); s += k; if (s.length > Math.min(1500, said.length * 1.25 + 30)) break;
  }
  const hit = new Uint8Array(s.length); let i = 0, last = 0;
  for (const d of diff(s, said)) { if (d.t === '=') { hit.fill(1, i, i + d.s.length); i += d.s.length; if (d.s.length > 1) last = i; } else if (d.t === '-') i += d.s.length; }
  let ok = 0, n = 0; const miss = [];
  for (const [e, a, l] of target) {
    if (a >= last) break; let h = 0; for (let j = a; j < a + l; j++) h += hit[j]; ok += h; n += l;
    if (h / l < 0.6) { e.classList.add('ng'); if (/[一-龯]/.test(e.textContent)) miss.push(e); }
  }
  const pc = n ? Math.round(ok / n * 100) : 0; tally({ t: { 音読: [1, pc] } });
  panel(html`<p><b class="red" style="font-size:22px">${pc}%</b>　${pc >= 92 ? '讀得很準。' : pc >= 75 ? '大致正確，留意標紅的地方。' : '先聽一次朗讀，再跟着讀。'}</p>
    ${miss.length ? html`<p>要再練的詞：${miss.slice(0, 12).map(e => html`<span lang="ja">${bare(e)}（${toHira(reading(e))}）　</span>`)}</p>` : ''}
    <p class="note">由語音辨識比對，環境嘈雜或人名地名會誤判，只作參考。</p>`);
}
