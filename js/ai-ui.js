import { $, html, put, raw } from './dom.js';
// AI 在畫面上的共同寫法：等待、出錯、標示。很小，首頁也會載入；提示詞、刪除、錄音等較重的在 ai-kit.js。

const DOING = { lookup: '正在查字典', search_works: '正在作品裏找例句', get_text: '正在翻看原文' };
/** respond 的 onStep → 給使用者看的一句；沒有可說的就是空字串 */
export const doing = v => v?.kind === 'search' ? '正在上網查' : DOING[v?.name] || '';
/** 等待中的一塊：正在做甚麼、可以取消。act、arg：取消按鈕的事件名和參數；id：說明那一句的 id，之後可以只改文字；note：補充一句；more：中間再放甚麼（例如進度條） */
export const waiting = (text, act = '', { id = '', arg = '', note = '', stop = '取消', more = '' } = {}) => html`<div class="ans"><p class="think" ${id ? raw(`id="${id}"`) : ''} role="status">${text}</p>${more}<div class="row sp"><span class="note">${note}</span><button data-act="${act}" data-arg="${arg}">${stop}</button></div></div>`;
/** 要去別處處理的錯誤：說明 → [連結文字, 網址]。由 oai.js 的 aiMessage 登記，錯誤說明存了檔再打開也認得 */
export const cures = new Map();
export const cureLink = (msg, cls = 'btn') => { const c = cures.get(String(msg)); return !c ? '' : c[1][0] === '#' ? html`<a class="${cls}" href="${c[1]}">${c[0]}</a>` : html`<a class="${cls}" href="${c[1]}" target="_blank" rel="noopener">${c[0]}</a>`; };
/** 出錯的一塊：原因、下一步的連結、more（例如重試） */
export const errBox = (msg, more = '') => { const go = msg && cureLink(msg); return msg ? html`<div class="ans" role="alert"><p>${msg}</p>${go || more ? html`<div class="row">${go}${more}</div>` : ''}</div>` : ''; };
/** 每個 AI 結果都要有。t：這一份核對過甚麼、有甚麼要留意 */
export const aiNote = (t = '可能有錯，覺得不對就再問。') => html`<p class="note">由 AI 產生。${t}</p>`;
/**
 * 在畫面一角（sel）做一件短的事：顯示進度和取消按鈕，頁面重畫過也會補回。
 * → {signal, say(文字, 是否仍在想) , fail(錯誤說明)}；完成後由呼叫的一方把結果放進同一個位置。
 */
export function watch(sel, text) {
  const ac = new AbortController(); let now = text, think = true; const show = () => { const e = $(sel); if (!e) return; let p = $('.w-t', e); if (!p) { put(e, waiting(now)); p = $('p', e); p.classList.add('w-t'); $('button', e).onclick = () => ac.abort(); } p.classList.toggle('think', think); p.textContent = now; }; put($(sel), ''); show();
  return { signal: ac.signal, stop: () => ac.abort(), say: (t, on = true) => { now = t; think = on; show(); }, fail: msg => put($(sel), errBox(msg)) };
}
