import { $, $$, html, raw, put, toast, hideToast, announce, ago, uid } from './dom.js';
import { cloud, onCloud } from './cloud.js';
import { aiMessage, pickPhoto, putMedia, shrink } from './oai.js';
import { dropItem, saveItem, saveText, setPrefs, store, tally } from './store.js';
import { book, go, unitFull } from './live.js';
import { kanjiMap } from './dict.js';
import { strokes } from './kanji.js';
import { openWord } from './sheet.js';
import { body, toolbar, rb } from './reader.js';
import { toolActs } from './tools.js';
import { dropWork, getWork, listWork, noteKarte, saveWork } from './karte-core.js';
import { annotate, bare, joinPages, tailAt } from './furi.js';
import { ASK, aidFor, findChars, forSend, judgeDrill, judgeHand, judgeTown, readPage, swap } from './photo-ask.js';
import { oldForms } from './forms.js';
import { isHist } from './yomi.js';
import { quote, redPen } from './ai.js';
import { penHtml } from './markview.js';
import { AWAY, aiNote, delBtn, errBox, twice, waiting } from './ai-kit.js';
import { askView } from './ask-box.js';
import { calm, cropOf, dropLoose, dropPics, fetchMedia, fillPics } from './pic-kit.js';
// 影相：手寫批改、漢字練習、自己的書、街上的日文。
// #photo 首頁；#photo-<模式>[-<課 id>] 影相；#photo-w-<id> 一份結果；#photo-n-<書摘 id> 讀自己的書。
// 正在做的一份留在記憶體，離開這一頁也會繼續；認好字就存檔，關掉網頁也可以由「核對文字」接着做。

const MODES = {
  hand: { name: '手寫批改', max: 4, say: '拍作文或習作。先轉成文字給你核對，再用紅筆批改，並講寫字。', go: '老師批改', wait: '老師正在批改和看字，約需一至兩分鐘' },
  kanji: { name: '漢字練習', max: 3, say: '拍一頁練字紙。逐個字看寫得對不對，哪一個寫得最好。', go: '老師逐個字看', wait: '老師正在逐個字看，約需一至兩分鐘' },
  book: { name: '自己的書', max: 10, say: '拍書、報紙、信、海報。變成可以點字查的課文，加上五個難處和三條問題。', go: '存入書摘', wait: '' },
  town: { name: '街上的日文', max: 4, say: '拍餐牌、告示、招牌、商品。解釋文字、用法和背景。', go: '老師解釋', wait: '老師正在看，約需半分鐘' },
};
const KIND = m => MODES[m]?.name || '影相';
let at = { k: 'home' }, on = false, works = [];
const jobs = {}, aids = new Map(); // 每種模式一份；書摘的講解
const draw = () => calm(() => photo.draw?.());
const keepPhotos = () => store.prefs.photoKeep !== false;
const free = u => { if (u?.startsWith('blob:')) URL.revokeObjectURL(u); };
const newJob = (mode, more) => ({ id: uid(), mode, unit: '', y: '', task: '', want: '', title: '', sec: '', place: '', stage: 'pick', pages: [], err: '', step: '', live: '', ...more });
function drop(J) { J.ac?.abort(); for (const p of J.pages) { free(p.url); free(p.cut?.url); } if (jobs[J.mode] === J) delete jobs[J.mode]; }

// —— 選相、裁剪、轉向 ——
async function add(J, got) { for (const x of got) { if (J.pages.length >= MODES[J.mode].max) { toast(`一次最多 ${MODES[J.mode].max} 頁，先做完這幾頁`); break; } J.pages.push({ k: uid(), src: x.blob, base: x.blob, url: URL.createObjectURL(x.blob), w: x.w, h: x.h, sw: x.w, sh: x.h, turn: 0, crop: null, cut: null, text: '' }); } J.err = ''; draw(); }
let choosing = null;
/** 由相簿一次選多張。要在按鈕的處理函數內直接呼叫 */
function album(J) {
  choosing?.remove(); const i = choosing = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp'; i.multiple = MODES[J.mode].max > 1; i.hidden = true; document.body.append(i); i.oncancel = () => i.remove();
  i.onchange = async () => { const F = [...(i.files || [])], side = F.length > 4 ? 2560 : 3072; i.remove(); if (!F.length) return; /* 張數多就細一點：手機的畫布記憶體有限 */ J.busy = `正在打開 ${F.length} 張相片`; draw(); const got = []; let bad = 0; for (const f of F.slice(0, MODES[J.mode].max)) try { got.push(await shrink(f, { side, quality: 0.92 })); } catch { bad++; } J.busy = ''; if (bad) toast(`${bad} 張打不開，換成 JPEG 或 PNG 再試`); add(J, got); }; i.click();
}
/** 相片改過：已存的一份不再對，之後重新上載 */
function stale(p) { free(p.cut?.url); p.cut = null; p.read = false; if (p.m) { dropLoose([p.m]).catch(() => {}); p.m = ''; } }
async function rotate(p) {
  p.turn = (p.turn + 1) % 4; const c = p.crop, n = p.turn ? await shrink(p.src, { side: 3072, turn: p.turn, quality: 0.92 }) : { blob: p.src, w: p.sw, h: p.sh };
  free(p.url); Object.assign(p, { base: n.blob, w: n.w, h: n.h, url: URL.createObjectURL(n.blob) }); await crop(p, c && { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w });
}
async function crop(p, c) { stale(p); p.crop = c; if (!c) return; const s = await shrink(p.base, { side: 2560, crop: c, quality: 0.9 }); p.cut = { ...s, url: URL.createObjectURL(s.blob) }; }
/** 裁剪框：拖四角或中間；鍵盤用方向鍵 */
function cutter(el, p) {
  const box = $('.ph-box', el), c = p.draft ||= { ...(p.crop || { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }) }; let d = null; const MIN = 0.06, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const show = () => { box.style.cssText = `left:${c.x * 100}%;top:${c.y * 100}%;width:${c.w * 100}%;height:${c.h * 100}%`; }; show();
  const move = (h, o, dx, dy) => { if (h === 'm') { c.x = clamp(o.x + dx, 0, 1 - o.w); c.y = clamp(o.y + dy, 0, 1 - o.h); return show(); } if (h.includes('w')) { const x = clamp(o.x + dx, 0, o.x + o.w - MIN); c.w = o.x + o.w - x; c.x = x; } else c.w = clamp(o.w + dx, MIN, 1 - o.x); if (h.includes('n')) { const y = clamp(o.y + dy, 0, o.y + o.h - MIN); c.h = o.y + o.h - y; c.y = y; } else c.h = clamp(o.h + dy, MIN, 1 - o.y); show(); };
  el.addEventListener('pointerdown', e => { const h = e.target.closest('[data-h]'); if (!h) return; e.preventDefault(); h.setPointerCapture?.(e.pointerId); const r = el.getBoundingClientRect(); d = { h: h.dataset.h, x: e.clientX, y: e.clientY, o: { ...c }, W: r.width, H: r.height }; });
  el.addEventListener('pointermove', e => { if (d) move(d.h, d.o, (e.clientX - d.x) / d.W, (e.clientY - d.y) / d.H); }); for (const x of ['pointerup', 'pointercancel']) el.addEventListener(x, () => { d = null; });
  el.addEventListener('keydown', e => { const h = e.target.dataset?.h, k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (h && k) { e.preventDefault(); move(h, { ...c }, k[0] * 0.02, k[1] * 0.02); } });
}

// —— 第一步：認字 ——
const step = (J, t) => { J.step = t; const e = $('#ph-step'); if (e && at.J === J) e.textContent = t; };
/** 同時做幾件，按次序傳回結果 */
async function pool(L, n, f) { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, L.length) }, async () => { while (i < L.length) { const k = i++; out[k] = await f(L[k], k); } })); return out; }
async function start(J) {
  if (!J.pages.length) { toast('先拍一張或者選一張相片'); return; } J.stage = 'reading'; J.err = J.live = ''; J.ac = new AbortController(); const { signal } = J.ac, n = J.pages.length; step(J, '正在準備相片'); draw(); scrollTo(0, 0);
  try {
    for (const p of J.pages) if (!p.cut) { const s = await forSend(p.base, p.w, p.h); p.cut = { ...s, url: s.blob === p.base ? '' : URL.createObjectURL(s.blob) }; } if (signal.aborted) throw { code: 'cancelled' };
    let done = 0, fail = null;
    const say = () => step(J, J.mode === 'kanji' ? `正在找出每一個字（${done}／${n}）` : `正在讀相片上的字，每頁讀兩次互相核對（讀好 ${done}／${n} 頁）`); say();
    await pool(J.pages, 2, async (p, i) => { if (!p.read) try { // 一頁失敗，其餘照讀完；再試時只讀未讀到的
      if (J.mode === 'kanji') Object.assign(p, await findChars(p.cut.blob, { want: J.want, signal }));
      else Object.assign(p, await readPage(p.cut.blob, { mode: J.mode, n: i + 1, of: n, hint: J.mode === 'town' ? J.place : '', signal, onText: t => { if (J.first !== undefined && J.first !== i) return; J.first = i; J.live = t; const e = $('#ph-live'); if (e && at.J === J) { e.hidden = false; e.textContent = bare(t); e.scrollTop = e.scrollHeight; } } })); p.read = true; } catch (e) { fail ||= e; return; } finally { if (J.first === i) delete J.first; } done++; say();
    });
    if (fail) throw fail; J.joins = J.pages.slice(0, -1).map((p, i) => { const q = J.pages[i + 1], open = tailAt(p.text) < p.text.length; return p.ends && q.starts || open && (p.ends || q.starts); });
    if (J.mode === 'hand' && !J.unit && !J.task) J.task = J.pages[0].head || ''; if (J.mode === 'book' && !J.sec) { const N = J.pages.map(p => p.page).filter(x => /^[\d０-９一二三四五六七八九十百〇]+$/.test(x)); if (N.length) J.sec = `p.${N[0]}${N.length > 1 ? `–${N[N.length - 1]}` : ''}`; }
    J.stage = 'check'; J.step = J.live = ''; if (J.pages.some(p => p.text || p.chars?.length)) { store1(J, 'read'); upload(J); } draw(); if (on && at.J === J) { scrollTo(0, 0); announce('認好字，請核對'); } else toast('相片的字認好了，請核對', { act: 'go', arg: 'photo-' + J.mode, label: '去看' });
  } catch (e) { delete J.first; J.stage = 'pick'; J.step = J.live = ''; J.err = aiMessage(e); draw(); }
}
/** 認好字才存相片，中途不要就不會留在伺服器。存不到不影響批改 */
function upload(J) { J.saving = Promise.all(J.pages.map(p => p.m || !p.cut ? null : putMedia(p.cut.blob).then(id => { p.m = id; }, () => {}))).then(() => { if (!J.gone && J.stage === 'check') return store1(J, 'read'); }); }
const pagesOf = J => J.pages.map(p => ({ m: p.m || '', w: p.cut?.w || p.w, h: p.cut?.h || p.h, text: p.text, head: p.head || '', starts: !!p.starts, ends: !!p.ends, ...(p.chars ? { chars: p.chars } : {}), ...(p.odd?.length ? { odd: p.odd } : {}) }));
const textOf = J => joinPages(J.pages.map(p => p.text), J.joins || []);
const store1 = (J, stage, more) => { J.saved = true; return saveWork('photo', J.id, { title: titleOf(J, more?.result), unit: J.unit, mode: J.mode, stage, y: J.y, task: J.task, want: J.want, name: J.title, sec: J.sec, place: J.place, joins: J.joins || [], pages: pagesOf(J), ...more }); };
const short = (t, n = 16) => { const a = [...bare(t).replace(/\s+/g, ' ').trim()]; return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); };
const titleOf = (J, r) => J.mode === 'hand' ? book.unit[J.unit]?.title || J.task && short(J.task, 24) || short(textOf(J)) || '手寫' : J.mode === 'kanji' ? '練字：' + [...new Set(J.pages.flatMap(p => (p.chars || []).map(x => x.c)))].slice(0, 8).join('') : J.mode === 'book' ? `${J.title || short(textOf(J))}${J.sec ? `　${J.sec}` : ''}` : short(String(r?.what || '').replace(/。$/, '') || J.place || textOf(J), 24);
/** 認好字之後關過網頁：由存檔接着做 */
const resume = (id, d) => ({ ...newJob(d.mode), id, saved: true, unit: d.unit || '', y: d.y || '', task: d.task || '', want: d.want || '', title: d.name || '', sec: d.sec || '', place: d.place || '', joins: d.joins || [], stage: 'check', pages: (d.pages || []).map(p => ({ ...p, k: uid(), doubts: [], url: '', cut: null })) });
const blobOf = async p => p.cut?.blob || (p.m ? fetchMedia(p.m).catch(() => null) : null);

// —— 第二步：講解 ——
const yearOf = J => book.unit[J.unit]?.y || J.y || store.prefs.year;
async function judge(J) {
  J.err = ''; for (const p of J.pages) if (p.chars) p.chars = p.chars.map(({ next, ...x }) => next === undefined ? x : { ...x, c: next }).filter(x => x.c);
  if (J.mode === 'book') return finishBook(J); const text = textOf(J), M = MODES[J.mode];
  if (J.mode === 'kanji' ? !J.pages.some(p => p.chars?.length) : text.length < (J.mode === 'hand' ? 8 : 1)) { toast(J.mode === 'kanji' ? '沒有要看的字' : '文字太短，先補上相片裏的字'); return; }
  J.stage = 'judging'; J.ac = new AbortController(); const { signal } = J.ac; step(J, M.wait); draw(); scrollTo(0, 0);
  try {
    const blobs = await Promise.all(J.pages.map(blobOf)), seen = blobs.every(Boolean); let r, points = [];
    if (J.mode === 'hand') {
      const u = book.unit[J.unit]?.mode === 'write' ? await unitFull(J.unit) : null, w = u?.write, y = yearOf(J), plain = bare(text); let n = 0; const tick = t => { n++; if (n < 2) step(J, `${t}，等另一位老師`); };
      const [A, B] = await Promise.allSettled([redPen({ y, task: w ? `${w.task}（${w.form}，${w.min}〜${w.max}字）` : J.task || '（學生沒有說明課題，按內容判斷體裁）', rubric: w?.rubric || [], text: plain, sample: w?.model, unit: J.unit, photo: true, save: false, signal, onStep: t => { if (!n) step(J, t); } }).then(v => { tick('文章改好了'); return v; }), seen ? judgeHand({ text: plain, blobs, odd: J.pages.flatMap(p => p.odd || []), signal }).then(v => { tick('字看好了'); return v; }) : null]);
      if (signal.aborted || A.reason && (B.reason || !B.value)) throw A.reason || B.reason; const pen = A.value || null, hand = B.value || null, lost = A.reason || B.reason; r = { text: plain, pen, hand, old: await oldForms(plain), ...(lost ? { lost: aiMessage(lost) } : {}) }; points = hand?.points || []; tally({ t: { 作文: [1, plain.length] } }); // 文章那邊的病歷由 redPen 自己記
    } else if (J.mode === 'kanji') { if (!seen) throw { code: 'bad_image' }; r = await judgeDrill({ pages: J.pages.map((p, i) => ({ blob: blobs[i], chars: p.chars || [] })), signal }); points = r.points; }
    else r = { ...await judgeTown({ text, blobs: blobs.filter(Boolean), place: J.place, signal }), text: bare(text) };
    await J.saving; if (signal.aborted) throw { code: 'cancelled' }; if (r.hand) delete r.hand.points; noteKarte({ kind: 'photo', unit: J.unit, points: (points || []).map(p => ({ ...p, k: J.mode === 'kanji' ? '漢字寫法' : p.k })) }); delete r.points;
    await store1(J, 'done', { result: r, at: Date.now() }); if (!keepPhotos()) { const p = 'ai/photo-' + J.id, d = await getWork('photo', J.id); if (d) await dropPics(p, d, noPics); } const here = on && at.J === J, id = J.id; drop(J);
    if (here) go('photo-w-' + id); else toast('老師看好了', { act: 'go', arg: 'photo-w-' + id, label: '去看' });
  } catch (e) { J.stage = 'check'; J.step = ''; J.err = aiMessage(e); if (J.saved && !J.gone) store1(J, 'read'); draw(); }
}
const noPics = d => ({ ...d, pages: d.pages.map(p => ({ ...p, m: '' })) });

// —— 自己的書：存入書摘，逐節讀 ——
const NOTE = 'paste-'; // 和「貼文讀解」同一個書摘
const src = n => n.ruby || n.text || '';
const sections = name => Object.entries(store.notes).filter(([k, n]) => k.startsWith(NOTE) && n?.book === name).map(([id, n]) => ({ id, n })).sort((a, b) => (a.n.sec || 0) - (b.n.sec || 0) || a.n.at - b.n.at);
const books = () => { const m = new Map(); for (const [k, n] of Object.entries(store.notes)) if (k.startsWith(NOTE) && typeof n?.book === 'string' && n.book) { const b = m.get(n.book) || { name: n.book, n: 0, at: 0, id: '' }; b.n++; if (n.at >= b.at) { b.at = n.at; b.id = k; } m.set(n.book, b); } return [...m.values()].sort((a, b) => b.at - a.at); };
async function finishBook(J) {
  const full = textOf(J); if (!full) { toast('沒有文字可以存'); return; } if (full.length > 20000) { J.err = '一次最多 20,000 字，分開兩次存。'; draw(); return; }
  const name = J.title.trim() || short(full), L = sections(name), id = NOTE + uid(), text = bare(full), first = J.pages[0], last = J.pages[J.pages.length - 1];
  const ok = saveItem('notes', id, { title: `${name}${J.sec ? `　${J.sec}` : L.length ? `（${L.length + 1}）` : ''}`, text, ...(full !== text ? { ruby: full } : {}), at: Date.now(), book: name, sec: (L[L.length - 1]?.n.sec || 0) + 1, cont: !!first.starts, open: !!last.ends && tailAt(full) < full.length, photo: J.id });
  J.title = name; await J.saving; await store1(J, 'done', { note: id, at: Date.now(), pages: pagesOf(J).map(({ text, ...p }) => p) }); if (!keepPhotos()) { const d = await getWork('photo', J.id); if (d) await dropPics('ai/photo-' + J.id, d, noPics); } if (!ok) toast('太長，只存在這部裝置'); const here = on && at.J === J; drop(J); aid(id); here ? go('photo-n-' + id) : toast('已存入書摘', { act: 'go', arg: 'photo-n-' + id, label: '去讀' });
}
/** 這一節實際要讀的字：開頭未完的一句由上一節接過來，結尾未完的一句留給下一節 */
function sectionText(id) {
  const n = store.notes[id]; if (!n) return null; if (!n.book) return { text: src(n), L: [{ id, n }], i: 0 }; const L = sections(n.book), i = L.findIndex(x => x.id === id), p = L[i - 1]?.n, q = L[i + 1]?.n; let t = src(n), joined = false;
  if (p?.open && n.cont) { const s = src(p); t = s.slice(tailAt(s)) + t.replace(/^[\s　]+/, ''); joined = true; } if (n.open && q?.cont) t = t.slice(0, tailAt(t)).trimEnd() || t; return { text: t, L, i, joined, before: p ? src(p) : '' };
}
/** 五個難處、文體、三條問題。在背景做，離開也會做完 */
async function aid(id) {
  const n = store.notes[id], S = sectionText(id); if (!n || !S || aids.get(id)?.ac) return; const a = { ac: new AbortController(), step: '老師在讀這一段，約需一分鐘', err: '' }; aids.set(id, a); const show = () => { if (on && at.k === 'note' && at.id === id) put($('#ph-aid'), aidView(id)); }; show();
  try { const v = await aidFor({ text: S.text, before: S.before, title: n.book || n.title, signal: a.ac.signal, onStep: t => { a.step = t; show(); } }); if (store.notes[id]) saveItem('notes', id, { ...store.notes[id], aid: v }); aids.delete(id); }
  catch (e) { a.ac = null; a.err = aiMessage(e) || '已取消。'; } show();
}

// —— 追問 ——
/** 畫面上的一份結果 → 給 ask-box.js 的一份 */
function topic() {
  if (at.k === 'note') {
    const n = store.notes[at.id], a = n?.aid, id = at.id, turns = n?.chat || []; return n && { key: 'photo-' + id, turns, draw, hint: '哪一句不明白，或者寫下你對上面問題的答案', save: chat => store.notes[id] && saveItem('notes', id, { ...store.notes[id], chat: chat.slice(-40) }),
      ask: () => ({ task: 'photo-ask', effort: 'low', keep: false, role: ASK, y: store.prefs.year, own: n.text, about: `學生正在讀自己的書「${n.book || n.title}」的一段：\n${quote(src(n))}${a ? `\n你出過的問題：${a.qs.map((q, i) => `${i + 1}．${q.q}`).join('　')}` : ''}` }) };
  }
  const w = at.w; if (!w?.data?.result) return null; const d = w.data, r = d.result, id = w.id, turns = d.chat ||= [];
  return { key: 'photo-' + id, turns, draw, hint: '還有哪裏不明白', save: async chat => { const now = await getWork('photo', id); if (now) { now.chat = chat.slice(-40); await saveWork('photo', id, now); } },
    ask: async () => ({ task: 'photo-ask', effort: 'low', keep: false, role: ASK, y: d.y || store.prefs.year, own: r.text || '', pics: turns.length ? [] : (await Promise.all((d.pages || []).map(p => p.m ? fetchMedia(p.m).catch(() => null) : null))).filter(Boolean),
      about: `相片：${KIND(d.mode)}。\n核對過的文字：\n${quote(r.text || '')}\n你講過的（JSON）：\n${quote(JSON.stringify(d.mode === 'hand' ? { edits: r.pen?.edits, sum: r.pen?.sum, items: r.hand?.items?.map(({ c, what, how }) => ({ c, what, how })) } : { what: r.what, items: r.items?.map(({ quote, zh, note }) => ({ quote, zh, note })), culture: r.culture }).slice(0, 9000))}` }) };
}
const chatView = T => html`<section class="ph-ask"><h2>問老師</h2>${askView(T)}</section>`;

// —— 畫面 ——
const pageHead = (title, more = '') => html`<p style="margin-bottom:8px"><a href="#photo">← 影相</a></p><h1>${title}</h1>${more}`;
const wrap = (x, w = 860) => html`<div class="band"><div class="in" style="max-width:${w}px">${x}</div></div>`;
const AI = () => aiNote('讀音和筆畫已和字典核對，其餘可能有錯。');
const img = (p, cls = '') => p.cut?.url || p.url ? html`<img class="${cls}" src="${p.cut?.url || p.url}" width="${p.cut?.w || p.w}" height="${p.cut?.h || p.h}" alt="相片">` : p.m ? html`<img class="${cls}" data-m="${p.m}" width="${p.w}" height="${p.h}" alt="相片載入中">` : html`<p class="note">相片已刪除。</p>`;
const row = w => html`<a class="unit" href="#photo-${w.data.note && store.notes[w.data.note] ? 'n-' + w.data.note : 'w-' + w.id}"><span class="t" lang="ja">${w.title}</span><span class="a">${KIND(w.data.mode)}　${ago(w.at)}${w.data.stage === 'read' ? '　文字未核對' : ''}</span></a>`;
const VIEW = {
  home() {
    const B = books(); return wrap(html`<h1>影相</h1><p style="margin:10px 0 0">拍下手寫的字、書或街上的日文，先轉成文字給你核對，再由老師講解。</p>
    <div class="ph-modes">${Object.entries(MODES).map(([k, m]) => html`<a class="unit" href="#photo-${k}"><span class="t">${m.name}</span><span class="a">${m.say}</span><span class="st">${jobs[k]?.pages.length ? { pick: '未送出', reading: '認字中', check: '待核對', judging: '批改中' }[jobs[k].stage] : ''}</span></a>`)}</div>
    ${B.length ? html`<h2 style="margin-top:32px">書摘</h2>${B.map(b => html`<div class="unit"><a class="t" lang="ja" href="#photo-n-${b.id}">${b.name}</a><span class="a">${b.n} 節　${ago(b.at)}</span><span class="st"><button class="quiet" data-act="photo.more" data-arg="${b.name}">接着拍</button></span></div>`)}<p class="note">在別處貼上的段落在<a href="#paste">貼文讀解</a>。</p>` : ''}
    ${works.length ? html`<h2 style="margin-top:32px">以往拍過的</h2>${works.slice(0, 12).map(row)}${works.length > 12 ? html`<details><summary>更早的 ${works.length - 12} 份</summary>${works.slice(12).map(row)}</details>` : ''}` : ''}
    <h2 style="margin-top:32px">相片怎樣處理</h2>${privacy()}`);
  },
  job() {
    const J = at.J, M = MODES[J.mode]; if (J.stage === 'reading' || J.stage === 'judging') return wrap(html`${pageHead(M.name)}${waiting(J.step, 'photo.stop', { id: 'ph-step', note: AWAY })}<div id="ph-live" class="ph-live" lang="ja" ${raw(J.live ? '' : 'hidden')}>${bare(J.live)}</div>`);
    return J.stage === 'check' ? J.mode === 'kanji' ? checkChars(J) : checkText(J) : choose(J);
  },
  work: () => { const { data: d } = at.w; return wrap(html`${pageHead(at.w.title, html`<p class="note">${KIND(d.mode)}　${ago(at.w.at)}</p>`)}${(RESULT[d.mode] || (() => ''))(d, d.result || {})}${photoRow(d)}`); },
  none: () => wrap(html`${pageHead('找不到這一份')}<p style="margin:12px 0">可能已經刪除，或者還未同步到這部裝置。</p>`),
  note: noteView,
};
const privacy = () => html`<p class="note">按「送去認字」之後，相片才會經你自己的後端送去 OpenAI 認字和講解；接上了 Claude 的話，也會送去 Anthropic 再認一次。相片的拍攝地點等資料已經移除。</p><label class="ph-keep"><input type="checkbox" data-change="photo.keep" ${raw(keepPhotos() ? 'checked' : '')}><span>批改之後保留相片，日後可以對照。不選的話，講解一寫好就由伺服器刪除。</span></label>`;
function choose(J) {
  const M = MODES[J.mode], n = J.pages.length, W = book.units.filter(u => u.mode === 'write'), cutting = J.pages.find(p => p.k === J.cut);
  if (cutting) return wrap(html`<h1>裁剪</h1><p class="note">拖四個角，只留下要讀的部分。旁邊一頁、桌面、手指都裁走，認字會準得多。</p><div class="ph-cut" data-k="${cutting.k}"><img src="${cutting.url}" width="${cutting.w}" height="${cutting.h}" alt="要裁剪的相片" draggable="false"><div class="ph-box"><button data-h="m" aria-label="移動裁剪框"></button>${['nw', 'ne', 'sw', 'se'].map((h, i) => html`<button data-h="${h}" class="${h}" aria-label="${['左上角', '右上角', '左下角', '右下角'][i]}"></button>`)}</div></div><div class="row"><button class="pri" data-act="photo.cutok">就用這部分</button><button data-act="photo.cutall">用整張</button><button data-act="photo.cutno">取消</button></div>`, 720);
  return wrap(html`${pageHead(M.name, html`<p style="margin:10px 0 14px">${M.say}</p>`)}${errBox(J.err)}
  <div class="row"><button class="${n ? '' : 'pri'}" data-act="photo.shoot">${n ? '再拍一頁' : '影相'}</button><button data-act="photo.album">由相簿選${M.max > 1 ? '（可選多張）' : ''}</button></div>${J.busy ? html`<p class="think">${J.busy}</p>` : ''}
  ${n ? html`<ol class="ph-pages">${J.pages.map((p, i) => html`<li>${n > 1 ? html`<b>第 ${i + 1} 頁</b>` : ''}${img(p)}<div class="row"><button data-act="photo.turn" data-arg="${p.k}">轉向</button><button data-act="photo.cut" data-arg="${p.k}">裁剪</button>${n > 1 ? html`<button data-act="photo.up" data-arg="${p.k}" aria-label="第 ${i + 1} 頁移前" ${raw(i ? '' : 'disabled')}>移前</button><button data-act="photo.down" data-arg="${p.k}" aria-label="第 ${i + 1} 頁移後" ${raw(i < n - 1 ? '' : 'disabled')}>移後</button>` : ''}<button class="quiet" data-act="photo.remove" data-arg="${p.k}">移除</button></div></li>`)}</ol>` : html`<p class="note" style="margin-top:12px">拍攝時：紙張放平、光線由旁邊來，字要正向，一頁一張。${J.mode === 'kanji' ? '一張不要多過 80 個字。' : J.mode === 'book' ? '左右兩頁分開拍，或者用裁剪分開。' : ''}</p>`}
  ${J.mode === 'hand' ? html`<label for="ph-unit">是哪一課的作文？</label><select id="ph-unit" data-change="photo.unit"><option value="">不屬於這裏的課</option>${W.map(u => html`<option value="${u.id}" ${raw(u.id === J.unit ? 'selected' : '')}>${book.year[u.y].name}　${u.title}</option>`)}</select>${J.unit ? '' : html`<label for="ph-task" style="display:block;margin-top:10px">題目或要求（可以不填）</label><input type="text" id="ph-task" lang="ja" value="${J.task}" data-input="photo.set" data-arg="task" maxlength="300"><label for="ph-y" style="display:block;margin-top:10px">用哪一個學年的標準批改？</label><select id="ph-y" data-change="photo.set" data-arg="y">${book.years.map(y => html`<option value="${y.id}" ${raw(y.id === (J.y || store.prefs.year) ? 'selected' : '')}>${y.name}</option>`)}</select>`}` : ''}
  ${J.mode === 'kanji' ? html`<label for="ph-want">今日練甚麼字？（可以不填）</label><input type="text" id="ph-want" lang="ja" value="${J.want}" data-input="photo.set" data-arg="want" maxlength="60" placeholder="骨、角、直">` : ''}
  ${J.mode === 'book' ? bookFields(J) : ''}${J.mode === 'town' ? html`<label for="ph-place">在哪裏拍的？（可以不填）</label><input type="text" id="ph-place" value="${J.place}" data-input="photo.set" data-arg="place" maxlength="80" placeholder="例如：京都車站的立食蕎麥店">` : ''}
  <div class="ph-foot">${privacy()}<div class="row"><button class="pri" data-act="photo.start" ${raw(n && !J.busy ? '' : 'disabled')}>送去認字</button>${n ? html`<button class="quiet" data-act="photo.clear">不要了</button>` : ''}</div></div>`);
}
const bookFields = J => html`<label for="ph-book">書名、報名</label><input type="text" id="ph-book" lang="ja" list="ph-books" value="${J.title}" data-input="photo.set" data-arg="title" maxlength="60" placeholder="同一本書用同一個名，會接在一起"><datalist id="ph-books">${books().map(b => html`<option value="${b.name}"></option>`)}</datalist><label for="ph-sec" style="display:block;margin-top:10px">章節或頁碼（可以不填，相片有頁碼會自動填）</label><input type="text" id="ph-sec" lang="ja" value="${J.sec}" data-input="photo.set" data-arg="sec" maxlength="40">`;
/** 核對文字：相片、對不上的地方、可以改的文字 */
function checkText(J) {
  const n = J.pages.length, M = MODES[J.mode], none = !J.pages.some(p => p.text);
  return wrap(html`${pageHead('核對文字')}<p style="margin:10px 0 14px">${none ? '相片裏讀不到日文。可以轉正、裁剪、拍近一點再試，或者在下面自己打。' : '對照相片，錯的直接在文字上改。老師只會根據你核對過的字講解。'}</p>${errBox(J.err)}
  ${J.pages.map((p, i) => html`<section class="ph-page">${n > 1 ? html`<h2>第 ${i + 1} 頁</h2>` : ''}<div class="ph-two"><div><div class="ph-view" tabindex="0">${img(p)}</div><button class="quiet" data-act="photo.zoom" aria-pressed="false">放大相片</button></div>
  <div><div id="ph-d-${p.k}">${doubts(p)}</div><label for="ph-t-${p.k}">${n > 1 ? `第 ${i + 1} 頁的文字` : '文字'}${/\{[^{}]+:/.test(p.text) ? html`<span class="note">　{漢字:かな} 是原書的注音</span>` : ''}</label><textarea id="ph-t-${p.k}" class="ph-text" lang="ja" data-input="photo.text" data-arg="${p.k}" spellcheck="false">${p.text}</textarea><div class="row">${p.text.includes('□') ? html`<button data-act="photo.next" data-arg="${p.k}">看不清的字（□）在哪裏</button>` : ''}<span class="note">${p.twice === false ? '這一頁只讀了一次，請看仔細一點。' : ''}</span></div></div></div>
  ${i < n - 1 ? html`<label class="ph-keep"><input type="checkbox" data-change="photo.join" data-arg="${i}" ${raw(J.joins?.[i] ? 'checked' : '')}><span>最後一句未完，和下一頁直接接上</span></label>` : ''}</section>`)}
  ${J.mode === 'book' ? bookFields(J) : ''}<div class="row ph-foot"><button class="pri" data-act="photo.judge">文字沒有錯，${M.go}</button><button data-act="photo.back">重新拍過</button><button class="quiet" data-act="photo.clear">不要了</button></div>`, 1060);
}
const doubts = p => { const L = p.doubts || [], left = L.filter(d => !d.ok).length; return L.length ? html`<details class="ph-doubt" ${raw(left ? 'open' : '')}><summary>${left ? `有 ${left} 處要你看相片決定` : '對不上的地方都看過了'}</summary><ul>${L.map((d, i) => d.ok ? '' : d.b === undefined ? html`<li><span lang="ja">「${bare(d.a)}」</span><span class="note">${d.why || '老師沒有把握'}</span><button data-act="photo.fine" data-arg="${p.k}|${i}">看過了</button></li>` : html`<li><span lang="ja">…${bare(d.before)}<mark>${d.a || '（無）'}</mark>${bare(d.after)}…</span><span class="row"><button lang="ja" data-act="photo.fine" data-arg="${p.k}|${i}">${d.a ? `「${d.a}」` : '沒有字'}</button><button lang="ja" data-act="photo.pick" data-arg="${p.k}|${i}">${d.b ? `「${d.b}」` : '沒有字'}</button></span></li>`)}</ul></details>` : p.twice ? html`<p class="note">讀了兩次，結果一樣。</p>` : ''; };
/** 核對練字：逐格改 */
function checkChars(J) {
  let n = 0; const all = J.pages.flatMap(p => p.chars || []), boxed = all.some(x => x.box);
  return wrap(html`${pageHead('核對練的字')}<p style="margin:10px 0 14px">${all.length ? `找到 ${all.length} 個字。${boxed ? '' : '這張相的位置指不準，所以只按次序列出。'}認錯了就在格內改成你想寫的字；不是你寫的，清空那一格。` : '找不到手寫的字。拍近一點、光一點再試。'}</p>${errBox(J.err)}
  ${J.pages.map((p, pi) => html`<section class="ph-page">${J.pages.length > 1 ? html`<h2>第 ${pi + 1} 張</h2>` : ''}<div class="ph-map">${img(p)}${(p.chars || []).map((x, i) => x.box ? html`<b style="${boxCss(x.box)}">${n + i + 1}</b>` : '')}</div><p class="note">${p.order || ''}</p><div class="ph-cells">${(p.chars || []).map((x, i) => { n++; return html`<label>${x.box && (p.cut?.url || p.url || p.m) ? cropOf({ src: p.cut?.url || p.url, m: p.m, w: p.cut?.w || p.w, h: p.cut?.h || p.h, box: x.box, size: 60 }) : ''}<span class="note">${n}</span><input type="text" id="ph-c-${pi}-${i}" lang="ja" value="${x.c}" maxlength="2" data-input="photo.char" data-arg="${pi}|${i}" aria-label="第 ${n} 個字"></label>`; })}</div></section>`)}
  <div class="row ph-foot"><button class="pri" data-act="photo.judge" ${raw(all.length ? '' : 'disabled')}>字沒有認錯，老師逐個看</button><button data-act="photo.back">重新拍過</button><button class="quiet" data-act="photo.clear">不要了</button></div>`, 760);
}
const boxCss = b => `left:${b.x / 10}%;top:${b.y / 10}%;width:${b.w / 10}%;height:${b.h / 10}%`;

// —— 結果 ——
const hex = c => c.codePointAt(0).toString(16), std = c => html`<span class="ph-std" data-std="${c}" role="img" aria-label="${c} 的標準字形"></span>`;
const photoRow = d => { const n = (d.pages || []).filter(p => p.m).length, P = d.pages || []; return html`<section class="ph-page"><h2>相片</h2>${n ? html`<details><summary>看原本的相片（${n} 張）</summary>${P.map((p, i) => html`<figure class="ph-fig">${img(p)}${P.length > 1 ? html`<figcaption class="note">第 ${i + 1} 頁</figcaption>` : ''}</figure>`)}</details>` : html`<p class="note">這一份沒有保留相片。</p>`}<div class="row">${n ? delBtn('photo.nopic', '', '只刪除相片') : ''}${delBtn('photo.del', '', '刪除這一份')}</div></section>`; };
const shapes = x => x.jp || x.hk ? html`<dl class="ph-jh">${x.jp ? html`<dt>日本</dt><dd>${x.jp}</dd>` : ''}${x.hk ? html`<dt>香港</dt><dd>${x.hk}</dd>` : ''}</dl>${x.sure ? '' : html`<p class="note">字形的分別是 AI 說的，請對照標準字。</p>`}` : '';
const RESULT = {
  hand(d, r) {
    const h = r.hand, y = book.unit[d.unit]?.y || d.y || store.prefs.year, g = book.year[y]?.g ?? 7; return html`${AI()}${errBox(r.lost && `${r.pen ? '寫字' : '文章'}那部分這次做不到：${r.lost}`)}${r.pen ? penHtml(r.text, r.pen, g) : ''}
    ${r.old?.length ? html`<h2 style="margin-top:32px">寫成了中文字形</h2><p>${r.old.map(([a, b]) => html`<span class="ph-old" lang="ja">${a} → <b class="red">${b}</b></span>`)}</p><p class="note">左邊是你寫的，右邊是日本現在的寫法（依常用漢字表）。</p>` : ''}
    ${h ? html`<h2 style="margin-top:32px">寫字</h2>${h.comment ? html`<p lang="ja" class="red kyo" style="font-size:20px">${h.comment}</p>` : ''}${h.items.length ? h.items.map(x => html`<section class="ph-char"><div class="ph-pair">${x.box && d.pages[x.page]?.m ? html`<figure>${cropOf({ ...d.pages[x.page], src: '', box: x.box, size: 84, label: `你寫的 ${x.c}` })}<figcaption>你寫的</figcaption></figure>` : ''}<figure><a href="#k-${hex(x.c)}">${std(x.c)}</a><figcaption>標準</figcaption></figure></div><div><h3><span lang="ja">${x.c}</span> <span class="tag ${x.level === '錯' ? 'ph-bad' : ''}">${x.level}</span> <span class="tag">${x.kind}</span></h3><p class="note"><span lang="ja">「${x.quote}」</span><span data-st="${x.c}"></span></p><p>${x.what}</p>${shapes(x)}<p><b>這樣改</b>　${x.how}</p>${x.note ? html`<p class="note">${x.note}</p>` : ''}</div></section>`) : html`<p>字形沒有要改的地方。</p>`}
    ${h.good ? html`<p><b lang="ja" class="kyo" style="font-size:24px">${h.good.c}</b>　寫得最好：${h.good.why}</p>` : ''}${h.rules.length ? html`<h3 style="margin-top:20px">原稿用紙的格式</h3><ul class="ph-list">${h.rules.map(x => html`<li>${x.rule}${x.where ? html`（<span lang="ja">${x.where}</span>）` : ''}　${x.how}</li>`)}</ul>` : ''}${h.next ? html`<p class="ans"><b>今日只練一件事</b><br>${h.next}</p>` : ''}` : r.lost ? '' : html`<p class="note" style="margin-top:20px">相片已經不在，所以只批改了文字。</p>`}
    <div class="row" style="margin-top:20px"><button data-act="photo.again">改正轉寫，再批改一次</button>${d.unit && r.pen && book.unit[d.unit]?.mode === 'write' ? html`<button data-act="photo.toessay">放進這一課的原稿用紙</button>` : ''}${y[0] === 'e' ? html`<a class="btn" href="#enikki-p-${at.w.id}">畫成繪日記</a>` : ''}</div>${chatView(topic())}`;
  },
  kanji(d, r) {
    const n = { '○': 0, '△': 0, '×': 0 }; for (const x of r.items || []) if (x.mark in n) n[x.mark]++; const P = d.pages || [];
    return html`${AI()}<p style="font-size:20px"><b class="red">○ ${n['○']}</b>　△ ${n['△']}　× ${n['×']}</p>${r.best ? html`<section class="ph-char"><div class="ph-pair">${one(d, r.items[r.best.i], 96)}<figure>${std(r.items[r.best.i].c)}<figcaption>標準</figcaption></figure></div><div><h3>寫得最好的是第 ${r.best.i + 1} 個</h3><p>${r.best.why}</p></div></section>` : ''}
    ${P.some(p => p.m) && r.items.some(x => x.box) ? P.map((p, pi) => html`<div class="ph-map">${img(p)}${r.items.map((x, i) => x.page === pi && x.box ? html`<b class="${{ '○': 'o', '△': 't', '×': 'x' }[x.mark] || ''}" style="${boxCss(x.box)}">${i + 1}</b>` : '')}</div>`) : ''}
    ${(r.kanji || []).map(k => html`<section class="ph-char"><div class="ph-pair"><figure><a href="#k-${hex(k.c)}">${std(k.c)}</a><figcaption>標準</figcaption></figure></div><div><h3><span lang="ja">${k.c}</span><span class="note" data-st="${k.c}"></span></h3><p>${k.trend}</p><p><b>最要緊</b>　${k.key}</p></div></section>`)}
    <h2 style="margin-top:28px">要調整的</h2>${r.items.some(x => x.mark !== '○') ? html`<ol class="ph-drill">${r.items.map((x, i) => x.mark === '○' ? '' : html`<li>${x.box && P[x.page]?.m ? cropOf({ ...P[x.page], src: '', box: x.box, size: 56 }) : html`<b lang="ja" class="kyo" style="font-size:30px">${x.c}</b>`}<div><b>${i + 1}　${x.mark || '沒有評'}</b>　${x.issue}${x.how ? html`<br><span class="dim">${x.how}</span>` : ''}</div></li>`)}</ol>` : html`<p>全部寫對了。</p>`}${r.next ? html`<p class="ans"><b>下一頁這樣練</b><br>${r.next}</p>` : ''}`;
  },
  book: d => html`<p>這幾頁已存入書摘。${d.note && store.notes[d.note] ? '' : '書摘裏的一節已經刪除。'}</p>${d.note && store.notes[d.note] ? html`<a class="btn pri" href="#photo-n-${d.note}">讀這一節</a>` : ''}`,
  town: (d, r) => html`${AI()}${[...r.what].length > 25 ? html`<p style="font-size:19px">${r.what}</p>` : ''}${d.place ? html`<p class="dim">${d.place}</p>` : ''}${r.items.map(x => html`<section class="q"><p class="qq txt h" lang="ja" style="padding:0;--fs:21px" >${raw(rb(x.ja, 0))}</p><p style="margin:4px 0"><b>${x.zh}</b></p>${x.note ? html`<p class="dim" style="margin:0">${x.note}</p>` : ''}</section>`)}${r.lost ? html`<p class="note">有 ${r.lost} 項和相片的文字對不上，已經略去。</p>` : ''}
    ${r.lines.length ? html`<h2 style="margin-top:28px">用得着的說法</h2>${r.lines.map(x => html`<div class="ans"><span class="note">${x.when}</span><br><button class="quiet vo" style="min-height:44px;padding:0 10px 0 0" data-act="say-x" data-arg="${x.ja}" aria-label="讀出這一句">♪</button><span lang="ja" style="font-size:19px">${x.ja}</span><br><span class="dim">${x.zh}</span></div>`)}` : ''}
    ${r.culture.length ? html`<h2 style="margin-top:28px">背景</h2><div class="cols">${r.culture.map(x => html`<section class="fact"><h3>${x.t}</h3><p>${x.b}</p></section>`)}</div>` : ''}${r.care ? html`<p class="ans"><b>留意</b>　${r.care}</p>` : ''}<details><summary>相片裏的全部文字</summary><p lang="ja" style="white-space:pre-wrap">${r.text}</p></details>${chatView(topic())}`,
};
const one = (d, x, size) => x.box && d.pages[x.page]?.m ? html`<figure>${cropOf({ ...d.pages[x.page], src: '', box: x.box, size, label: `你寫的 ${x.c}` })}<figcaption>你寫的</figcaption></figure>` : '';
/** 讀自己的書 */
function noteView() {
  const n = store.notes[at.id], S = n && sectionText(at.id); if (!S) return VIEW.none(); const prev = S.L[S.i - 1], next = S.L[S.i + 1];
  return wrap(html`<p style="margin-bottom:8px"><a href="#photo">← 影相</a></p><div class="row sp"><h1 lang="ja">${n.title}</h1></div><p class="note">你自己的書，只存在你的帳戶。${S.joined ? '開頭未完的一句，已由上一節接過來。' : ''}</p>
  ${at.pd ? html`${toolbar('')}${body(at.pd, { id: 'photo', title: n.book || n.title, g: 12, y: 'u3' })}<p class="note">注音：原書有的照原書；其餘由分詞程式標，名字和多音字會有錯。${isHist(bare(S.text)) ? '這一節用歷史假名遣，自動注音和分詞會錯得較多。' : ''}</p>${at.old?.length ? html`<p class="note">舊字體：<span lang="ja">${at.old.map(([a, b]) => `${a}＝${b}`).join('　')}</span></p>` : ''}` : html`<p class="think" id="ph-tok">${at.tok || '正在注音'}</p><p lang="ja" class="txt h" style="white-space:pre-wrap">${bare(S.text)}</p>`}
  <div class="row sp" style="margin:12px 0">${prev ? html`<a class="btn" href="#photo-n-${prev.id}">上一節</a>` : html`<span></span>`}${next ? html`<a class="btn pri" href="#photo-n-${next.id}">下一節</a>` : n.book ? html`<button class="pri" data-act="photo.more" data-arg="${n.book}">接着拍下一頁</button>` : ''}</div>
  ${S.L.length > 1 ? html`<label for="ph-toc">這本書的章節</label><select id="ph-toc" data-change="photo.sec">${S.L.map(x => html`<option value="${x.id}" ${raw(x.id === at.id ? 'selected' : '')}>${x.n.title}</option>`)}</select>` : ''}
  <div id="ph-aid">${aidView(at.id)}</div>${chatView(topic())}
  <section class="ph-page"><div class="row"><button data-act="photo.paste">用貼文讀解打開</button>${n.photo ? html`<a class="btn" href="#photo-w-${n.photo}">原本的相片</a>` : ''}${delBtn('photo.delnote', '', '刪除這一節')}</div></section>`, 1060);
}
function aidView(id) {
  const a = store.notes[id]?.aid, w = aids.get(id); if (w?.ac) return html`<h2 style="margin-top:28px">老師的導讀</h2>${waiting(w.step, 'photo.unaid')}`;
  if (!a) return html`<h2 style="margin-top:28px">老師的導讀</h2>${w?.err ? errBox(w.err) : html`<p>找出這一段的五個難處、文體，和三條可以問自己的問題。</p>`}<button data-act="photo.aid">請老師導讀</button>`;
  const mark = x => { const i = x.quote.indexOf(x.focus); return i < 0 ? x.quote : html`${x.quote.slice(0, i)}<mark>${x.focus}</mark>${x.quote.slice(i + x.focus.length)}`; };
  return html`<h2 style="margin-top:28px">老師的導讀</h2>${aiNote('引文已逐字核對，都在這一段裏。')}<p>${a.gist}</p>${errBox(w?.err)}
  <h3 style="margin-top:20px">文體：<span lang="ja">${a.style.name}</span></h3><p>${a.style.why}${a.style.quote ? html`<br><span lang="ja" class="dim">「${a.style.quote}」</span>` : ''}</p>
  <h3 style="margin-top:20px">${a.hard.length === 5 ? '五' : a.hard.length} 個難處</h3>${a.hard.map(x => html`<section class="q"><p lang="ja" style="font-size:19px;line-height:1.8;margin:0 0 6px">${mark(x)}</p><p style="margin:0 0 6px"><span class="tag">${x.kind}</span>　${x.reading ? html`<span lang="ja">${x.reading}</span>${x.by ? '' : html`<small class="dim">（讀音由 AI 寫）</small>`}　` : ''}<b>${x.mean}</b></p><p>${x.why}</p><p class="dim" style="margin:0">試試：${x.try}</p><button class="quiet" style="padding-inline:0" data-act="photo.word" data-arg="${x.focus}|${x.quote}">查字典</button></section>`)}${a.lost ? html`<p class="note">另有 ${a.lost} 處和原文對不上，已經略去。</p>` : ''}
  <h3 style="margin-top:20px">問自己三條問題</h3><ol class="ph-list">${a.qs.map(q => html`<li><span lang="ja" style="font-size:18px;font-weight:600">${q.q}</span><br><span class="dim">${q.zh}</span>${q.at ? html`<details><summary>重讀哪一句</summary><p lang="ja">「${q.at}」</p></details>` : ''}</li>`)}</ol><button class="quiet" data-act="photo.aid" style="padding-inline:0">再導讀一次</button>`;
}
/** 標準字形：用筆順資料畫，不靠字體，所以在香港的手機上也是日本的寫法 */
async function fillStd() { const K = await kanjiMap().catch(() => null); for (const e of $$('[data-st]')) { const k = K?.get(e.dataset.st); if (k?.st && !e.textContent) e.textContent = `　字典：${k.st} 畫，${k.rad}部`; } for (const e of $$('[data-std]')) if (!e.firstChild) { const st = await strokes(e.dataset.std).catch(() => null); put(e, st ? html`<svg viewBox="0 0 109 109" aria-hidden="true">${st.map(d => html`<path d="${d}"/>`)}</svg>` : html`<b lang="ja" class="kyo">${e.dataset.std}</b>`); } }

const P = k => at.J?.pages.find(p => p.k === k), two = a => { const i = a.lastIndexOf('|'); return [a.slice(0, i), +a.slice(i + 1)]; };
/** 不要了：連同已存的一份和相片 */
const discard = J => { J.gone = true; return Promise.resolve(J.saving).then(() => J.saved ? dropWork('ai/photo-' + J.id) : 0).then(() => dropLoose(J.pages.map(p => p.m).filter(Boolean))).catch(() => {}); };
const redoubt = p => put($('#ph-d-' + p.k), doubts(p));
const photo = {
  async enter(arg) {
    on = true; hideToast(); const [k, ...r] = arg.split('-'), id = r.join('-'); at = { k: 'home' };
    if (MODES[k]) { const J = jobs[k] ||= newJob(k); if (id && k === 'hand' && book.unit[id] && J.stage === 'pick') J.unit = id; at = { k: 'job', J }; return; }
    if (k === 'n') { at = store.notes[id] ? { k: 'note', id } : { k: 'none' }; const me = at, S = me.id && sectionText(id); if (S) oldForms(bare(S.text)).then(v => { me.old = v; }).catch(() => {}); if (S) annotate(S.text, t => { me.tok = t; const e = $('#ph-tok'); if (e && at === me) e.textContent = t; }).then(d => { me.pd = d; if (on && at === me) draw(); }, () => { me.tok = '分詞詞典載入不到，暫時沒有注音'; if (on && at === me) draw(); }); return; }
    if (k === 'w') { const d = await getWork('photo', id).catch(() => null); if (!d) { at = { k: 'none' }; return; } if (d.stage === 'read') { const J = jobs[d.mode]; at = { k: 'job', J: J?.id === id ? J : jobs[d.mode] = resume(id, d) }; return; } at = { k: 'work', w: { id, title: d.title || KIND(d.mode), at: d.at, data: d } }; return; }
    works = await listWork('photo').catch(() => []);
  },
  render: () => (VIEW[at.k] || VIEW.none)(),
  mount() { const c = $('.ph-cut'); if (c && P(c.dataset.k)) cutter(c, P(c.dataset.k)); fillPics(); fillStd().catch(() => {}); for (const t of $$('.ph-text')) grow(t); },
  leave() { on = false; },
  acts: {
    shoot: () => { const J = at.J; pickPhoto({ camera: true, side: 3072 }).then(v => v && add(J, [v]), e => toast(aiMessage(e))); }, album: () => album(at.J),
    turn: async (k, b) => { b.disabled = true; try { await rotate(P(k)); } catch (e) { toast(aiMessage(e)); } draw(); }, cut: k => { at.J.cut = k; delete P(k).draft; draw(); scrollTo(0, 0); },
    cutok: async (_, b) => { const J = at.J, p = P(J.cut), c = p.draft; b.disabled = true; try { await crop(p, c.w > 0.995 && c.h > 0.995 ? null : { ...c }); } catch (e) { toast(aiMessage(e)); } J.cut = ''; draw(); }, cutall: async () => { const J = at.J; await crop(P(J.cut), null); J.cut = ''; draw(); }, cutno: () => { at.J.cut = ''; draw(); },
    up: k => shift(k, -1), down: k => shift(k, 1), remove: k => { const p = P(k); free(p.url); stale(p); at.J.pages = at.J.pages.filter(x => x !== p); draw(); },
    start: () => start(at.J), judge: () => judge(at.J), stop: () => { const J = at.J; J.ac?.abort(); }, zoom: (_, b) => { const big = b.previousElementSibling.classList.toggle('big'); b.textContent = big ? '縮小相片' : '放大相片'; b.setAttribute('aria-pressed', big); },
    clear: () => { const J = at.J, m = J.mode; discard(J); drop(J); at.J = jobs[m] = newJob(m); draw(); scrollTo(0, 0); },
    back: () => { const J = at.J; if (J.pages.some(p => !p.base)) { discard(J); at.J = jobs[J.mode] = newJob(J.mode, { unit: J.unit, y: J.y, task: J.task, want: J.want, title: J.title, sec: J.sec, place: J.place }); } else { J.stage = 'pick'; for (const p of J.pages) p.read = false; } J.err = ''; draw(); scrollTo(0, 0); },
    fine: a => { const [k, i] = two(a), p = P(k); p.doubts[i].ok = 1; redoubt(p); },
    pick: a => { const [k, i] = two(a), p = P(k), d = p.doubts[i], t = swap(p.text, d, d.b); if (t === null) { toast('這裏已經改過，請直接在文字上改'); return; } p.text = t; d.ok = 1; const e = $('#ph-t-' + k); if (e) e.value = t; redoubt(p); keep(); },
    next: k => { const e = $('#ph-t-' + k), a = e.value.indexOf('□', e.selectionEnd || 0), i = a < 0 ? e.value.indexOf('□') : a; if (i < 0) { toast('這一頁沒有看不清的字'); return; } e.focus(); e.setSelectionRange(i, i + 1); },
    more: name => { jobs.book = jobs.book?.pages.length ? jobs.book : newJob('book'); jobs.book.title = name; go('photo-book'); },
    aid: () => aid(at.id), unaid: () => aids.get(at.id)?.ac?.abort(),
    word: a => { const i = a.indexOf('|'), f = a.slice(0, i), q = a.slice(i + 1), n = store.notes[at.id]; openWord({ w: '', r: '', tail: q.slice(q.indexOf(f), q.indexOf(f) + 14) || f, ctx: q, title: n?.book || n?.title || '', y: store.prefs.year }); },
    paste: () => { toolActs['paste-open'](at.id); go('paste'); },
    delnote: (_, b) => { if (!twice(b, '這一節的文字、導讀和相片都會刪除，不能還原。')) return; const n = store.notes[at.id], S = sectionText(at.id), to = S.L[S.i + 1] || S.L[S.i - 1]; aids.get(at.id)?.ac?.abort(); dropItem('notes', at.id); if (n.photo) dropWork('ai/photo-' + n.photo).catch(() => {}); toast('已刪除'); go(to ? 'photo-n-' + to.id : 'photo'); },
    del: async (_, b) => { if (!twice(b, '批改和相片都會刪除，不能還原。')) return; await dropWork('ai/photo-' + at.w.id); toast('已刪除'); go('photo'); },
    nopic: async (_, b) => { if (!twice(b, '只刪除相片，講解留着。相片不能還原。')) return; const w = at.w; w.data = await dropPics('ai/photo-' + w.id, w.data, noPics); toast('相片已刪除'); draw(); },
    again: () => { const w = at.w, d = w.data; if (jobs[d.mode]) drop(jobs[d.mode]); jobs[d.mode] = { ...resume(uid(), d), saved: false }; go('photo-' + d.mode); }, // 另存一份，原來的批改留着
    toessay: () => { const d = at.w.data, r = d.result; saveText('w-' + d.unit, r.text, { title: book.unit[d.unit].title, y: book.unit[d.unit].y, fb: r.pen }); toast('已放進原稿用紙，原來寫過的留在「較早的版本」', { act: 'go', arg: `u-${d.unit}--text`, label: '去看' }); },
  },
  input: {
    set: (v, k) => { at.J[k] = v; }, text: (v, k, el) => { P(k).text = v; grow(el); keep(); },
    char: (v, a) => { const [p, i] = two(a), c = [...v.trim()]; at.J.pages[+p].chars[i].next = c[c.length - 1] || ''; },
  },
  change: {
    unit: v => { at.J.unit = v; draw(); }, set: (v, k) => { at.J[k] = v; }, keep: (_, a, el) => setPrefs({ photoKeep: el.checked }), join: (_, i, el) => { (at.J.joins ||= [])[+i] = el.checked; keep(); }, sec: v => go('photo-n-' + v),
  },
};
/** 登出：相片和文字都不留在記憶體 */
function wipe() { for (const J of Object.values(jobs)) drop(J); for (const a of aids.values()) a.ac?.abort(); aids.clear(); works = []; at = { k: 'home' }; }
onCloud(() => { if (!cloud.in) wipe(); });
const shift = (k, d) => { const L = at.J.pages, i = L.findIndex(p => p.k === k), j = i + d; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; draw(); };
const grow = e => { e.style.height = 'auto'; e.style.height = Math.min(620, Math.max(150, e.scrollHeight + 4)) + 'px'; };
let nap; /** 改過的轉寫停手兩秒就存 */ function keep() { const J = at.J; clearTimeout(nap); nap = setTimeout(() => { if (J.stage === 'check' && jobs[J.mode] === J) store1(J, 'read'); }, 2000); }
export default photo;
