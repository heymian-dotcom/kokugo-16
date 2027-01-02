import { CloudError } from './cloud.js';
import { mediaURL, speak, wav } from './oai.js';
// AI 語音的播放器：全站共用一個 <audio>。
// iOS 只准「在使用者手勢內播放過」的那個元素之後自動接着播，所以不可以每句新建一個。
let el = null, run = null;
const subs = new Set();
/** f({state:'loading'|'playing'|'paused'|'idle', line, id}) */
export const onPlayer = f => { subs.add(f); return () => subs.delete(f); };
const tell = (state, line) => { try { if (navigator.mediaSession) navigator.mediaSession.playbackState = state === 'idle' ? 'none' : state === 'paused' ? 'paused' : 'playing'; } catch { /* 舊瀏覽器 */ } subs.forEach(f => f({ state, line: line ?? run?.line ?? null, id: run?.id ?? null })); };
let hand = null;
/** 有人在鎖屏畫面或耳機按了播放、下一句……時叫 f：narrate.js 用來知道仍有人在聽 */
export const onHand = f => { hand = f; };
const audio = () => { if (!el) { el = new Audio(); el.preload = 'auto'; el.setAttribute('playsinline', ''); el.addEventListener('pause', () => { if (run?.on && !el.ended) tell('paused'); }); el.addEventListener('playing', () => { if (run?.on) tell('playing'); }); } return el; };
/** 在按鈕的處理函數內（未 await 之前）呼叫一次，之後就可以由程式播放 */
export function unlock() { const a = audio(); if (run?.on) return; a.src = blank(100); a.play()?.catch(() => {}); }
/** 0.05 秒為單位的靜音：聽力題留時間作答。用真的聲音播，鎖屏時才不會被系統當作播完而停掉 */
const blanks = new Map();
function blank(ms) { let u = blanks.get(ms); if (!u) blanks.set(ms, u = URL.createObjectURL(wav(new Int16Array(Math.ceil(ms / 50) * 400), 8000))); return u; }
/** 長句分段，每段最多約 260 字。離線下載要用同一種分法 */
export const cut = s => { if (s.length <= 260) return [s]; const L = []; let b = ''; for (const x of s.match(/[^。！？、\n]+[。！？、\n」』）]*|[。！？、\n」』）]+/g) || [s]) { if (b && (b + x).length > 260) { L.push(b); b = ''; } b += x; while (b.length > 500) { L.push(b.slice(0, 500)); b = b.slice(500); } } if (b) L.push(b); return L; };
export const playing = () => run?.id ?? null;
export function stop() { const r = run; if (!r) return; run = null; el?.pause(); r.halt(new CloudError('stopped')); media(null); tell('idle', null); }
export function pause() { el?.pause(); }
export function resume() { if (run) el?.play()?.catch(() => {}); }
export function setRate(v) { if (run) run.rate = v; if (el) { el.defaultPlaybackRate = el.playbackRate = v; } }
/** 跳到第 n 句 */
export function seek(line) { if (run) { run.jump = Math.max(0, line); run.next?.(); } }

function media(o) {
  const m = navigator.mediaSession; if (!m) return;
  try { m.metadata = o && self.MediaMetadata ? new MediaMetadata({ title: o.title || '朗讀', artist: o.artist || '國語十六年・AI 語音', album: '國語十六年', artwork: [{ src: new URL('img/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }] }) : null; } catch { /* 不影響播放 */ }
  const set = { play: resume, pause, stop, nexttrack: () => run && seek(run.line + 1), previoustrack: () => run && seek(run.line - 1) };
  for (const [k, f] of Object.entries(set)) try { m.setActionHandler(k, o ? () => { hand?.(); f(); } : null); } catch { /* 個別動作不支援 */ }
}
/**
 * 播放一串句子。items 是以下一種，長句會自動分段：
 *   {text, voice, style, …speak 的選項}、{media: 已合成的媒體 id}、{url: 'blob:…' 或傳回它的函數}（自己的錄音、離線的聲音）、{wait: 毫秒}（靜音）
 *   另可帶 line（屬於第幾句，要由小到大；省略就是次序）、rate（這一句固定用這個速度，例如自己的錄音用 1）。
 * from：由第幾句開始；ahead：預先合成幾句；gap：句與句之間的毫秒；onLine({line})；
 * onMiss(item, 錯誤)：這一句合成不到時的後備（例如裝置語音），傳回 Promise 就等它完結再讀下一句，可附 cancel()；傳回別的就照舊跳過。
 * 讀完 resolve；stop() 或播放別的內容時以 {code:'stopped'} reject。要在使用者手勢內呼叫。
 */
const SKIP = ['upstream_error', 'upstream_refused', 'bad_request', 'bad_media', 'not_found']; // 個別一句合成不到就跳過，不為一句停下整課；連續三句才當作壞了
export function play(items, { id = 'x', from = 0, rate = 1, gap = 180, ahead = 4, echo, onEcho, title, artist, onLine, onMiss } = {}) {
  stop(); unlock(); let halt; const stopped = new Promise((_, no) => { halt = no; }); stopped.catch(() => {});
  const parts = items.flatMap((it, i) => { const line = it.line ?? i; return it.media || it.url || it.wait ? [{ ...it, line }] : cut(it.text).filter(t => /[\p{L}\p{N}]/u.test(t)).map(text => ({ ...it, text, line })); }), src = [];
  const me = run = { id, line: from, rate, halt, on: false, jump: -1, next: null }; media({ title, artist });
  const get = i => { if (!parts[i]) return null; const { line, media: ready, url, wait, text, rate: own, ...opt } = parts[i]; if (!src[i]) { src[i] = url ? Promise.resolve().then(() => typeof url === 'function' ? url() : url) : wait ? Promise.resolve(blank(wait)) : ready ? mediaURL(ready) : speak(text, opt); /* 停止時不取消預載中的一兩句：錢已經付了，重播時用得着 */ src[i].catch(() => { src[i] = null; }); } return src[i]; };
  const start = line => { const i = parts.findIndex(p => p.line >= line); return i < 0 ? parts.length : i; };
  const one = (url, own) => new Promise((ok, no) => {
    const a = audio(), end = f => { a.onended = a.onerror = null; me.on = false; me.next = null; f(); };
    a.onended = () => end(ok); a.onerror = () => end(() => no(new CloudError('bad_media'))); me.next = () => end(ok);
    a.src = url; a.defaultPlaybackRate = a.playbackRate = own || me.rate; a.preservesPitch = a.webkitPreservesPitch = true; me.on = true;
    a.play()?.catch(e => { if (me === run && me.on && e?.name === 'NotAllowedError') end(() => no(new CloudError('gesture'))); }); // 換 src 造成的 AbortError 不理
  });
  const loop = async () => {
    let shown = -1, miss = 0, duration = 0;
    for (let i = start(from); i < parts.length;) {
      tell('loading', parts[i].line); let url;
      const fallback = async e => {
        if (run !== me) return true; const alt = onMiss?.(parts[i], e);
        if (alt?.then) { me.line = parts[i].line; if (shown !== me.line) { shown = me.line; onLine?.({ line: shown }); } tell('playing'); await Promise.race([alt.catch(() => {}), new Promise(ok => { me.next = ok; })]); me.next = null; alt.cancel?.(); if (run !== me) return true; miss = 0; if (me.jump >= 0) { duration = 0; i = start(me.jump); me.jump = -1; } else i++; return true; }
        if (parts.length < 2 || ++miss > 2 || !SKIP.includes(e?.code)) throw e; i++; return true;
      };
      try { url = await get(i); miss = 0; } catch (e) { if (await fallback(e)) continue; }
      for (let k = 1; k <= ahead; k++) get(i + k);
      if (run !== me) return; if (me.jump >= 0) { duration = 0; i = start(me.jump); me.jump = -1; continue; } me.line = parts[i].line; if (shown !== me.line) { shown = me.line; onLine?.({ line: shown }); }
      try { await one(url, parts[i].rate); } catch (e) {
        if (run !== me) return;
        // 舊的 blob URL 可能因快取滿了被回收，清掉重取一次
        if (e?.code === 'bad_media' && !parts[i].wait) {
          src[i] = null;
          try { url = await get(i); if (run !== me) return; await one(url, parts[i].rate); }
          catch (e2) { if (await fallback(e2)) continue; }
        } else if (await fallback(e)) continue;
      }
      if (run !== me) return;
      if (me.jump >= 0) { duration = 0; i = start(me.jump); me.jump = -1; el.pause(); continue; }
      // 長句或角色對白可由幾個片段組成。整句播完才留跟讀時間，重用靜音，毋須再合成。
      const same = parts[i + 1]?.line === parts[i].line;
      duration += Number.isFinite(el.duration) ? el.duration : 0;
      if (!same && echo?.() && !parts[i].wait) {
        onEcho?.(true);
        await one(blank(Math.min(45, Math.ceil(duration + .6)) * 1000));
        if (run !== me) return;
        onEcho?.(false);
        if (me.jump >= 0) { duration = 0; i = start(me.jump); me.jump = -1; el.pause(); continue; }
      }
      if (!same) duration = 0;
      i++; if (gap && !same && i < parts.length && !document.hidden) await new Promise(f => setTimeout(f, gap / me.rate)); // 鎖屏時一停聲就會被系統暫停，所以不留空隙
    }
  };
  return Promise.race([loop(), stopped]).finally(() => { if (run === me) { run = null; media(null); tell('idle', null); } });
}
/** voice.js 用的樣子（和 window.claude.use('tts') 相同） */
export function asVoice() {
  const lines = new Set();
  return {
    all: true, // 可以一次交整課，播放器自己逐句預載
    languages: async () => ['ja'], onState: () => () => {}, onLine: f => { lines.add(f); return () => lines.delete(f); },
    speak: (L, { title } = {}) => play(L.map(({ text }) => ({ text })), { id: 'voice', rate: L[0]?.rate || 1, gap: L[0]?.gapBeforeMs ?? 180, title, onLine: v => lines.forEach(f => f(v)) }),
    stop: async () => stop(), rate: setRate,
  };
}
