import { $, $$, html, raw, put, toast, ago, hash } from './dom.js';
import { store, tally } from './store.js';
import { book, load, unitFull, textsOf } from './live.js';
import { cloud, onCloud } from './cloud.js';
import { respond, aiMessage, tryAgain } from './oai.js';
import { DATA } from './ai.js';
import { delBtn, errBox, twice } from './ai-kit.js';
import { cureLink } from './ai-ui.js';
import { play, stop, pause, resume, seek, setRate, unlock, onHand, onPlayer, playing } from './player.js';
import { hush } from './voice.js';
import { kyo, firstSeen, shown } from './reader.js';
import { linesOf, ownOf, ownWords, sayPlain, sayTokens, yomiReady, isHist, bareOf, namesFrom, kotenSay } from './yomi.js';
import { allHere, toItems, download, packs, dropPack, ready, mb, storeMsg, deviceSay } from './offline.js';
import { saveWork, getWork } from './karte-core.js';
// 聽老師讀：課文、板書、発問、試卷都用 AI 語音讀，逐句標色。
// 畫面底部的播放列（#dock）全站共用一條：課文頁、#narrate 頁、電台都經 listen() 播放。讀音規則在 yomi.js，離線下載在 offline.js。

// —— 收聽設定：只關這部裝置的事，不同步 ——
const KEY = 'kokugo16.ear', EAR = { voice: 'marin', rate: 0, base: 0, drama: false, echo: false, recital: false, tap: false, zh: 'yue', next: true };
let ear = { ...EAR }; try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); for (const k of Object.keys(EAR)) if (typeof v[k] === typeof EAR[k]) ear[k] = v[k]; } catch { /* 用預設 */ }
const setEar = v => { Object.assign(ear, v); try { localStorage.setItem(KEY, JSON.stringify(ear)); } catch { /* 只記在這次打開 */ } };
export const earSet = () => ({ ...ear, rate: rateNow() });
/** 播放列改過的速度只算到設定頁的速度再改為止 */
const rateNow = () => ear.base === store.prefs.rate && ear.rate || Math.min(1.3, Math.max(0.7, store.prefs.rate || 1));
const RATES = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3];
/** 聲音的性別和特點。OpenAI 沒有日文專用的朗讀聲音，全部是同一把聲音讀日文 */
const VOICES = [['marin', '女', '清楚沉着，適合範讀'], ['cedar', '男', '溫厚，適合範讀'], ['coral', '女', '明亮'], ['sage', '女', '平靜'], ['shimmer', '女', '輕柔'], ['alloy', '女', '中性'], ['ash', '男', '乾脆'], ['echo', '男', '平實'], ['verse', '男', '有表情'], ['ballad', '男', '柔和']];
const sexOf = v => VOICES.find(x => x[0] === v)?.[1];

// —— 語氣。只影響怎樣讀，不影響讀甚麼 ——
export const STYLE = {
  read: '日本の国語教師が教室で範読するように、標準語で、落ち着いてはっきり読む。文の意味のまとまりで自然に抑揚をつけ、句点で一呼吸おく。大げさに演じない。',
  recital: '自然な標準語で文学作品を朗読する。意味のまとまりを保ち、情景の変化や余韻を間で伝える。地の文から会話へ移るときは息や声の表情をさりげなく変える。詩は行をまたぐ意味の流れを大切にする。歌わず、過度に芝居がからず、語尾まで丁寧に。',
  easy: '小学校の先生が低学年の子どもに読み聞かせるように、標準語で、ゆっくり、やさしく、はっきり読む。文節の切れ目をわずかにあける。',
  koten: '古文の朗読。ゆったりとした調子で、意味の切れ目に間をおく。ひらがなは書いてあるとおりの現代の発音で読む。',
  word: '単語の読み上げ。標準語のアクセントで、一語をはっきり、ふつうの速さで読む。',
  ask: '教室で先生が生徒に問いかける調子。はっきり、おだやかに。',
  reply: '生徒の手本になる答え方。落ち着いて、はっきり。',
  zh: { yue: '這一句是中文。用香港粵語（廣東話）讀，語氣平和，速度適中。', cmn: '這一句是中文。用普通話讀，語氣平和，速度適中。' },
};
const styleOf = (l, y = 'j1') => l.lang === 'zh' ? STYLE.zh[ear.zh] : l.style || (l.koten ? STYLE.koten : /^e[12]/.test(y) ? STYLE.easy : STYLE.read);
/** 顯示用的一句 → 要合成的一句。who：n 旁白，b 第二把聲音 */
export function voiceLine(l, y, recital = false) { return l.wait ? { wait: l.wait, line: l.n } : { line: l.n, text: l.say, lang: l.lang || 'ja', voice: l.voice || (l.who === 'b' ? partner() : ear.voice), style: recital && !l.koten && !l.style ? STYLE.recital : styleOf(l, y) }; }
const partner = () => sexOf(ear.voice) === '女' ? 'cedar' : 'marin';

// —— 睡着了就停 ——
// 自動接着讀下一節時，如果沒有人在聽，就會整晚合成聲音、整晚收費（一千字最少 US$0.4，思考另計）。所以連續翻了三節，或者四十五分鐘沒有碰過，就停下來；已下載的不收費，不受限。
let touched = Date.now(), chain = 0, sleep = 0, sleepT = 0, napV = '0'; // sleep：0 不定時、'end' 讀完這一節、其他是停的時間；napV：選單現在選了哪一項
const hand = () => { touched = Date.now(); chain = 0; }; for (const k of ['pointerdown', 'keydown']) addEventListener(k, hand, { capture: true, passive: true }); onHand(hand);
/** 可不可以接着讀 L。不可以就說明，按播放才由 next 接着讀 */
function goOn(L, y, next) {
  const end = sleep === 'end'; if (!end && (!ear.drama && allHere(L.map(l => voiceLine(l, y, ear.recital))) || ++chain < 3 && Date.now() - touched < 45 * 60000)) return true;
  sleep = 0; napV = '0'; S.next = next; S.note = end ? '讀完這一節，已停下。' : '已連續讀了一段時間，先停在這裏。按播放就讀下一節。'; paint(); return false;
}
const nap = () => { if (!sleep || sleep === 'end' || Date.now() < sleep) return; sleep = 0; napV = '0'; clearTimeout(sleepT); S.note = '定時到了，已暫停。'; S.noteAt = S.line; setTimeout(() => { pause(); globalThis.speechSynthesis?.cancel(); paint(); }); };
const NAPS = [['0', '不定時'], ['15', '15 分鐘後停'], ['30', '30 分鐘後停'], ['60', '60 分鐘後停'], ['end', '讀完這一節停']];

// —— 播放 ——
let job = null, S = { state: 'idle', line: null, note: '', load: null, busy: '' }, slowT = 0;
const subs = new Set();
/** f({id, line, state})：正在播哪一份、哪一句 */
export const onListen = f => { subs.add(f); return () => subs.delete(f); };
const tell = () => { const v = { id: job?.id ?? null, line: S.line, state: S.state }; subs.forEach(f => f(v)); };
export const listening = () => job && { id: job.id, line: S.line, state: S.state };
/**
 * 播放一份內容，並顯示播放列。要在按鈕的處理函數內呼叫（若之前有 await，先同步叫 unlock()）。
 * j：{id, title, sub, y, lines:[{n, say, lang, who, voice, style, koten, wait}], from:由第幾句, mark(n):標色, inside(e):點句開始時的目標句號, end():播完, pack:{go}, cast():角色朗読的句子}
 */
export function listen(j) {
  unlock(); hush(); if (j) { job = { ...j, base: j.lines }; S = { state: 'loading', line: null, note: j.note || '', load: null, busy: '' }; } if (!job) return;
  S.echo = false; const me = job, L = me.lines.filter(l => l.lang !== 'zh' || ear.zh !== 'none'), from = me.from ?? L[0]?.n ?? 0; ready().then(() => {
    if (job !== me) return;
    play(toItems(L.map(l => voiceLine(l, me.y, me.kind === 'page' && ear.recital))), {
      id: 'dock', from, rate: rateNow(), gap: me.gap ?? 220, ahead: 6, title: me.title, artist: me.sub ? me.sub + '・AI 語音' : undefined,
      echo: () => me.kind === 'page' && ear.echo,
      onEcho: v => { if (job === me) { S.echo = v; paint(); } },
      onLine: ({ line }) => { if (job !== me) return; S.line = me.from = line; if (S.noteAt !== line) S.note = ''; me.mark?.(line); nap(); paint(); tell(); },
      onMiss: (item, e) => { // 讀不準、斷線、到了用量上限：這一句改用裝置的聲音，並說明原因
        if (job !== me || ['cancelled', 'login_required', 'stopped'].includes(e?.code)) return null; const p = deviceSay(item.text, { rate: rateNow(), lang: item.lang }); if (!p) return null;
        S.note = ['upstream_error', 'upstream_refused', 'bad_request', 'bad_media', 'not_found'].includes(e?.code) ? '這一句 AI 讀不準，改用裝置的聲音' : e?.code === 'offline' ? '沒有網絡，改用裝置的聲音' : e?.code === 'timeout' ? '網絡太慢，這一句改用裝置的聲音' : aiMessage(e); S.noteAt = item.line; if (e?.upstream === 'transcript_mismatch') S.miss = item; paint(); return p;
      },
    }).then(() => { if (job !== me) return; me.mark?.(null); me.from = undefined; S.line = null; S.state = 'idle'; paint(); tell(); me.end?.(); }, e => {
      if (job !== me || e?.code === 'stopped' && playing()) return; S.state = 'idle'; if (e?.code !== 'stopped') S.note = aiMessage(e); paint(); tell();
    });
  });
  paint();
}
onPlayer(({ state, id }) => { if (!job || id !== 'dock' && id !== null) return; if (id === null && playing()) return; if (S.state !== state) { S.state = state; S.slow = false; clearTimeout(slowT); if (state === 'loading') slowT = setTimeout(() => { if (S.state === 'loading') { S.slow = true; paint(); } }, 8000); if (state === 'idle') globalThis.speechSynthesis?.cancel(); paint(); tell(); } });
/** 收起播放列並停止 */
export function close() { const j = job; if (!j) return; abort?.abort(); job = null; if (playing() === 'dock') stop(); globalThis.speechSynthesis?.cancel(); j.mark?.(null); S = { state: 'idle', line: null, note: '', load: null, busy: '' }; paint(); tell(); }
onCloud(() => { if (!cloud.in) close(); });
addEventListener('hashchange', () => { if (job?.kind === 'page' && !location.hash.startsWith('#' + job.pack.go)) close(); }); // 離開了那一篇課文

const I = { play: 'M7 4.500v15l12-7.500z', pause: 'M7 5h3.500v14H7zM13.500 5H17v14h-3.500z', prev: 'M6 5h2.500v14H6zM19 5v14L9.500 12z', next: 'M15.500 5H18v14h-2.500zM5 5v14l9.500-7z', shut: 'M6.400 5 12 10.600 17.600 5 19 6.400 13.400 12 19 17.600 17.600 19 12 13.400 6.400 19 5 17.600 10.600 12 5 6.400z' };
const icon = k => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${I[k]}"/></svg>`;
const status = () => { const L = job.lines, k = S.line == null ? 0 : L.filter(l => l.n <= S.line).length; return S.note || S.busy || (S.echo && S.state === 'playing' ? '到你跟讀' : '') || (S.load ? `下載中 ${S.load.done}／${S.load.all} 句　${mb(S.load.size)}` : S.state === 'loading' ? S.slow ? '老師正在想怎樣讀，請等一等' : '正在準備聲音' : `${k}／${L.length}　AI 語音`); };
let drawn = '';
/** 每讀一句都會叫：只有按鈕有變才重畫，否則打開中的速度選單會被關掉 */
function paint() {
  let d = $('#dock'); document.body.classList.toggle('docked', !!job); if (!job) { d?.remove(); drawn = ''; return; }
  if (!d) { drawn = ''; d = document.createElement('div'); d.id = 'dock'; d.setAttribute('role', 'region'); d.setAttribute('aria-label', '朗讀播放列'); document.body.append(d); }
  const on = S.state === 'playing' || S.state === 'loading', shape = [job.id, job.title, on, rateNow(), !!job.cast, ear.drama, ear.echo, ear.recital, !!job.inside, ear.tap, !!S.load, napV, S.miss?.line, String(cureLink(S.note))].join(); if (shape === drawn) { $('#dock .note').textContent = status(); return; } drawn = shape; const b = document.activeElement?.closest?.('#dock [data-act]')?.dataset.act;
  put(d, html`<div class="dk"><button class="go" data-act="narrate.toggle" aria-label="${on ? '暫停' : '播放'}">${icon(on ? 'pause' : 'play')}</button><button data-act="narrate.prev" aria-label="上一句">${icon('prev')}</button><button data-act="narrate.next" aria-label="下一句">${icon('next')}</button>
    <div class="grow"><b lang="ja">${job.title}</b><span class="note" role="status">${status()}</span></div><button data-act="narrate.close" aria-label="停止並收起">${icon('shut')}</button></div>
  <div class="dk opt">${cureLink(S.note)}${S.miss ? html`<button data-act="narrate.retry">再試 AI 讀不準的一句</button>` : ''}<label class="sr" for="dk-r">速度</label><select id="dk-r" data-change="narrate.rate">${RATES.map(r => html`<option value="${r}" ${raw(Math.abs(r - rateNow()) < 0.04 ? 'selected' : '')}>${r.toFixed(1)} 倍</option>`)}</select>
    ${job.kind === 'page' ? html`<button data-act="narrate.replay">重聽</button>
      <button data-act="narrate.echo" aria-pressed="${ear.echo}">逐句跟讀</button>
      ${!job.lines.some(l => l.koten) ? html`<button data-act="narrate.recital" aria-pressed="${ear.recital}">朗誦</button>` : ''}` : ''}
    ${job.cast ? html`<button data-act="narrate.drama" aria-pressed="${ear.drama}">分角色讀</button>` : ''}${job.inside ? html`<button data-act="narrate.tap" aria-pressed="${ear.tap}">點句跳讀</button>` : ''}${job.pack ? html`<button data-act="narrate.save">${S.load ? '取消下載' : '下載'}</button>` : ''}<label class="sr" for="dk-s">定時停止</label><select id="dk-s" data-change="narrate.sleep">${NAPS.map(([v, t]) => html`<option value="${v}" ${raw(v === napV ? 'selected' : '')}>${t}</option>`)}</select><a class="btn" href="#narrate">設定</a></div>`);
  if (b) $(`#dock [data-act="${b}"]`)?.focus({ preventScroll: true });
}
// 播放列開着而選了「點句跳讀」：點課文任何一句就由那裏讀起；沒有選就照常查字典
document.addEventListener('click', e => { if (!job?.inside || !ear.tap || String(getSelection())) return; const n = job.inside(e.target); if (n == null) return; e.stopPropagation(); e.preventDefault(); jump(n); }, true);
function jump(n) { if (!job) return; S.next = null; job.from = n; playing() === 'dock' ? seek(n) : listen(); }

// —— 課文 ——
const docs = new Map();
/** 一篇課文全部各節（作者的注音要整篇一起看） */
export const textDocs = id => { let p = docs.get(id); if (!p) { p = Promise.all([yomiReady(), ...book.text[id].parts.map((_, i) => load(`texts/${id}-${i}.json`))]).then(([, ...D]) => ({ D, hint: ownOf(D) })).catch(e => { docs.delete(id); throw e; }); docs.set(id, p); } return p; };
export async function textLines(id, part) { const { D, hint } = await textDocs(id); return linesOf(D[part], { hint }); }
/** 畫面上的課文是哪一篇 */
function where() {
  let h = location.hash.slice(1); try { h = decodeURIComponent(h); } catch { /* 照原文 */ } const part = +(($('#part') || $('#tpart'))?.value || 0), id = h.slice(2).split('--')[0], u = h.startsWith('u-') && book.unit[id], t = h.startsWith('t-') && book.text[id];
  if (u) { const L = textsOf(u), now = shown()?.id; return L.length && $('#txt') ? { text: L.includes(now) ? now : u.text, part, y: u.y } : { y: u.y }; } return t && $('#txt') ? { text: t.id, part, lib: true, y: t.g < 7 ? 'e' + t.g : 'j1' } : {};
}
/** 沒有課文檔的頁（古文、貼文、講義例句）：由畫面讀回注音 */
function domLines() {
  const by = new Map(); for (const e of $$($('.focused [data-koten]') ? '.focused .txt [data-l]' : '.txt [data-l]')) { const n = +e.dataset.l, l = by.get(n) || { n, toks: [], yomi: '' }; by.set(n, l); if (e.dataset.say) l.yomi += e.dataset.say; let m = ''; for (const c of e.childNodes) { if (c.nodeName !== 'RUBY') { m += c.textContent; continue; } const rt = c.querySelector('rt'), b = c.textContent.slice(0, c.textContent.length - (rt?.textContent.length || 0)); m += rt ? `{${b}${rt.classList.contains('a') ? ':' : ';'}${rt.textContent}}` : b; } l.toks.push(e.classList.contains('t') ? [m, 1] : m); }
  const L = [...by.values()], hist = isHist(L.map(l => l.toks.map(t => typeof t === 'string' ? t : t[0]).join('')).join('')), hint = ownOf([{ p: L.map(l => ['', 0, l.toks]) }]);
  return L.map(l => ({ n: l.n, plain: bareOf(l.toks.map(t => typeof t === 'string' ? t : t[0]).join('')).trim(), koten: !!l.yomi, say: l.yomi ? kotenSay(l.toks.map(t => typeof t === 'string' ? t : t[0]).join(''), l.yomi) : sayTokens(l.toks, { hist, hint }) })).filter(l => /[ぁ-ヿ一-龯々]/.test(l.plain));
}
const markPage = n => { $$('.txt .on').forEach(x => x.classList.remove('on')); if (n == null) return; const L = $$(`.txt [data-l="${n}"]`); L.forEach(x => x.classList.add('on')); L[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); };
const insidePage = e => { const l = e.closest?.('.txt [data-l]'); return l ? +l.dataset.l : null; };
/** 課文頁「聽老師讀」：由畫面上看得見的一句開始。from：指定句 */
export async function page(from) {
  if (job?.kind === 'page' && from == null && job.same?.()) { toggle(); return; } const box = $('.focused .txt') || $('#txt') || $('.txt'); if (!box) return; unlock(); hush(); const w = where(), at = location.hash;
  from ??= firstSeen(box); await yomiReady(); let L; try { L = w.text ? await textLines(w.text, w.part) : domLines(); } catch { toast('課文載入不到，檢查網絡後再試'); return; } if (location.hash !== at || !L.length) return;
  const head = L.find(l => l.n >= from) || L[0], title = $('#main h1')?.textContent || '課文', key = w.text ? `t-${w.text}-${w.part}` : `d-${hash(L.map(l => l.plain).join('')).toString(36)}`;
  tally({ t: { 聽讀: [1, 0] } });
  const same = () => { const v = where(); return location.hash.split('--')[0] === at.split('--')[0] && v.text === w.text && (v.part ?? 0) === (w.part ?? 0) && !!$('.txt [data-l]'); };
  const j = { id: key, kind: 'page', same, title, y: w.y, lines: L, from: head.n, mark: n => { if (n != null && !same()) { close(); return; } markPage(n); }, inside: insidePage, pack: { go: at.slice(1).split('--')[0] }, cast: w.text && L.some(l => l.plain.includes('「')) ? () => castLines(w.text, w.part, L, w.y) : null,
    end: async () => { // 自動翻到下一節再讀
      if (!ear.next || !same() || !w.text || !book.text[w.text].parts[w.part + 1]) return; const next = await textLines(w.text, w.part + 1).catch(() => null); if (job?.id !== key || !next || !goOn(next, w.y, turn)) return; turn();
    } }, turn = async () => {
      const b = $(`#main [data-act=part][data-arg="${w.part + 1}"]`); if (w.lib) location.hash = `t-${w.text}--${w.part + 1}`; else if (b) b.click(); else return;
      for (let i = 0; i < 60; i++) { await new Promise(f => setTimeout(f, 100)); if (job?.id !== key) return; if (where().part === w.part + 1 && $('.txt [data-l]')) { page(0); return; } } };
  listen(j); if (ear.drama && j.cast) drama(true);
  const r = box.getBoundingClientRect(); if (!box.closest('.focused') && (r.top > innerHeight * 0.3 || box.classList.contains('v') && Math.abs(r.top - 130) > 60)) scrollBy({ top: r.top - 130, behavior: 'smooth' }); // 播放列遮住底部，把課文移上去
}
function toggle() { if (!job) return; if (S.next) { const f = S.next; S.next = null; S.note = ''; unlock(); f(); return; } const V = globalThis.speechSynthesis; if (S.state === 'playing') { if (V?.speaking) { V.pause(); S.state = 'paused'; paint(); } else pause(); } else if (S.state === 'paused') { if (V?.paused && V.speaking) { V.resume(); S.state = 'playing'; paint(); } else resume(); } else if (S.state !== 'loading') listen(); else stop(); }

// —— 分角色朗讀（ドラマ朗読） ——
/** 把每句再分成旁白和「」內的話；引號跨句時一直算到收引號為止 */
export function units(L) {
  let deep = 0, para = -1, long = 0; const out = [], cutQ = (s, d) => { const o = []; let b = '', q = d > 0; for (const c of s) { if (c === '「' && d++ === 0) { if (b.trim()) o.push([q, b]); b = c; q = true; continue; } b += c; if (c === '」' && d > 0 && --d === 0) { o.push([true, b]); b = ''; q = false; } } if (b.trim()) o.push([q, b]); return [o, d]; };
  for (const l of L) {
    if (l.para !== para) { para = l.para; if (deep && /^[\s　]*「/.test(l.plain) || long > 30) deep = long = 0; } const [a, d] = cutQ(l.plain, deep), [b] = cutQ(l.say, deep), same = a.length === b.length; deep = d; long = d ? long + 1 : 0;
    if (!same) out.push({ ...l, line: l.n, q: false, id: out.length }); else a.forEach(([q, s], i) => out.push({ line: l.n, para: l.para, plain: s.trim(), say: b[i][1].trim(), q, id: out.length }));
  } return out;
}
const CAST = { type: 'object', properties: {
  people: { type: 'array', maxItems: 24, items: { type: 'object', properties: { id: { type: 'string', description: '英文小寫代號，例如 gon。已有的角色沿用原來的代號' }, name: { type: 'string', description: '角色名，照本文' }, sex: { type: 'string', enum: ['男', '女', '不明'] }, age: { type: 'string', enum: ['子ども', '若者', '大人', '老人'] }, tone: { type: 'string', description: '說話的語氣，日文 20 字以內，例如「ぶっきらぼうで低い声」。根據本文，不要寫是哪位配音員' } } } },
  lines: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer', description: '「」的編號' }, who: { type: 'string', description: '說這句話的角色代號；不是人物說的話或者分不清，就寫 narrator' } } } } } };
const CAST_SYS = `你是日本廣播劇的導演，正在為國語課文的朗讀分配角色。學生是用這個錄音來跟讀和理解課文的，所以分錯人比全部由旁白讀更差。
任務：下面的本文已經分成小段，每個「」前面有編號 [n]。判斷每個編號是誰說的，只回傳編號和角色代號，不要回傳本文的文字。
判斷方法：
1. 先看「」前後的敘述（〜は言いました、〜が答えた），再看稱呼、語尾、敬語和話題，連續對答通常是輪流說。
2. 擬人的動物、物件一樣是角色。同一個角色只用一個代號，即使本文用不同稱呼（例如「兵十」和「あのおやじ」）。
3. 心裏想的話由那個角色讀。書名、招牌、信的內容、引用的詞語、強調用的「」不是對白，寫 narrator。
4. 眾人一起說的話，用一個代號「crowd」，名字寫「みんな」。
5. 分不清就寫 narrator，不要猜。
已有角色表的話沿用同樣的代號，有新角色才加。${DATA}`;
/** 這一節每個「」是誰說的。結果存在 ai/cast-<課文>，同一篇各節共用角色表 → {people, who:Map} */
export async function castOf(text, part, U, signal) {
  const Q = U.filter(u => u.q), key = hash(U.map(u => (u.q ? '1' : '0') + u.plain).join('|')).toString(36), old = await getWork('cast', text).catch(() => null), hit = old?.parts?.[part]; if (hit?.h === key) return { people: old.people, who: new Map(Object.entries(hit.who).map(([n, w]) => [+n, w])) };
  const known = old?.people || [], num = new Map(Q.map((u, i) => [i + 1, u.id])); let i = 0;
  const { json } = await respond({ task: 'cast', model: 'main', effort: 'medium', schema: CAST, name: 'cast', signal, system: CAST_SYS, input: `課文：「${book.text[text].title}」${book.text[text].author}\n已有角色表：${known.length ? JSON.stringify(known.map(({ id, name }) => ({ id, name }))) : '（未有）'}\n<<<\n${U.map(u => u.q ? `[${++i}]${u.plain}` : u.plain).join('\n').replace(/<<<|>>>/g, '')}\n>>>` });
  // 只收認得的編號和角色；其餘一律歸旁白
  const clean = s => String(s || '').replace(/[^\p{L}\p{N}ー、。・ ]/gu, '').slice(0, 30), people = [...known]; for (const p of json.people) { const id = String(p.id).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20); if (id && id !== 'narrator' && !people.some(x => x.id === id)) people.push({ id, name: clean(p.name) || id, sex: p.sex, age: p.age, tone: clean(p.tone) }); }
  const who = {}; for (const { n, who: w } of json.lines) { const id = String(w).toLowerCase().replace(/[^a-z0-9]/g, ''); if (num.has(n) && !(num.get(n) in who) && people.some(p => p.id === id)) who[num.get(n)] = id; }
  const save = { title: `${book.text[text].title}　角色表`, unit: book.text[text].unit || '', people, parts: { ...old?.parts, [part]: { h: key, who } } }; saveWork('cast', text, save);
  return { people, who: new Map(Object.entries(who).map(([n, w]) => [+n, w])) };
}
/** 角色 → 聲音和語氣：按角色表次序派，旁白的聲音盡量不重用 */
export function castVoices(people) {
  const pool = { 女: VOICES.filter(v => v[1] === '女' && v[0] !== ear.voice).map(v => v[0]), 男: VOICES.filter(v => v[1] === '男' && v[0] !== ear.voice).map(v => v[0]) }, n = { 女: 0, 男: 0 }, out = new Map();
  people.forEach((p, i) => { const s = p.sex === '不明' ? i % 2 ? '女' : '男' : p.sex, L = pool[s] || pool.男; const voice = L[n[s]++ % L.length]; const AGE = { 子ども: '幼さの残る、明るく軽い話し方', 若者: '若々しい話し方', 大人: '落ち着いた大人の話し方', 老人: '年を重ねた、ゆったりした話し方' }; out.set(p.id, { voice, style: `物語の登場人物のせりふ。${AGE[p.age] || ''}。${p.tone ? p.tone + '。' : ''}気持ちをこめるが、言葉ははっきり、標準語の発音で読む。書いてある文字は変えない。` }); }); return out;
}
let abort = null;
async function castLines(text, part, L, y) {
  abort?.abort(); abort = new AbortController(); const U = units(L), { people, who } = await castOf(text, part, U, abort.signal), V = castVoices(people);
  return { people: people.filter(p => [...who.values()].includes(p.id)), lines: U.map(u => ({ n: u.line, plain: u.plain, say: u.say, y, ...(who.has(u.id) ? V.get(who.get(u.id)) : {}) })) };
}
async function drama(on) {
  const me = job; if (!me?.cast) return; if (!on) { me.lines = me.base; if (playing() === 'dock') listen(); else paint(); return; }
  S.busy = '正在分配角色，先由一把聲音讀'; paint();
  try { const c = await me.cast(); if (job !== me || !ear.drama) return; me.lines = c.lines; S.busy = ''; const was = playing() === 'dock' && S.state !== 'paused'; if (!c.people.length) toast('這一節分不出說話的角色，全部由旁白讀'); else toast(`旁白之外有 ${c.people.length} 個角色：${c.people.map(p => p.name).join('、').slice(0, 40)}`); if (was) listen(); else paint(); }
  catch (e) { if (job !== me) return; S.busy = ''; S.note = aiMessage(e); paint(); }
}

// —— 一課的板書、発問、語句，一張試卷 ——
/** 板書、発問沒有注音：先照本文作者注過的讀法，人名再蓋過去 */
const namesOf = async m => { const L = textsOf(m); if (!L.length) return new Map(); const D = (await Promise.all(L.map(textDocs))).flatMap(x => x.D); return new Map([...ownWords(D), ...namesFrom(D)]); };
const JA = /[ぁ-ヿ一-龯]/;
export async function lessonScript(id) {
  const m = book.unit[id], u = await unitFull(id); await yomiReady(); const hint = await namesOf(m).catch(() => new Map()), secs = [], T = s => sayPlain(s, { hint });
  const make = async (k, name, list) => { const lines = []; for (const x of list) { if (!x || !x.wait && !JA.test(x.show)) continue; lines.push({ n: lines.length, ...x, say: x.wait ? '' : x.say || (x.lang === 'zh' ? x.show : await T(x.show)) }); } if (lines.some(l => l.say)) secs.push({ k, name, lines }); };
  if (m.mode === 'full') for (const [w, id] of textsOf(m).entries()) for (let i = 0, n = book.text[id].parts.length; i < n; i++) secs.push({ k: w ? `t${w}p${i}` : 'p' + i, name: (w ? book.text[id].title : '本文') + (n > 1 ? ` ${i + 1}` : ''), text: [id, i], lines: (await textLines(id, i)).map(l => ({ ...l, show: l.plain })) });
  if (m.mode === 'koten') await make('p0', '本文', u.text.flatMap(t => t.ja.map((l, i) => ({ show: bareOf(l), say: t.yomi[i] && kotenSay(l, t.yomi[i]), koten: true }))).filter(l => l.say && l.show.trim()));
  if (m.mode === 'lesson') await make('p0', '例句', u.lesson.flatMap(s => (s.ex || []).flatMap(([j, z]) => [{ show: j }, { show: z, lang: 'zh' }])));
  if (m.mode === 'write') await make('p0', '範文', u.write.model.split('\n').flatMap(p => p.match(/[^。！？]+[。！？]*」?/g) || []).map(show => ({ show })));
  await make('ban', '板書', [{ show: u.meate.ja, head: 'めあて' }, { show: u.board.title.replace(/[\s　]+/g, '　') }, ...u.board.cols.flatMap(c => [{ show: c.h, style: STYLE.ask }, ...c.items.map(show => ({ show }))]), { show: 'まとめ。' + u.board.sum }].map(l => ({ ...l, say: undefined })));
  await make('qs', '発問', (u.qs || []).flatMap(q => [{ show: q.q, style: STYLE.ask }, { wait: 6000 }, { show: q.a, who: 'b', style: STYLE.reply }, { wait: 1200 }]));
  await make('words', '語句', (u.words || []).flatMap(w => [{ show: w.w + (w.r !== w.w ? `（${w.r}）` : ''), say: undefined, word: w }, { show: w.zh, lang: 'zh' }, { wait: 700 }]));
  for (const s of secs) if (s.k === 'words') for (const l of s.lines) if (l.word) { const v = await sayPlain(l.word.w); l.say = v === l.word.w ? v : l.word.r; l.style = STYLE.word; delete l.word; }
  return { id: 'u-' + id, title: m.title, sub: m.author, y: m.y, secs, go: 'u-' + id };
}
export async function examScript(id) {
  const x = (await load('exams.json')).find(e => e.id === id), m = book.exam[id]; await yomiReady(); const secs = [];
  for (const [i, p] of x.parts.entries()) if (p.passage?.length) { const lines = []; for (const l of p.passage) { const plain = bareOf(l), toks = [l.replace(/([ぁ-ゖァ-ヶー一-龯])[ 　](?=[ぁ-ゖァ-ヶー一-龯])/g, '$1')]; for (const s of /\{/.test(l) ? [toks[0]] : toks[0].match(/[^。！？]+[。！？]*[」』）]*/g) || []) if (JA.test(s)) lines.push({ n: lines.length, show: bareOf(s).trim(), say: /\{/.test(s) ? sayTokens([s]) : await sayPlain(s), plain }); } secs.push({ k: 'x' + i, name: p.title.slice(0, 1) + '　本文', lines }); }
  return { id: 'x-' + id, title: m.title, sub: m.kind, y: m.y, secs, go: 'exam-' + id };
}

// —— 頁面：#narrate（設定和下載）、#narrate-u-<課>、#narrate-x-<試卷> ——
let view = null, sec = '', P = [], loading = null, err = '';
const secNow = () => view?.secs.find(s => s.k === sec) || view?.secs[0];
const jobId = s => view.id + '-' + s.k;
const markBox = n => { $$('#nb .on').forEach(x => x.classList.remove('on')); const e = n != null && $(`#nb [data-n="${n}"]`); if (e) { e.classList.add('on'); e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } };
const all = () => view.secs.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.say.length, 0), 0);
function start(s, from) {
  if (!s) return; const i = view.secs.indexOf(s), v = view, cast = s.text && s.lines.some(l => l.show.includes('「'));
  listen({ id: jobId(s), kind: 'list', title: `${view.title}　${s.name}`, sub: view.sub, y: view.y, lines: s.lines, from, mark: n => { if (view === v && secNow() === s) markBox(n); }, inside: null, pack: { go: view.go }, cast: cast ? () => castLines(s.text[0], s.text[1], s.lines, view.y) : null,
    end: () => { const next = v.secs[i + 1]; const go = () => { sec = next.k; me.draw?.(); start(next); }; if (ear.next && next && view === v && goOn(next.lines, v.y, go)) go(); } });
  if (ear.drama && cast) drama(true);
}
const me = {
  async enter(arg) { view = null; err = ''; P = await packs(); const [k, id] = [arg[0], arg.slice(2)]; if (arg[1] === '-' && (k === 'u' && book.unit[id] || k === 'x' && book.exam[id])) { view = await (k === 'u' ? lessonScript(id) : examScript(id)); sec = view.secs[0]?.k || ''; } },
  render: () => view ? list() : home(),
  mount() { const L = listening(); if (view && L?.id === jobId(secNow() || {})) markBox(L.line); },
  leave() { loading?.abort(); if (!cloud.in || job?.kind === 'list') close(); },
  acts: {
    page: () => page(), toggle, close,
    replay: () => step(0),
    echo: () => { setEar({echo:!ear.echo}); if (S.echo && !ear.echo) step(1); paint(); toast(ear.echo ? '每句讀完會留時間讓你跟讀' : '連續朗讀'); },
    recital: () => { setEar({recital:!ear.recital}); listen(); toast(ear.recital ? '改用朗誦語氣，會重新合成聲音' : '改用課堂範讀'); },
    prev: () => step(-1), next: () => step(1),
    retry: () => { const m = S.miss; if (!m) return; S.miss = null; tryAgain(m.text, m.opt); jump(m.line); },
    tap: () => { setEar({ tap: !ear.tap }); paint(); toast(ear.tap ? '點課文任何一句，就由那裏讀起' : '點課文照常查字典'); },
    drama: () => { setEar({ drama: !ear.drama }); paint(); drama(ear.drama); },
    save: () => save(),
    sec: a => { sec = a; me.draw(); }, play: () => start(secNow()), at: a => { const s = secNow(); if (job?.id === jobId(s)) jump(+a); else start(s, +a); },
    voice: a => { setEar({ voice: a }); me.draw(); listen({ id: 'try-' + a, title: '試聽', lines: [{ n: 0, say: '山路を登りながら、こう考えた。智に働けば角が立つ。情に棹させば流される。' }] }); },
    zh: a => { setEar({ zh: a }); me.draw(); }, cont: () => { setEar({ next: !ear.next }); me.draw(); },
    whole: () => whole(), 'stop-load': () => loading?.abort(),
    'drop-pack': async (a, b) => { if (!twice(b)) return; await dropPack(a); P = await packs(); me.draw(); toast('已刪除'); },
  },
  change: { sleep: v => { clearTimeout(sleepT); sleep = v === 'end' ? v : +v ? Date.now() + v * 60000 : 0; napV = v; if (+v) sleepT = setTimeout(nap, v * 60000 + 200); paint(); }, rate: v => { setEar({ rate: +v, base: store.prefs.rate }); setRate(+v); paint(); } },
};
export default me;
function step(d) { if (!job) return; const N = [...new Set(job.lines.filter(l => !l.wait).map(l => l.n))], at = S.line ?? job.from ?? N[0], i = N.indexOf(at), n = N[Math.max(0, Math.min(N.length - 1, (i < 0 ? 0 : i) + d))]; jump(n); }
/** 下載播放列現在這一份 */
async function save() {
  const j = job; if (!j) return; if (S.load) { abort?.abort(); return; } const ac = abort = new AbortController(); S.load = { done: 0, all: 0, size: 0 }; paint();
  try { const p = await download(j.lines.filter(l => l.lang !== 'zh' || ear.zh !== 'none').map(l => voiceLine(l, j.y, j.kind === 'page' && ear.recital)), { id: j.id, title: j.title, kind: 'read', go: j.pack.go, signal: ac.signal, onStep: v => { if (job === j) { S.load = v; paint(); } } }); toast(`已下載 ${p.n} 句，${mb(p.size)}${p.miss.length ? `，有 ${p.miss.length} 句未能合成` : ''}`); }
  catch (e) { const t = storeMsg(e) || aiMessage(e); if (t) toast(t); } finally { if (job === j) { S.load = null; paint(); } }
}
async function whole() {
  const v = view; loading = new AbortController(); const L = v.secs.flatMap(s => s.lines).filter(l => l.lang !== 'zh' || ear.zh !== 'none'); let i = 0; const show = s => { const e = $('#nl'); if (e) e.textContent = s; }; me.draw();
  try { const p = await download(L.map(l => ({ ...voiceLine(l, v.y), line: i++ })), { id: v.id, title: v.title, kind: 'lesson', go: 'narrate-' + v.id, signal: loading.signal, onStep: ({ done, all, size }) => show(`已下載 ${done}／${all} 句，${mb(size)}`) }); toast(`整課已下載，${mb(p.size)}`); }
  catch (e) { err = storeMsg(e) || aiMessage(e); } loading = null; P = await packs(); if (view === v) me.draw();
}
const list = () => {
  const s = secNow(), g = book.year[view.y]?.g ?? 7, had = P.find(p => p.id === view.id && !p.part), L = listening();
  return html`<div class="band" style="padding-bottom:0"><div class="in"><p><a href="#${view.go}">← ${view.title}</a></p><h1 lang="ja" class="${kyo(g)}">${view.title}</h1><p class="dim" style="margin:6px 0 12px">聽這一課。AI 語音，讀音按課文的注音。</p><div class="tabs" role="tablist">${view.secs.map(x => html`<button role="tab" aria-selected="${x === s}" data-act="narrate.sec" data-arg="${x.k}" lang="ja">${x.name}</button>`)}</div></div></div>
  <div class="band" style="padding-top:16px"><div class="in" style="max-width:820px">${s ? html`<div class="row"><button class="pri" data-act="narrate.play"><span>由頭聽「<span lang="ja">${s.name}</span>」</span></button>${loading ? html`<button data-act="narrate.stop-load">取消下載</button>` : html`<button data-act="narrate.whole">${had ? '重新下載整課' : `下載整課（約 ${mb(all() * 1300)}）`}</button>`}</div>
  ${errBox(err)}<p class="note" id="nl" role="status" style="min-height:1.6em;margin-top:8px">${(had ? `已下載，${mb(had.size)}，沒有網絡也可以聽。` : '點任何一句，就由那裏讀起。')}</p>
  <ol id="nb" class="lines ${kyo(g)}">${s.lines.map(l => l.wait ? l.wait > 3000 ? html`<li class="note gapp">（停 ${l.wait / 1000} 秒，先自己想）</li>` : '' : html`<li><button data-act="narrate.at" data-arg="${l.n}" data-n="${l.n}" class="${L?.id === jobId(s) && L.line === l.n ? 'on' : ''} ${l.lang === 'zh' ? 'zh' : ''}" lang="${l.lang === 'zh' ? 'zh-Hant-HK' : 'ja'}">${l.head ? html`<small class="dim">${l.head}　</small>` : ''}${l.show}</button></li>`)}</ol>` : html`<p>這一課沒有可以朗讀的日文。</p>`}</div></div>`;
};
const home = () => html`<div class="band"><div class="in" style="max-width:820px"><h1>聽老師讀</h1><p style="margin:10px 0 0;max-width:44em">課文、板書、発問和試卷本文都可以用 AI 語音聽。在課文頁按「聽老師讀」就會由看到的一句開始，讀到哪裏標到哪裏。</p>
  <h2 style="margin-top:28px">範讀的聲音</h2><p class="note">按一下就試聽，並且用這把聲音。分角色讀的時候，其他聲音會派給各個角色。</p><ul class="rows">${VOICES.map(([v, s, d]) => html`<li><span><b lang="en">${v}</b>　${s}聲<span class="note">${d}</span></span><button data-act="narrate.voice" data-arg="${v}" aria-pressed="${ear.voice === v}" class="${ear.voice === v ? 'pri' : ''}">${ear.voice === v ? '正在用' : '試聽'}</button></li>`)}</ul>
  <h2 style="margin-top:28px">中文解釋用甚麼話讀</h2><div class="row">${[['yue', '廣東話'], ['cmn', '普通話'], ['none', '不讀中文']].map(([k, n]) => html`<button data-act="narrate.zh" data-arg="${k}" aria-pressed="${ear.zh === k}" class="${ear.zh === k ? 'pri' : ''}">${n}</button>`)}</div>
  <h2 style="margin-top:28px">讀完一節</h2><button data-act="narrate.cont" aria-pressed="${ear.next}">${ear.next ? '自動接着讀下一節' : '停在那裏'}</button><p class="note" style="margin-top:8px">沒有下載過的課文，每讀一千字最少 US$0.4，老師用最高強度想讀法，思考另計。連續讀了三節，或者四十五分鐘沒有人碰過，會先停下來問你；已下載的不收費，可以一直讀下去。睡前聽，可以在播放列選定時停止。</p>
  <h2 style="margin-top:28px">已下載</h2>${P.length ? html`<p class="note">共 ${mb(P.reduce((a, p) => a + p.size, 0))}，只存在這部裝置。很久沒有打開這個網站，瀏覽器可能會自行清除。</p><ul class="rows lk">${P.map(p => html`<li><a href="#${p.go}"><span lang="ja">${p.title}</span><span class="note">${mb(p.size)}　${p.n} 句　${p.part ? '未下載完' : ago(p.at)}${p.miss?.length ? `　${p.miss.length} 句未能合成` : ''}</span></a>${delBtn('narrate.drop-pack', p.id)}</li>`)}</ul>` : html`<p class="dim">未有。在播放列按「下載」，就可以在沒有網絡的地方聽。</p>`}
  <p class="note" style="margin-top:28px">讀音：人名、難讀的字和作者特別注音的詞，會先換成假名才交給 AI 讀；古文用現代發音的讀法。AI 有時仍會讀錯高低音，聲調以字典的標記為準。整句讀不準的時候，會改用裝置自帶的日文聲音。</p></div></div>`;

