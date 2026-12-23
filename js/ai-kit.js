import { $, html, toast, announce, mmss } from './dom.js';
import { waiting } from './ai-ui.js';
import { aiMessage, Recorder, transcribe } from './oai.js';
import { hush } from './voice.js';
import { CloudError } from './cloud.js';
import { quote } from './ai.js';
// AI 功能頁共用：提示詞的固定段落、較長的工作、錯誤說明、刪除、用說話輸入；等待、出錯、AI 標示的畫法在 ai-ui.js。各頁一律用這兩處的寫法，不要各自再寫一套。
export { waiting, errBox, aiNote, doing } from './ai-ui.js';

// —— 提示詞 ——
export const STUDENT = '學生是香港的成年人，母語粵語，識繁體中文和英文，日語能力 N1，正在自學日本人的國語課程：漢字看得懂，讀音、和語語感、助詞、敬語未必穩。解說用繁體中文書面語（香港用詞），日文放在「」。不用 Markdown 標記，不用 emoji，不空泛稱讚；不肯定就直接說不肯定。';
/** 有名稱的一段資料，包在界線內 */
export const fence = (name, t) => `${name}：\n${quote(t ?? '')}`;

// —— 等待 ——
export const AWAY = '老師用最高強度思考，可能比預計多等幾分鐘。可以先看這個網站的其他頁，做好會通知你。做好之前不要鎖上手機或切到其他 app，否則要重做。';
/** 目前的工作：說明正在做甚麼、等了多久，可以取消。draw：重畫這一頁 */
export function job(draw) {
  let ac = null, t0 = 0, timer = 0, text = ''; const sec = () => `已等 ${Math.round((Date.now() - t0) / 1000)} 秒`, me = {
    get on() { return !!ac; },
    /** 開始；傳回這一次的 signal。之後用 done(signal) 收尾，已被取代的一次不會影響新的 */
    start(t) { ac?.abort(); ac = new AbortController(); t0 = Date.now(); text = t; clearInterval(timer); timer = setInterval(() => { const e = $('#job-s'); if (e) e.textContent = sec(); }, 1000); const s = ac.signal; draw(); return s; },
    say(t) { text = t; const e = $('#job-t'); if (e) e.textContent = t; },
    done(s) { if (!ac || s && ac.signal !== s) return false; ac = null; clearInterval(timer); return true; },
    stop() { const a = ac; me.done(); a?.abort(); },
    view: (act, note = '') => waiting(text, act, { id: 'job-t', note: html`<span id="job-s">${sec()}</span>${note ? html`　${note}` : ''}` }),
  }; return me;
}

// —— 出錯 ——
/** 錯誤 → 給使用者看的一句；自己按取消的是空字串 */
export const oops = e => { if (!(e instanceof CloudError) && !e?.code) console.error(e); return e instanceof CloudError || e?.code ? aiMessage(e) : /Failed to fetch|\.json|Load failed|NetworkError/.test(String(e?.message)) ? '教材檔案載入不到，檢查網絡後再試。' : aiMessage(e); };

// —— 刪除 ——
const sure = new Map(), keyOf = (act, arg) => `${location.hash}|${act}|${arg ?? ''}`; // 等第二下的按鈕 → 計時器。記在這裏而不是按鈕上：五秒內頁面重畫過，第二下仍然算數
/** 這個按鈕是不是已經按過第一下 */
export const armed = (act, arg) => sure.has(keyOf(act, arg));
/** 刪除要按兩下：第一下改成「確定刪除」，五秒後還原。say：刪除之後有甚麼會不見。→ 第二下才傳回 true */
export function twice(b, say = '', label = '確定刪除') {
  const { act, arg = '' } = b.dataset, k = keyOf(act, arg), was = b.dataset.was || b.textContent; if (sure.has(k)) { clearTimeout(sure.get(k)); sure.delete(k); return true; }
  b.dataset.was = was; b.textContent = label; b.classList.add('red'); say ? toast(say) : announce('再按一次' + label);
  sure.set(k, setTimeout(() => { sure.delete(k); for (const x of document.querySelectorAll('[data-was]')) if (keyOf(x.dataset.act, x.dataset.arg) === k) { x.textContent = x.dataset.was; delete x.dataset.was; x.classList.remove('red'); } }, 5000)); return false;
}
export const delBtn = (act, arg = '', label = '刪除') => armed(act, arg) ? html`<button class="quiet red" data-act="${act}" data-arg="${arg}" data-was="${label}">確定刪除</button>` : html`<button class="quiet" data-act="${act}" data-arg="${arg}">${label}</button>`;

// —— 用說話代替打字 ——
const CUT = { hidden: '你離開了畫面，', max: '已錄滿，', lost: '咪高峰斷了，' };
/**
 * 錄完一段轉成文字，交給 got。只在按下按鈕後開咪；leave() 時要叫 stop()。
 * 不是由使用者停的錄音（離開畫面、錄滿）只停下，問過才轉成文字；轉不到的時候錄音仍留着，可以再試。
 * press(arg, got, 詞)：按鈕都用同一個事件名，arg 是 ''（開始或說完了）、send、drop、cancel。
 */
export function talkIn(draw) {
  let rec = null, last = null, why = '', ac = null, err = '', turn = 0; // last：{blob, ms} 錄好而未轉成文字的
  const take = async (r, reason) => { why = reason; rec = null; const t = turn; try { const { blob, ms } = await r.stop(); if (t === turn) last = { blob, ms }; } catch (e) { if (t === turn) err = oops(e); } return t === turn && !!last; };
  const send = async (got, keywords) => {
    if (!last || ac) return; const t = turn, c = ac = new AbortController(); err = ''; draw();
    try { const text = await transcribe(last.blob, { keywords, signal: c.signal }); if (t !== turn) return; last = null; text.trim() ? got(text.trim()) : err = '聽不到內容，再錄一次。'; } catch (e) { if (t !== turn) return; err = oops(e); } ac = null; draw();
  };
  const me = {
    /** 正在錄音 */
    get on() { return !!rec; },
    async press(arg, got, keywords) {
      if (arg === 'cancel') { ac?.abort(); return; } if (arg === 'drop') { last = null; err = why = ''; draw(); return; } if (arg === 'send') return send(got, keywords); if (ac || last) return; const t = turn; err = '';
      if (rec) { if (await take(rec, '')) return send(got, keywords); if (t === turn) draw(); return; }
      hush(); const r = rec = new Recorder({ max: 600, onTick: showRec, onEnd: async w => { if (rec !== r) return; await take(r, w); if (t === turn) draw(); } }); try { await r.start(); } catch (e) { if (rec === r) { rec = null; err = oops(e); } } if (t === turn) draw();
    },
    stop() { turn++; rec?.cancel(); ac?.abort(); rec = last = ac = null; err = why = ''; },
    view: act => html`${rec ? recLine() : ''}${ac ? waiting('正在轉成文字', act, { arg: 'cancel', note: '取消之後，錄音仍會留着。' }) : last ? html`<p class="note" style="flex-basis:100%;margin:0">${CUT[why] || ''}錄了 ${mmss(last.ms)}，未轉成文字。</p><button type="button" data-act="${act}" data-arg="send">${err ? '再試轉成文字' : '轉成文字'}</button><button type="button" class="quiet" data-act="${act}" data-arg="drop">不要這段錄音</button>` : html`<button type="button" data-act="${act}" data-arg="">${rec ? '說完了' : '用說話輸入'}</button>`}${err ? html`<span class="note red" role="alert">${err}</span>` : ''}`,
  }; return me;
}
/** 錄音中的一行：紅點、時間、音量。showRec 是 Recorder 的 onTick */
export const recLine = (v = { ms: 0, level: 0 }, cls = '') => html`<p class="rec ${cls}"><i></i>錄音中　<span id="rec-t">${mmss(v.ms)}</span><meter id="rec-v" min="0" max="1" value="${v.level}" aria-label="音量"></meter></p>`;
export const showRec = ({ ms, level }) => { const a = $('#rec-t'), b = $('#rec-v'); if (a) a.textContent = mmss(ms); if (b) b.value = level; };
