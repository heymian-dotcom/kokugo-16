import { $, $$, html, raw, put, toast, ago, uid, announce, day, mmss } from './dom.js';
import { store, saveItem, tally, textNow } from './store.js';
import { book, load, unitFull, unitsOf, textsOf, live, go } from './live.js';
import { cloud, getDoc, setDoc, onCloud } from './cloud.js';
import { respond, aiMessage, models, pickPhoto, putMedia, dataURL } from './oai.js';
import { body, rb, furiClass, fs, kyo } from './reader.js';
import { jaDate } from './board.js';
import { ruby, pitch, toHira } from './jp.js';
import { look } from './dict.js';
import { hush } from './voice.js';
import { stop as stopSound } from './player.js';
import { ownId } from './sheet.js';
import { recentUnits } from './unit.js';
import { AWAY, aiNote, armed, delBtn, errBox, twice, waiting } from './ai-kit.js';
import { fillPics } from './pic-kit.js';
import { flat, runTool, examples } from './works.js';
import { KINDS, noteKarte, karteSummary, readUpto, saveWork, getWork, listWork, dropWork } from './karte-core.js';
import { checked } from './checked.js';
import { LiveLink, canLive, sweepOld } from './live-link.js';
import { formOf } from './forms.js';
import { textDocs } from './narrate.js';
import { kotenSay, linesOf as sayLines, yomiReady } from './yomi.js';
import { TYPES, WAIT, SPEED, VOICES, HELP, CUE, PHOTO, REPORT, RESULTS, typeName, cannot, linesOf, readBy, cutRanges, roomFor, spot, pieces, sessionOf, reportSystem, reportInput, checkReport } from './live-script.js';
// 即時語音課：選課 → 上課 → 課堂記錄。連線在 live-link.js，教案在 live-script.js，這裏只管課室。
// #live 選課；#live-<課 id> 已選好課；#live-<課 id>--<課型> 連課型；#live-log-<編號> 看記錄。
// 上課期間只改有變的一小塊，不整頁重畫；但 app.js 隨時會重畫（設定同步過來），所以全部內容都由 C 畫得出來。

const SAVE = 'kokugo16.livelog', DEF = { type: 'jugyo', speed: 'mid', wait: 'mid', voice: 'harema', help: 'yue', call: '', sub: true, mins: {} };
let view = 'pick', set = { ...DEF }, meta = null, u = null, data = null, lines = [], part = 0, step = 0, rng = 0, topic = '', past = [], karte = '', msg = '', stuck = false, lost = null;
let C = null; // 進行中的一堂
let R = null; // 正在看的記錄 {id, rec, busy, err}
let page = null;
const draw = () => page.draw?.(), g = () => book.year[meta?.y]?.g || 13, y = () => meta?.y || '';
const cut = (s, n) => [...String(s ?? '').replace(/\s+/g, ' ').trim()].slice(0, n).join('');

const DIRECT = '語音課的聲音由你這部裝置直接連到 OpenAI，其他功能則經後端；如果只有語音課接不通，也可能是你所在的地區不受支援。';
const ERR = { cam_denied: '沒有使用鏡頭的權限，請在瀏覽器設定允許這個網站使用鏡頭。', cam_missing: '這部裝置找不到鏡頭。', cam_failed: '鏡頭開不到，可能有其他程式正在使用。', live_lost: '接通之後馬上斷了線，檢查網絡後再試。有些公司或學校的網絡會擋住語音連線，可以改用手機網絡。' + DIRECT, live_failed: '語音連線開不到，再試一次。', timeout: '等了二十秒仍未接通，檢查網絡後再試。有些公司或學校的網絡會擋住語音連線，可以改用手機網絡。' + DIRECT, conflict: '另一個分頁或裝置正在上語音課，同一時間只可以上一堂。' };
const say = e => ERR[e?.code] || aiMessage(e);
const WHY = { done: '', user: '', time: '到了時間，自動下課。', budget: '本月用量到了你設定的上限，課堂提早結束。', away: '離開畫面超過兩分鐘，已自動下課。', idle: '太久沒有人說話，已自動下課。', leave: '你離開了課室，課堂提早結束。', lost: '斷線後接不回，課堂提早結束。', content: 'OpenAI 中止了這段對話，課堂提早結束。', server: '後端結束了這一堂。', unwatched: '連不到後端計時，為免漏計費用，已結束這一堂。', logout: '登入已過期，課堂提早結束。', crash: '上課途中頁面關掉了，下面是當時留下的記錄。' };

// —— 選課 ——
const last = type => past.find(x => x.unit === meta?.id && (!type || x.data.type === type));

async function useUnit(id, tid = '') {
  meta = book.unit[id] || null; u = meta ? await unitFull(id) : null; data = null; part = 0; if (meta?.mode === 'full') { const id = tid || textNow(meta), x = last()?.data; meta = { ...meta, text: id }; part = Math.min(book.text[id].parts.length - 1, (x && (x.text || book.unit[meta.id].text) === id ? x.part : null) ?? store.prog['t-' + id]?.part ?? 0); data = await load(`texts/${id}-${part}.json`); } // 兩篇對讀的課：meta.text 是今日上的一篇
  readUp(); where();
}
/** 本文逐句，並在背景換上朗讀用的讀法。整篇的注音要一起看，長篇要多取幾個檔，所以不等它；接通老師之前才等（見 begin） */
let reading = Promise.resolve();
function readUp() {
  const L = lines = u ? linesOf(u, data) : [], m = meta, n = part; reading = (async () => {
    if (!L.length) return; if (m.mode === 'koten') { await yomiReady(); const Y = u.text.flatMap(s => s.ja.map((l, i) => [l, s.yomi?.[i]])); readBy(L, new Map(L.map(l => { const [ja, y] = Y[l.n] || []; return [l.n, y ? kotenSay(ja, y) : '']; }))); }
    else if (m.mode === 'full') { const { D, hint } = await textDocs(m.text); readBy(L, new Map(sayLines(D[n], { hint }).map(l => [l.n, l.say]))); }
  })().catch(() => {});
}
/** 由上次的記錄推算今日由哪裏開始 */
function where() {
  const x = last(set.type)?.data, n = u?.flow?.length || 0, R = ranges(); step = !n ? -1 : x?.step >= 0 ? Math.min(n - 1, x.step + 1) : 0;
  rng = x && x.part === part && x.rng >= 0 ? Math.min(R.length - 1, x.rng + (set.type === 'ondoku' ? 1 : 0)) : 0; if (rng < 0) rng = 0;
}
const stepped = () => ['jugyo', 'hanashiai'].includes(set.type) && u?.flow?.length > 1;
const plan = () => {
  const unit = meta ? { ...meta, ...u, meate: u.meate } : null, x = last(set.type)?.data || last()?.data, T = meta?.mode === 'full' ? book.text[meta.text] : null;
  return { upto: meta && readUpto(book.unit[meta.id].also ? meta.text : meta.id, meta.mode === 'full' ? part : -1), type: set.type, y: y(), g: g(), yearName: book.year[y()]?.name || '', unit, lines, range: null, part: [book.unit[meta?.id]?.also && `「${T.title}」`, T?.parts.length > 1 && (T.parts[part][0] || `${part + 1}／${T.parts.length}`)].filter(Boolean).join('　'), step: stepped() && step >= 0 ? u.flow[step] : null, mins: mins(), speed: set.speed, wait: set.wait, voice: set.voice, help: set.help, call: cut(set.call, 12), topic: ['shimon', 'free'].includes(set.type) ? topic.trim() : '', recent: set.type === 'free' && !meta ? recent() : '', karte, last: meta && x?.rep?.next?.ja ? { next: x.rep.next.ja, redo: x.rep.next.redo } : null, today: jaDate(), kinds: KINDS };
};
const recent = () => Object.entries(store.prog).filter(([k]) => k.startsWith('t-') && book.text[k.slice(2)]).sort((a, b) => (b[1].u || 0) - (a[1].u || 0)).slice(0, 3).map(([k]) => `「${book.text[k.slice(2)].title}」`).join('、');
/** 太長的課文分開幾次上；音読每次十來句 */
let memo = {}; const ranges = () => { const k = `${meta?.id}/${part}/${set.type}/${step}`; if (memo.k !== k) memo = { k, v: !lines.length ? [] : set.type === 'ondoku' ? cutRanges(lines, 4500, 14) : cutRanges(lines, roomFor(plan())) }; return memo.v; };
const mins = () => set.mins[set.type] || TYPES[set.type].min;
const keepSet = () => setDoc('ai/liveset', { ...set, at: Date.now() }).catch(() => {});
const opts = (L, v) => L.map(([k, n]) => html`<option value="${k}" ${raw(String(k) === String(v) ? 'selected' : '')}>${n}</option>`);
const field = (id, label, inner) => html`<div><label for="${id}">${label}</label>${inner}</div>`, pick = (id, label, L, v, arg = '') => field(id, label, html`<select id="${id}" data-change="live.set" data-arg="${arg || id.slice(3)}">${opts(L, v)}</select>`);
const TOPIC = { e: '想介紹的書、想報告的事', j: '志望學校、想做的事、讀過的書', h: '志望理由、想研究的題目', u: '論文或發表的題目和要旨。可以貼上レジュメ' };

function pickView() {
  const R = ranges(), no = cannot(set.type, lines), long = R.length > 1, T = meta?.mode === 'full' ? book.text[meta.text].parts : [], S = y()[0], x = last(set.type)?.data, free = set.type === 'free';
  return html`<div class="band"><div class="in lv-pick"><h1>即時語音課</h1><p class="dim" style="margin-top:8px">和 AI 老師用日文即時對話。老師手上有這一課的本文、板書和発問，會問你、等你想、請你引用本文。</p>
  ${lost ? html`<div class="ans"><p>上一堂課（<span lang="ja">${lost.title}</span>，${ago(lost.at)}）未下課就關掉了，逐字稿仍在這部裝置。</p><div class="row"><button class="pri" data-act="live.rescue">整理成課堂記錄</button><button data-act="live.forget">不要了</button></div></div>` : ''}
  <h2>上哪一課</h2><div class="lv-f">${field('lv-year', '學年', html`<select id="lv-year" data-change="live.year">${free ? opts([['', '不指定課文']], y()) : ''}${opts(book.years.map(v => [v.id, v.name]), y())}</select>`)}
  ${meta ? field('lv-unit', '課', html`<select id="lv-unit" lang="ja" data-change="live.unit">${opts(unitsOf(y()).map(v => [v.id, v.title]), meta.id)}</select>`) : ''}</div>
  <h2>怎樣上</h2><div role="radiogroup" aria-label="課型">${Object.entries(TYPES).map(([k, t]) => html`<button class="op" role="radio" aria-checked="${set.type === k}" data-act="live.kind" data-arg="${k}"><span><b lang="ja">${typeName(k, y())}</b><br><span class="note">${t.zh}</span></span></button>`)}</div>
  ${meta || free ? html`<h2>今日的範圍</h2>` : ''}<div class="lv-f">
  ${stepped() ? field('lv-step', '第幾時', html`<select id="lv-step" data-change="live.step">${opts([...u.flow.map((f, i) => [i, `${f.t}　${f.zh}`]), [-1, '全課重點（一次上完）']], step)}</select>`) : ''}
  ${textsOf(book.unit[meta?.id]).length > 1 ? field('lv-work', '本文', html`<select id="lv-work" lang="ja" data-change="live.work">${opts(textsOf(book.unit[meta.id]).map(t => [t, book.text[t].title]), meta.text)}</select>`) : ''}
  ${T.length > 1 ? field('lv-part', '章節', html`<select id="lv-part" lang="ja" data-change="live.part">${opts(T.map((p, i) => [i, `${i + 1}／${T.length}　${p[0]}`]), part)}</select>`) : ''}
  ${long ? field('lv-rng', set.type === 'ondoku' ? '由哪一句讀起' : '這一節較長，分開上', html`<select id="lv-rng" lang="ja" data-change="live.rng">${opts(R.map((r, i) => [i, `${i + 1}／${R.length}　${r.t}…`]), rng)}</select>`) : ''}
  ${pick('lv-mins', '時間', [10, 15, 20, 30, 45].map(n => [n, n + ' 分鐘']), mins())}</div>
  ${['shimon', 'free'].includes(set.type) ? html`<label for="lv-topic" class="lv-l">${free ? '想談甚麼（可以不填）' : '預先交給考官的內容（可以不填）'}</label><textarea id="lv-topic" rows="3" data-input="live.topic" placeholder="${free ? '例如：明日要用日文做五分鐘報告，想練開場' : TOPIC[S] || TOPIC.u}">${topic}</textarea>` : ''}
  ${x?.rep?.next?.from ? html`<p class="note" style="margin-top:12px">上次完結時老師說：${x.rep.next.from}</p>` : ''}
  <details><summary>老師和速度</summary><div class="lv-f">${pick('lv-voice', '聲音', Object.entries(VOICES), set.voice)}${pick('lv-speed', '說話速度', Object.entries(SPEED).map(([k, v]) => [k, v[0]]), set.speed)}${pick('lv-wait', '等你想多久', Object.entries(WAIT).map(([k, v]) => [k, v.zh]), set.wait)}${pick('lv-help', '聽不明時，老師用', Object.entries(HELP).map(([k, v]) => [k, v[0]]), set.help)}${pick('lv-sub', '老師的字幕', [['1', '邊聽邊看'], ['0', '先聽，按一下才看']], set.sub ? '1' : '0')}${field('lv-call', '老師怎樣叫你（假名）', html`<input id="lv-call" type="text" lang="ja" maxlength="12" data-input="live.call" value="${set.call}" placeholder="可以不填">`)}</div></details>
  ${errBox(msg, stuck ? html`<button data-act="live.force">結束那一堂，在這裏上課</button>` : '')}${no ? html`<p class="note" role="status">${no}</p>` : ''}
  <button class="pri wide" id="lv-go" data-act="live.start" ${raw(no || !canLive() ? 'disabled' : '')}>開始上課</button>
  ${canLive() ? html`<p class="note" style="margin-top:10px">按下之後會開咪高峰，聲音直接送到 OpenAI；老師的聲音是 AI 語音。用耳機最清楚。離開這一頁、切到其他 app 就會關咪。</p>` : html`<p class="note">這個瀏覽器不支援即時語音，請用較新的 Safari 或 Chrome。</p>`}
  ${past.length ? html`<h2 style="margin-top:34px">上過的課</h2><ul class="rows lk">${past.slice(0, 20).map(x => html`<li><a class="grow" href="#live-log-${x.id}"><b lang="ja">${x.title}</b><span class="note">${ago(x.at)}　<span lang="ja">${typeName(x.data.type, x.data.y)}</span>　${Math.max(1, Math.round((x.data.secs || 0) / 60))} 分鐘${x.data.rep ? '' : '　未有報告'}</span></a></li>`)}</ul>` : ''}</div></div>`;
}

// —— 課室 ——
const STATE = { mic: '等你允許使用咪高峰', calling: '正在接通老師', waiting: '老師正在走進課室', on: '上課中', lost: '斷了線，正在重新接通', closing: '正在下課' };
const MICS = { busy: '咪高峰被電話或其他程式佔用，完了會自動接回。', gone: '咪高峰斷了。', blocked: '瀏覽器擋住了老師的聲音。' };
const boardHtml = () => { const b = C.board; return html`<div lang="ja"><h4>${b.title}</h4>${b.meate ? html`<section class="lv-mt"><b>めあて</b>　${b.meate}</section>` : ''}${b.cols.map(c => html`<section>${c.h ? html`<h5>${c.h}</h5>` : ''}<ul>${c.items.map(i => html`<li>${i}</li>`)}</ul></section>`)}${b.sum ? html`<div class="sum"><b>まとめ</b>　${b.sum}</div>` : ''}</div>`; };
const boardText = b => [b.title, ...b.cols.map(c => `【${c.h}】${c.items.join('／')}`), b.sum && `【まとめ】${b.sum}`].filter(Boolean).join('\n');
const qHtml = () => { const q = C.plan.unit?.qs?.[C.qi]; return !q || C.plan.type === 'shimon' ? '' : html`<b class="red">発問</b>　<span lang="ja" class="${kyo(C.plan.g)}">${q.q}</span>${C.zh ? html`<span class="note" style="display:block">${q.z}</span>` : ''}`; };
const bub = (x, i) => x.photo ? html`<div class="me" id="lv-s${i}">${photoHtml(x.photo)}</div>` : html`<div class="${x.me ? 'me' : 'cl'}" id="lv-s${i}" lang="ja" ${x.me ? '' : raw('data-act="live.peek"')}>${x.t}</div>`;
const photoHtml = p => p.busy ? html`<span class="think">老師在看你影低的筆記</span>` : p.err ? html`${p.err}` : html`<span class="note">影低的筆記，AI 讀到：</span><br><span lang="ja">${p.text}</span>${p.points.map(v => html`<br><s lang="ja">${v.quote}</s> → <b class="red" lang="ja">${v.fix}</b>　${v.why}`)}`;
const feedHtml = () => html`${C.link.log.map(bub)}`;
function statusHtml() {
  const s = C.link.state, on = s === 'on', left = rest(C), open = on && !C.link.muted && !C.away && C.mic === 'ok';
  return html`<span class="rec">${open ? html`<i></i>` : ''}<span id="lv-now" role="status">${on ? (C.away ? '你離開了畫面' : C.link.muted ? '已靜音' : C.think ? thinking(C) : open ? '收音中' : '沒有收音') : STATE[s] || ''}</span></span><meter id="lv-v" min="0" max="1" aria-label="你的音量" ${open ? '' : raw('hidden')}></meter><span class="grow"></span><span class="num" id="lv-t">${C.link.ms ? clock(left) : ''}</span>`;
}
const clock = left => `${left >= 0 ? '還有' : '超時'} ${mmss(left * 1000)}`;
function barHtml() {
  const on = C.link.state === 'on', ex = C.plan.type === 'shimon', b = (act, t, more = '') => html`<button data-act="live.${act}" class="${['mute', 'typing'].includes(act) || /again/.test(more) ? 'kt' : ''}" ${raw(on ? '' : 'disabled')} ${raw(more)}>${t}</button>`;
  return html`${C.mic !== 'ok' && MICS[C.mic] ? html`<p class="lv-warn" role="alert">${MICS[C.mic]}${C.mic === 'gone' ? html`<button data-act="live.remic">重新接通</button>` : C.mic === 'blocked' ? html`<button data-act="live.play">播放老師的聲音</button>` : ''}</p>` : C.warn ? html`<p class="lv-warn" role="alert">${C.warn}</p>` : ''}
  <div class="lv-k">${b('cue', '再說一次', 'data-arg="again"')}${ex ? '' : b('cue', '提示', 'data-arg="hint"')}${ex ? '' : b('cue', '中文解釋', 'data-arg="zh"')}${b('cue', '等一等', 'data-arg="hold"')}
  ${b('mute', C.link.muted ? '開咪' : '靜音', `aria-pressed="${C.link.muted}"`)}${b('cam', C.cam ? '關鏡頭' : '鏡頭', `aria-pressed="${!!C.cam}"`)}${b('typing', '打字', `aria-pressed="${C.typing}"`)}<button class="pri kt" data-act="live.end" ${raw(armed('live.end') ? 'data-was="下課"' : '')}>${C.link.state === 'on' || C.link.state === 'lost' ? armed('live.end') ? '確定下課' : '下課' : C.link.state === 'closing' ? '等一等' : '取消'}</button></div>`;
}
/** 寫作單元的口試：考的是學生自己的稿，不顯示範文 */
const thinking = c => { const s = c.since ? Math.floor((Date.now() - c.since) / 5000) * 5 : 0; return s ? `老師在想（${s} 秒）` : '老師在想'; };
const bare = p => p.type === 'shimon' && p.unit?.mode === 'write';
function textHtml() {
  const p = C.plan, m = p.unit; if (!m) return ''; if (bare(p)) return html`<div class="ans"><p class="note">${p.topic ? '你交給考官的內容' : '考官會先請你說出題目和要旨。可以把自己的稿放在手邊，但不要照讀。'}</p>${p.topic ? html`<p lang="ja" style="white-space:pre-wrap">${p.topic}</p>` : ''}</div>`; if (m.mode === 'full') return body(C.data, { id: m.text, part: C.part, title: m.title, g: p.g, y: p.y, words: m.words });
  if (!lines.length) return html`<div class="ans"><p><b>這一課沒有原文。</b>作品仍受著作權保護，老師只談大意和讀法。手上有書就打開它，老師會請你讀出相關的一段。</p>${m.works?.length ? html`<p lang="ja">${m.works.map(w => `『${w.t}』`).join('　')}</p>` : ''}</div>`;
  const V = store.prefs.vert, one = m.mode !== 'write', P = []; for (const l of p.lines) { if (one || l.p || !P.length) P.push([]); P[P.length - 1].push(l); }
  return html`<div id="txt" class="txt ${V ? 'v' : 'h'} ${kyo(p.g)} ${furiClass(m.mode === 'koten' && store.prefs.furi === 'grade' ? 'all' : store.prefs.furi)}" style="${fs()}" lang="ja" tabindex="0" aria-label="課文">${P.map(L => html`<p>${L.map(l => html`<span data-l="${l.n}">${raw(rb(l.m, 0))}</span>`)}</p>`)}</div>`;
}
const classView = () => html`<div class="lv${C.plan.type === 'shimon' ? ' ex' : ''}${set.sub ? '' : ' nosub'}${C.cam ? ' cam' : ''}${C.plan.unit ? '' : ' free'}${C.typing ? ' typing' : ''}" data-tab="${C.tab}" id="lv"><div class="lv-st" id="lv-st">${statusHtml()}</div>
  <div class="lv-tabs" role="tablist">${[...(C.plan.unit ? [['text', '本文']] : []), ['log', '對話'], ...(C.cam ? [['cam', '鏡頭']] : []), ['board', '黑板']].map(([k, n]) => html`<button role="tab" class="${k === 'board' ? `lv-tb${C.fresh ? ' new' : ''}` : ''}" aria-selected="${C.tab === k}" data-act="live.tab" data-arg="${k}">${n}</button>`)}<span class="grow"></span>${C.plan.unit ? html`<button class="quiet lv-dir" data-act="vert">${store.prefs.vert ? '橫排' : '直排'}</button>` : ''}<button class="quiet" data-act="live.sub" aria-pressed="${set.sub}">字幕${set.sub ? '開' : '關'}</button></div>
  <div class="ban lv-ban" role="figure" aria-label="黑板" id="lv-board">${boardHtml()}</div>
  <button class="lv-q" data-act="live.qzh" id="lv-q" title="按一下看中文">${qHtml()}</button>
  <div class="lv-text" id="lv-text">${textHtml()}</div>
  <div class="lv-cam" id="lv-cam">${C.cam ? html`<div id="lv-video"></div><p class="note">${C.link.canShare ? '老師現在看得到鏡頭。小字容易看錯，要改字就按「影低給老師改」。' : '鏡頭只有你看到，按「影低給老師改」才會送出一張相。'}</p><div class="row"><button class="pri" data-act="live.snap">影低給老師改</button><button data-act="live.photo">選相片</button></div>` : ''}</div>
  <div class="lv-log" id="lv-log" tabindex="0"><div class="chat" id="lv-feed">${feedHtml()}</div>${C.link.log.length ? '' : html`<p class="note" id="lv-none">老師開口之後，雙方說的話會在這裏出現。</p>`}</div>
  <div class="lv-cap" lang="ja" id="lv-cap" data-act="live.peek" aria-hidden="true"><span>${lastSaid()}</span></div>
  ${C.typing ? html`<form class="lv-type" data-submit="live.typed"><label class="sr" for="lv-in">打字回答</label><input id="lv-in" type="text" lang="ja" autocomplete="off" maxlength="300" data-input="live.typing" value="${C.typed}" placeholder="打字回答老師"><button>送出</button></form>` : ''}
  <div class="lv-bar" id="lv-bar">${barHtml()}</div></div>`;
const lastSaid = () => { const L = C.link.log; for (let i = L.length - 1; i >= 0; i--) if (!L[i].me) return L[i].t; return ''; };
const eye = document.createElement('video'); eye.muted = true; eye.autoplay = true; eye.setAttribute('playsinline', ''); eye.setAttribute('aria-label', '鏡頭預覽');
/** 只改有變的一塊 */
const part$ = (id, f) => { if (C && view === 'class') put($('#lv-' + id), f()); }, bar = () => { part$('bar', barHtml); part$('st', statusHtml); };
const atEnd = e => !e || e.scrollHeight - e.scrollTop - e.clientHeight < 80, down = () => { const e = $('#lv-log'); if (e) e.scrollTop = e.scrollHeight; };
function mountClass() {
  if (C.cam) { $('#lv-video')?.replaceWith(eye); if (eye.srcObject !== C.cam) eye.srcObject = C.cam; eye.play()?.catch(() => {}); }
  mark(false); down(); const t = $('#txt'); if (t && C.seen !== t) { C.seen = t; if (C.pos) { t.scrollLeft = C.pos[0]; $('#lv-text').scrollTop = C.pos[1]; } else if (C.plan.range) $(`#txt [data-l="${C.plan.lines[C.plan.range.a].n}"]`)?.scrollIntoView({ block: 'start', inline: 'start' }); const box = $('#lv-text'), save = () => { if (C) C.pos = [t.scrollLeft, box.scrollTop]; }; t.addEventListener('scroll', save, { passive: true }); box.addEventListener('scroll', save, { passive: true }); }
}
function mark(move = true) { $$('#txt .on').forEach(e => e.classList.remove('on')); let first = null; for (const n of C.marks) $$(`#txt [data-l="${n}"]`).forEach(e => { e.classList.add('on'); first ||= e; }); if (first && move) first.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); }
function tab(k) { C.tab = k; if (k === 'board') { C.fresh = false; $('.lv-tb')?.classList.remove('new'); } const e = $('#lv'); if (!e) return; e.dataset.tab = k; $$('.lv-tabs [role=tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.arg === k)); if (k === 'log') down(); }

// —— 老師用的工具 ——
const heard = s => { const q = flat(s); return q.length > 1 && flat(C.link.log.filter(x => x.me).map(x => x.t).join('')).includes(q); };
const TOOL = {
  show_board({ heading, items, matome }) {
    const b = C.board, h = cut(heading, 20), L = (Array.isArray(items) ? items : []).map(s => cut(s, 40)).filter(Boolean).slice(0, 4), had = new Set(b.cols.flatMap(c => c.items.map(flat))), fresh = L.filter(s => !had.has(flat(s))); let n = b.cols.findIndex(c => c.h === h);
    if (fresh.length) { if (n < 0) { b.cols.push({ h, items: [] }); n = b.cols.length - 1; } b.cols[n].items.push(...fresh); } if (matome) b.sum = cut(matome, 160);
    part$('board', boardHtml); if (C.tab !== 'board' && (fresh.length || matome)) { C.fresh = true; $('.lv-tb')?.classList.add('new'); } const box = $('#lv-board'), el = matome ? $('.sum', box) : $$('section:not(.lv-mt)', box)[n]; if (box && el) { const r = el.getBoundingClientRect(), k = box.getBoundingClientRect(); if (r.left < k.left || r.right > k.right) box.scrollLeft += r.left - k.left - 12; el.classList.add('lv-new'); } // 黑板由右至左寫，捲到新寫的一行
    return { ok: true, 今の黒板: boardText(b).slice(0, 700) };
  },
  highlight({ quote }) {
    if (!C.plan.lines.length) return { ok: false, error: 'この授業には本文がない。印はつけられない' }; const h = spot(C.plan.lines, quote); if (!h) return { ok: false, error: '本文に、その字句のとおりの文はない。引用として言わないこと' };
    C.marks = h.ns; if (C.plan.unit && C.tab !== 'cam' && !C.typing) tab('text'); mark(); return { ok: true, 印をつけた文: h.t.slice(0, 200) };
  },
  async lookup({ word, reading }) {
    const r = await runTool('lookup', { word, reading: reading || null }), w = r.entries?.[0]?.word?.[0] || word, here = C.plan.lines.filter(l => l.t.includes(word)).slice(0, 2).map(l => l.t), ex = here.length ? [] : await Promise.race([examples(w, { n: 2 }).catch(() => []), new Promise(f => setTimeout(f, 3000, []))]); // 用例檔較大，未下載好就先答字典
    return { ...r, 本文の用例: here, 作品の用例: ex.map(e => `${e.ja}（${e.author}「${e.title}」）`) };
  },
  note_mistake({ k, said, fix, what, ok }) {
    const x = { k: KINDS.includes(k) ? k : '', said: cut(said, 80), fix: cut(fix, 120), what: cut(what, 120), ok: ok === true, at: C.link.ms }; if (!x.k || !x.what) return { ok: false, error: 'k と what が必要' };
    if (C.notes.some(n => n.k === x.k && flat(n.said) === flat(x.said))) return { ok: true, note: 'もう記録してある' }; x.heard = heard(x.said); C.notes.push(x); return { ok: true };
  },
  next_question({ n, q, result, comment }) {
    const Q = C.plan.unit?.qs || [], i = n >= 1 && n <= Q.length ? n - 1 : -1, x = { n: i + 1, q: i >= 0 ? Q[i].q : cut(q, 120), result: RESULTS[result] ? result : 'もう一度必要', comment: cut(comment, 160) }; if (x.q) { const k = C.asked.findIndex(a => flat(a.q) === flat(x.q)); k >= 0 ? C.asked[k] = x : C.asked.push(x); }
    const done = new Set(C.asked.map(a => a.n)); let j = Q.findIndex((_, m) => m > i && !done.has(m + 1)); if (j < 0) j = Q.findIndex((_, m) => !done.has(m + 1)); if (j < 0) return { 次の発問: null, note: '発問は全部終わった。まとめに入る' };
    if (C.plan.type !== 'shimon') ask(j); return { 次の発問: { n: j + 1, q: Q[j].q, 答えの例: Q[j].a, 聞きたいこと: Q[j].e } };
  },
  end_class() { if (C.link.ms < 60000 && C.asked.length + C.board.cols.length < 1) return { ok: false, error: 'まだ始まったばかり。授業を続ける' }; finishSoon(C); return { ok: true, note: 'あいさつの後、画面が終わる' }; },
};
function ask(i) { if (C.qi === i) return; C.qi = i; C.zh = false; part$('q', qHtml); }
/** 老師開口問了哪一條：不用等後端，看字面相似就跟上 */
function follow(t) { const Q = C.plan.unit?.qs; if (!Q || !['jugyo', 'hanashiai'].includes(C.plan.type)) return; const s = flat(t).slice(-160), two = x => Array.from({ length: Math.max(0, x.length - 1) }, (_, i) => x.slice(i, i + 2)); let best = 0.62, k = -1; Q.forEach((q, i) => { const B = two(flat(q.q)), v = B.filter(b => s.includes(b)).length / (B.length || 1); if (v > best) { best = v; k = i; } }); if (k >= 0) ask(k); }
/** 等老師說完再見才掛線：靜了三秒半，或最多二十五秒。least：老師還未開口說收尾的話時，至少等這麼久 */
function finishSoon(c, least = 0) { if (c.bye) return; const t0 = Date.now(); c.bye = setInterval(() => { const x = [...c.link.log].reverse().find(l => !l.me), quiet = Date.now() - Math.max(x?.at || 0, t0); if (quiet > 3500 && Date.now() - t0 > least || Date.now() - t0 > 25000) { clearInterval(c.bye); c.link.end('done'); } }, 250); }

// —— 上課 ——
const cue = (k, ...a) => { const [kind, t] = CUE[k](C.plan, ...a); for (const s of pieces(t)) C.link.cue(kind, s); };
function begin(force) {
  if (C || cannot(set.type, lines)) return; stopSound(); hush(); msg = ''; stuck = false; const p = plan(), L = ranges(); if (L.length > 1) p.range = L[Math.min(rng, L.length - 1)];
  const ready = reading, c = C = { plan: p, data, part, rng: L.length > 1 ? rng : -1, step: p.step ? step : -1, id: uid(), at: Date.now(), board: { title: p.unit ? `${p.unit.title}${p.unit.author ? `　　${p.unit.author.split(/[（(]/)[0]}` : ''}` : typeName(p.type, p.y), meate: p.type === 'shimon' ? '' : p.unit?.meate?.ja || '', cols: [], sum: '' }, marks: [], qi: -1, zh: false, asked: [], notes: [], media: [], tab: p.unit ? 'text' : 'log', mic: 'ok', cam: null, think: false, typing: false, typed: '', warn: '', away: false, hold: 0, calls: 0, told: new Set(), began: false };
  view = 'class'; document.body.classList.add('in-class');
  c.link = new LiveLink({
    make: async o => { await Promise.race([ready, new Promise(f => setTimeout(f, 5000))]); return sessionOf(p, { ...o, board: boardText(c.board) }); },
    tool: (name, a) => { if (C !== c || !Object.hasOwn(TOOL, name)) return { error: 'この道具はない' }; return TOOL[name](a || {}); },
    on: {
      state(s) { if (s === 'on') { if (!c.began) { c.began = true; if (C === c) { c.held = true; history.pushState({ lv: 1 }, ''); } announce('老師到了，可以說話'); wake(c); examples('見る', { n: 1 }).catch(() => {}); c.timer = setInterval(() => tick(c), 1000); } else { toast('接回了，老師會由剛才的問題繼續'); } } if (s === 'lost') c.cam = null; if (s === 'over') wrap(c); if (C === c) s === 'on' || s === 'lost' ? draw() : bar(); },
      say(x, fresh) { if (C !== c) return; if (!x.me) { follow(x.t); c.think = false; } else { c.calls = 0; c.hold = 0; c.warn = ''; } $('#lv-none')?.remove(); const i = c.link.log.indexOf(x), e = $('#lv-s' + i), stay = atEnd($('#lv-log')); if (e && !fresh) x.photo ? put(e, photoHtml(x.photo)) : e.textContent = x.t; else if (view === 'class') $('#lv-feed')?.insertAdjacentHTML('beforeend', String(bub(x, i))); if (stay) down(); if (!x.me) { const k = $('#lv-cap'); if (k) { k.classList.remove('peek'); k.firstElementChild.textContent = x.t; } } },
      think(v) { c.think = v; if (C === c) part$('st', statusHtml); }, level(a) { const m = $('#lv-v'); if (m) m.value = a; },
      camera(s) { if (C !== c) return; c.cam = s; if (s) { c.tab = 'cam'; } else { eye.srcObject = null; if (c.tab === 'cam') c.tab = p.unit ? 'text' : 'log'; } if (c.link.live) cueOf(c, s ? 'camOn' : 'camOff'); draw(); },
      mic(s) { const was = c.mic; c.mic = s; if (C !== c) return; if (s === 'busy' || s === 'gone') cueOf(c, 'away'); else if (s === 'ok' && (was === 'busy' || was === 'gone')) cueOf(c, 'back'); bar(); }, away(v) { c.away = v; if (C !== c) return; cueOf(c, v ? 'away' : 'back'); if (!v) toast('剛才離開了畫面，已自動靜音；現在接回了'); bar(); },
      left(s) { if (C === c && s < 180 && s > 0 && !c.told.has('cap')) { c.told.add('cap'); c.warn = '本月用量快到上限，還可以上約 ' + Math.max(1, Math.round(s / 60)) + ' 分鐘。'; cueOf(c, 'left', 2); bar(); } }, error(code) { c.errs = [...(c.errs || []), code].slice(-10); if (/quota|credit|billing|spend/.test(code) && C === c) { c.warn = aiMessage({ code: 'upstream_quota' }); bar(); } },
    },
  });
  draw(); scrollTo(0, 0); c.link.start({ force }).catch(e => { const here = C === c || !C; if (C === c) C = null; out(c); if (!here || e.code === 'cancelled') { if (view === 'class') view = 'pick'; draw(); return; } view = 'pick'; stuck = e.code === 'conflict'; msg = say(e); draw(); $('#lv-go')?.scrollIntoView({ block: 'center' }); });
}
/** iPhone 由左邊緣向右滑就是返回，和捲動直排本文的手勢一樣，很易誤觸：接通後多加一格歷史，按返回只會回到這一格，先問清楚 */
addEventListener('popstate', () => { if (!C || C.go || !C.held) return; history.pushState({ lv: 1 }, ''); toast('課堂還未完，離開就會下課。', { act: 'live.leave', arg: '-back', label: '下課並離開' }); });
const cueOf = (c, k, ...a) => { if (C === c && c.link.live) cue(k, ...a); };
async function wake(c) { try { c.lock = await navigator.wakeLock?.request('screen'); if (C !== c) c.lock?.release(); } catch { /* 不支援就算了 */ } }
/** 還剩幾秒。老師思考的時間不算入課時，但一節最長 58 分鐘（後端到 60 分鐘會強制結束） */
const rest = c => Math.min(c.plan.mins * 60 + (c.pause || 0), 3480) - c.link.ms / 1000, THINK = 600;
/** 每秒一次：時鐘、沉默、超時 */
function tick(c) {
  if (C !== c || !c.link.live) return; const now = Date.now(), T = c.link.log, me = [...T].reverse().find(x => x.me), it = [...T].reverse().find(x => !x.me), left = rest(c), once = (k, f) => { if (!c.told.has(k)) { c.told.add(k); f(); } }, e = $('#lv-t'); if (e) e.textContent = clock(left);
  if (now % 10000 < 1000) backup(c);
  // 老師在想：不算沉默，不催學生，也不當作沒有人。超過十分鐘當作出了問題，照常計時
  if (c.think) { c.since ||= now; if (now - c.since < THINK * 1000) { c.pause = (c.pause || 0) + 1; c.poke = c.poke2 = now; const e = $('#lv-now'); if (e && !c.link.muted && !c.away) e.textContent = thinking(c); } } else c.since = 0;
  const calm = now - Math.max(me?.at || 0, it?.at || 0) > 1200; // 有人在說話時不插話
  if (c.bye || c.away) return; if (calm && left <= 300 && left > 180 && c.plan.mins > 10) once('5', () => cueOf(c, 'left', 5)); if (calm && left <= 120) once('2', () => cueOf(c, 'left', 2)); if (left <= (calm ? -90 : -150)) once('over', () => { cueOf(c, 'over'); finishSoon(c, 9000); });
  // 沉默：輪到學生而未開口。按「等一等」就多等兩分鐘；第二次之後不再出聲，太久就下課
  const mine = Math.max(it?.at || c.at, c.poke || 0), quiet = (now - mine) / 1000, turn = !c.think && (!me || me.at <= (it?.at || 0)), N = WAIT[c.plan.wait].ja + (c.hold ? 120 : 0);
  const none = (now - Math.max(me?.at || 0, c.poke2 || 0, c.at)) / 1000; if (none > 300 && quiet > 60) { c.link.end('idle'); return; } if (none > 240 && quiet > 30 && !c.warn) { c.warn = '還在嗎？再過一分鐘沒有人說話，就會自動下課。'; bar(); }
  if (turn && it && !c.link.muted && c.mic === 'ok' && quiet > N && c.calls < 2) { cueOf(c, 'quiet', c.calls); c.calls++; c.poke = now; }
}
/** 上課途中每十秒留一份在這部裝置：手機沒電、頁面被系統關掉，也不會不見 */
const backup = c => { try { localStorage.setItem(SAVE, JSON.stringify(record(c, 'crash'))); } catch { /* 空間不足 */ } }, unbackup = () => { try { localStorage.removeItem(SAVE); } catch { /* 私密瀏覽 */ } };
const readBackup = () => { try { const v = JSON.parse(localStorage.getItem(SAVE) || 'null'); return v?.turns && v.id ? v : null; } catch { return null; } };
onCloud(() => { if (!cloud.in && !cloud.expired) { unbackup(); lost = null; past = []; karte = ''; R = null; } });
const record = (c, why) => ({ id: c.id, at: c.at, title: c.plan.unit?.title || 'フリートーク', unit: c.plan.unit?.id || '', ...(book.unit[c.plan.unit?.id]?.also ? { text: c.plan.unit.text } : {}), y: c.plan.y, type: c.plan.type, step: c.step, stepName: c.plan.step ? `${c.plan.step.t}　${c.plan.step.ja}` : '', part: c.part, rng: c.rng, mins: c.plan.mins, topic: c.plan.topic.slice(0, 2000), secs: Math.round(c.link.secs || c.link.ms / 1000), usd: +(c.link.usd || 0).toFixed(4), why, model: c.link.model, asked: c.asked, notes: c.notes, board: c.board, media: c.media, turns: c.link.log.filter(x => x.t.trim() || x.photo).map(x => ({ me: x.me ? 1 : 0, t: x.t.trim(), s: Math.round(x.s / 1000), ...(x.photo ? { photo: { ...x.photo, busy: false } } : {}) })), rep: null });
/** 收拾課室：計時器、螢幕鎖、樣式 */
function out(c) { clearInterval(c.timer); clearInterval(c.bye); c.lock?.release?.().catch(() => {}); eye.srcObject = null; root.style.removeProperty('--lvh'); if (!C || C === c) document.body.classList.remove('in-class'); }
const spoke = rec => rec.turns.filter(x => x.me && !x.photo).reduce((n, x) => n + x.t.length, 0);
/** 下課：先存逐字稿，再寫報告 */
async function wrap(c) {
  if (c.over) return; c.over = true; const here = C === c, why = c.link.why; if (here) C = null; out(c); if (!c.began) return; const rec = record(c, why);
  if (!cloud.in) { if (cloud.expired) backup(c); else unbackup(); return; } unbackup(); // 登入過期：留在這部裝置，登入後再整理；自己登出的就不留
  if (spoke(rec) < 2 && !rec.notes.length) { if (here && view === 'class') { view = 'pick'; msg = WHY[why] || '這一堂沒有收到你的聲音，沒有存檔。檢查咪高峰後再試。'; if (history.state?.lv) history.back(); draw(); } return; }
  tally({ t: { 語音課: [1, Math.round(rec.secs / 60)] } }); const saved = keep(rec); if (!here || view !== 'class' || why === 'leave' || why === 'logout') return saved;
  R = { id: c.id, rec, busy: '', err: '' }; view = 'log'; history.replaceState(null, '', '#live-log-' + c.id); draw(); scrollTo(0, 0); await write(R);
}
/** 存一堂並記入病歷 */
async function keep(rec) { await saveWork('live', rec.id, rec); await noteKarte({ kind: 'live', unit: rec.unit, points: rec.notes.map(n => ({ k: n.k, what: n.what, quote: n.heard || n.photo ? n.said : '', fix: n.fix, ok: n.ok })) }); past = await listWork('live').catch(() => past); }

// —— 課堂報告 ——
async function write(r) {
  if (r.busy || spoke(r.rec) < 20) return; const rec = r.rec, ac = r.ac = new AbortController(), show = t => { r.busy = t; if (R === r && view === 'log') { const e = $('#lv-busy'); e ? e.textContent = t : draw(); } }; r.err = ''; show('老師正在寫課堂記錄，約需一分鐘');
  try {
    const m = book.unit[rec.unit], un = m ? { ...m, ...await unitFull(rec.unit) } : null, log = rec.turns.filter(x => x.t).map(x => ({ me: !!x.me, t: x.t })), p = { type: rec.type, y: rec.y, yearName: book.year[rec.y]?.name || '', unit: un, step: rec.stepName ? { t: rec.stepName, ja: '' } : null, secs: rec.secs, asked: rec.asked, notes: rec.notes, board: boardText(rec.board), log };
    const own = flat([...log.filter(x => x.me).map(x => x.t), ...rec.notes.map(x => x.said)].join('\n')), miss = q => { const s = flat(q).replace(/^「+|[。、」!?]+$/g, ''); return s && !own.includes(s); };
    const { json } = await checked({ task: 'live-report', model: 'best', effort: 'high', name: 'class_report', schema: REPORT(KINDS), system: reportSystem(p), context: await karteSummary(), input: reportInput(p), signal: ac.signal }, v => [...v.fixes.map(x => x.said), ...v.good.map(x => x.quote)].filter(miss).map(q => `「${cut(q, 60)}」在學生的話裏找不到。要逐字抄自逐字稿的「學生」，抄不到就刪去那一項。`));
    show('正在用字典核對讀音'); const D = m?.mode === 'full' ? await load(`texts/${rec.text || m.text}-${rec.part}.json`).catch(() => null) : null, rep = checkReport(json, log, KINDS, rec.notes, [boardText(rec.board), ...rec.asked.map(x => x.q), ...(un ? linesOf(un, D).map(l => l.t) : [])].join('\n')); rep.words = await Promise.all(rep.words.map(w => wordOf(w, rec))); const first = !rec.repAt; rec.rep = rep; rec.repAt = Date.now(); r.busy = '';
    await saveWork('live', rec.id, rec); const had = new Set(rec.notes.map(n => flat(n.said))); if (first) await noteKarte({ kind: 'live', unit: rec.unit, points: rep.fixes.filter(x => x.k && !had.has(flat(x.said))).slice(0, 6).map(x => ({ k: x.k, what: x.why, quote: x.said, fix: x.better, ok: false })) }); past = await listWork('live').catch(() => past); if (R !== r || view !== 'log') toast('課堂報告寫好了', { act: 'go', arg: 'live-log-' + rec.id, label: '去看' });
  } catch (e) { r.busy = ''; r.err = e?.code === 'cancelled' ? '' : say(e); } if (R === r) draw();
}
/** 讀音、聲調以字典為準；例句先找本文，再找其他作品 */
async function wordOf(w, rec) {
  const E = await look(w.w).catch(() => []), h = toHira(w.r), e = E.find(x => x.r.some(r => toHira(r) === h)) || E[0], stem = /[一-龯々]/.test(w.w) ? w.w.replace(/[ぁ-ゖ]{1,2}$/, '') || w.w : w.w; let ex = null;
  const m = book.unit[rec.unit]; try { const D = m?.mode === 'full' ? await load(`texts/${rec.text || m.text}-${rec.part}.json`) : null, L = m ? linesOf(await unitFull(rec.unit), D) : [], l = L.find(x => x.t.includes(w.w)) || (stem.length > 1 || /[一-龯]/.test(stem)) && L.find(x => x.t.includes(stem)); if (l && l.t.length < 160) ex = { ja: l.t, src: m.title }; else { const [x] = await examples(w.w, { n: 1 }); if (x) ex = { ja: x.ja, src: `${x.author}「${x.title}」` }; } } catch { /* 沒有例句也可以 */ }
  return { ...w, r: e ? e.r.find(r => toHira(r) === h) || e.r[0] : w.r, p: e?.p ?? -1, dic: !!e, en: e?.s?.slice(0, 2).map(s => s[1]).join('；') || '', ex };
}
const owned = w => !!store.own[ownId(w.w, w.r)];
function logView() {
  const { rec, busy, err } = R; if (!rec) return html`<div class="band"><div class="in"><h1>找不到這份記錄</h1><p style="margin:12px 0">可能已經刪除。</p><a class="btn" href="#live">回到語音課</a></div></div>`;
  const p = rec.rep, k = kyo(book.year[rec.y]?.g || 13), talk = spoke(rec);
  return html`<div class="band"><div class="in lv-pick"><p style="margin-bottom:8px"><a href="#live${rec.unit ? '-' + rec.unit : ''}">← 即時語音課</a></p><h1 lang="ja" class="${k}">${rec.title}</h1><p class="note" style="margin-top:6px">${day(rec.at)}　<span lang="ja">${typeName(rec.type, rec.y)}${rec.stepName ? '　' + rec.stepName.split('　')[0] : ''}</span>　${Math.max(1, Math.round(rec.secs / 60))} 分鐘${rec.usd ? `　約 US$${rec.usd.toFixed(2)}` : ''}</p>
  ${WHY[rec.why] ? html`<p class="note">${WHY[rec.why]}</p>` : ''}
  ${busy ? waiting(busy, 'live.stop', { id: 'lv-busy', note: '可以先看下面的逐字稿。' + AWAY }) : ''}${errBox(err)}
  ${!p && !busy ? talk < 20 ? html`<p class="note">這一堂你說得不多，未夠內容寫報告。</p>` : html`<button class="pri" data-act="live.report">請老師寫課堂報告</button>` : ''}
  ${p ? html`<div class="paper" style="margin-top:14px"><p lang="ja" class="red kyo" style="font-size:20px;margin:0">${p.comment}</p></div><p style="margin-top:14px">${p.sum}</p>
  ${p.good.length ? html`<h2>做得好的</h2>${p.good.map(x => html`<p><span lang="ja">「${x.quote}」</span><br><span class="dim">${x.why}</span></p>`)}` : ''}
  <h2>要改的句子</h2>${p.fixes.length ? p.fixes.map(x => html`<div class="q"><p lang="ja" style="margin:0"><s style="text-decoration-color:var(--red)">${x.said}</s></p><p lang="ja" class="${k}" style="font-size:19px;margin:4px 0"><button class="quiet vo" data-act="say-x" data-arg="${x.better}" aria-label="讀出改好的一句">♪</button><b class="red">${x.better}</b></p><p class="dim" style="margin:0">${x.k ? html`<span class="tag">${x.k}</span> ` : ''}${x.why}</p></div>`) : html`<p class="dim">今日沒有要改的句子。</p>`}
  ${p.words.length ? html`<h2>帶走的詞</h2>` : ''}${p.words.map((w, i) => html`<div class="q"><div class="row sp"><span><span lang="ja" style="font-size:22px;font-weight:600">${ruby(w.w, w.r)}</span>　${w.p >= 0 ? pitch(w.r, w.p) : ''}　${w.zh}${w.dic ? '' : html` <span class="tag">字典未收，讀音未核對</span>`}</span><button data-act="live.word" data-arg="${i}">${owned(w) ? '✓ 已在生詞簿' : '加入生詞簿'}</button></div><p class="dim" style="margin:4px 0 0">${w.why}</p>${w.ex ? html`<p lang="ja" style="margin:4px 0 0">${w.ex.ja}<span class="note">　${w.ex.src}</span></p>` : ''}</div>`)}
  <h2>下次由哪裏開始</h2><p>${p.next.from}</p><p lang="ja" class="${k}">${p.next.ja}</p><ol style="padding-inline-start:22px">${p.next.tasks.map(t => html`<li>${t}</li>`)}</ol>${aiNote('引用你的話已和逐字稿逐字核對，讀音和聲調以字典為準。')}` : ''}
  <a class="btn" href="#live${rec.unit ? `-${rec.unit}--${rec.type}` : ''}" style="margin-top:8px">上下一堂課</a>
  ${rec.asked.length ? html`<h2>答過的問題</h2><ul class="rows">${rec.asked.map(x => html`<li><span><span lang="ja">${x.q}</span><span class="note">${x.comment}</span></span><span class="tag ${x.result === '一人でできた' ? 'f' : ''}" style="flex:none">${RESULTS[x.result] || ''}</span></li>`)}</ul>` : ''}
  ${rec.notes.length ? html`<h2>老師當時記下的</h2>${rec.notes.map(n => html`<p style="margin:0 0 8px"><span class="tag ${n.ok ? 'f' : ''}">${n.k}</span> ${n.said ? html`<span lang="ja">「${n.said}」${n.fix ? `→「${n.fix}」` : ''}</span>　` : ''}${n.what}</p>`)}<p class="note">發音是 AI 聽聲判斷，只供參考。這些已記入學習病歷。</p>` : ''}
  ${rec.board?.cols.length || rec.board?.sum ? html`<h2>黑板</h2>${boardOf(rec.board)}` : ''}
  ${rec.media?.length ? html`<h2>影低的筆記</h2><div class="cols">${rec.media.map(id => html`<img data-m="${id}" alt="影低的筆記">`)}</div>` : ''}
  <details ${raw(p ? '' : 'open')}><summary>逐字稿（電腦聽寫，可能有錯）</summary><div class="chat">${rec.turns.map(x => html`<div class="${x.me ? 'me' : 'cl'}" ${x.photo ? '' : raw('lang="ja"')}>${x.photo ? photoHtml(x.photo) : x.t}</div>`)}</div></details>
  <div class="row" style="margin-top:22px">${p && !busy ? html`<button data-act="live.report">重寫報告</button>` : ''}${delBtn('live.drop', '', '刪除這份記錄')}</div></div></div>`;
}
const boardOf = b => html`<div class="ban"><div lang="ja"><h4>${b.title}</h4>${b.cols.map(c => html`<section>${c.h ? html`<h5>${c.h}</h5>` : ''}<ul>${c.items.map(i => html`<li>${i}</li>`)}</ul></section>`)}${b.sum ? html`<div class="sum"><b>まとめ</b>　${b.sum}</div>` : ''}</div></div>`;

// —— 影低 ——
async function photo(blob) {
  const c = C; if (!c) return; const ph = { busy: true, text: '', points: [] }, x = c.link.jot('（ノートの写真を見せた）', { photo: ph }); if (c.tab === 'cam' && innerWidth < 900) tab('log'); putMedia(blob).then(id => { c.media.push(id); if (c.over) saveWork('live', c.id, { ...(R?.id === c.id ? R.rec : record(c, c.link.why)), media: c.media }); }).catch(() => {});
  try {
    const { json: v } = await respond({ task: 'live-photo', model: 'best', effort: 'medium', name: 'notebook', schema: PHOTO.schema, system: PHOTO.system(c.plan, KINDS), input: [{ role: 'user', content: [{ type: 'input_text', text: `請讀這張相並批改。${c.plan.unit ? `現在上的課：${c.plan.unit.title}。` : ''}` }, { type: 'input_image', image_url: await dataURL(blob), detail: 'original' }] }] });
    const text = String(v.text || '').trim(), points = v.points.filter(z => z.quote && flat(text).includes(flat(z.quote)) && z.why && (flat(z.fix) !== flat(z.quote) || [...z.quote].some(c => formOf(c).notes.some(n => !n.both)))).map(z => ({ quote: z.quote, fix: z.fix, why: z.why, k: KINDS.includes(z.k) ? z.k : '漢字寫法' }));
    if (!text) { ph.err = '看不清相片裏的字。放平、靠近、光一點再影。'; x.t = '（写真は読めなかった）'; } else { Object.assign(ph, { text, points }); x.t = `（ノートの写真：「${text.slice(0, 300)}」）`; if (C === c) { for (const z of points) c.notes.push({ k: z.k, said: cut(z.quote, 80), fix: cut(z.fix, 120), what: cut(z.why, 120), ok: false, photo: true, at: c.link.ms }); if (c.link.live) for (const s of pieces(PHOTO.cue({ text, good: v.good, points }))) c.link.cue('speak', s); } }
  } catch (e) { ph.err = say(e) || '看不到相片，再試一次。'; } ph.busy = false; if (C === c) c.link.on.say(x, false);
}
/** 由鏡頭畫面抽一格，比直播的畫面清楚 */
const grab = () => new Promise(ok => { const w = eye.videoWidth, h = eye.videoHeight; if (!w) return ok(null); const k = Math.min(1, 2048 / Math.max(w, h)), cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.getContext('2d').drawImage(eye, 0, 0, cv.width, cv.height); cv.toBlob(ok, 'image/jpeg', 0.9); });

// —— 頁面 ——
/** iPhone 開鍵盤時，網頁的高度不變，只是下半被遮住：打字期間把課室縮到看得見的高度 */
const root = document.documentElement, fit = () => { const v = self.visualViewport; if (C?.typing && v) { root.style.setProperty('--lvh', Math.round(v.height) + 'px'); if (v.offsetTop > 0) scrollTo(0, 0); } else root.style.removeProperty('--lvh'); }; self.visualViewport?.addEventListener('resize', fit);
/** 上課途中按到其他連結：先問，不要一按就下課 */
const guard = e => { if (!C || C.go) return; const a = e.target.closest?.('a[href^="#"]'); if (!a) return; e.preventDefault(); e.stopPropagation(); toast('課堂還未完，離開就會下課。', { act: 'live.leave', arg: a.getAttribute('href').slice(1), label: '下課並離開' }); };
document.addEventListener('click', guard, true); addEventListener('beforeunload', e => { if (C?.link.live) { e.preventDefault(); e.returnValue = ''; } }); addEventListener('pagehide', () => { if (C?.began) backup(C); }); addEventListener('pageshow', () => { if (C?.link.state === 'over') wrap(C); });

const acts = {
  kind(k) { if (!TYPES[k]) return; set.type = k; if (k !== 'free' && !meta) { useUnit(recentUnits()[0].id).then(draw, () => toast('課文載入不到，檢查網絡後再試')); } else where(); msg = ''; keepSet(); draw(); },
  start: () => begin(false), force: () => begin(true),
  end(_, b) { if (!C) return; if (C.link.live && C.link.ms < C.plan.mins * 48000 && !twice(b, '', '確定下課')) return; C.link.end('user'); bar(); }, // 未夠預定時間的八成，要按兩下：完了就接不回同一堂
  leave(h) { if (!C) return; C.go = true; C.link.end('leave'); if (h !== '-back') { go(h); return; } const at = location.hash; history.go(-2); setTimeout(() => { if (location.hash === at) go('room'); }, 400); },
  mute() { C?.link.mute(!C.link.muted); bar(); }, tab: k => C && tab(k), play: () => C?.link.play(),
  cue(k) { const c = C; if (!c?.link.live) return; if (k === 'hold') { c.link.quiet(); c.hold = Date.now(); c.calls = 0; } c.poke = c.poke2 = Date.now(); c.warn = ''; cue(k); $$('.lv-k [data-act="live.cue"]').forEach(b => { b.disabled = true; }); setTimeout(() => { if (C === c) bar(); }, 1500); },
  qzh() { if (C) { C.zh = !C.zh; part$('q', qHtml); } }, peek: (_, b) => { if (!set.sub) b.classList.toggle('peek'); }, sub() { set.sub = !set.sub; keepSet(); draw(); },
  async cam() { const c = C; if (!c) return; if (c.cam) { c.link.camera(false); return; } try { await c.link.camera(true); } catch (e) { if (e.code !== 'cancelled') toast(say(e)); } },
  async snap() { const b = await grab(); b ? photo(b) : toast('鏡頭還未準備好，等一秒再按'); }, async photo() { const v = await pickPhoto().catch(e => { toast(say(e)); }); if (v) photo(v.blob); },
  async remic() { try { await C?.link.remic(); } catch (e) { toast(say(e)); } },
  typing() { if (!C) return; C.typing = !C.typing; draw(); fit(); if (C.typing) $('#lv-in')?.focus(); },
  report: () => R && write(R), stop: () => R?.ac?.abort(),
  word(i) { const w = R?.rec?.rep?.words[+i]; if (!w) return; if (owned(w)) { toast('已在生詞簿'); return; } saveItem('own', ownId(w.w, w.r), { w: w.w, r: w.r, zh: w.zh, en: w.en.slice(0, 200), ko: '', n: w.why, ctx: (w.ex?.ja || '').slice(0, 160), src: w.ex?.src || R.rec.title, at: Date.now() }); toast('已加入生詞簿，會安排溫習'); draw(); },
  async drop(_, b) { if (!R || !twice(b)) return; R.ac?.abort(); await dropWork('ai/live-' + R.id); toast('已刪除'); go('live'); },
  async rescue() { const rec = lost; if (!rec) return; lost = null; unbackup(); await keep(rec); live.liveNew = rec.id; go('live-log-' + rec.id); }, forget() { lost = null; unbackup(); draw(); },
};
page = {
  async enter(arg) {
    if (C) return; const [id, want] = arg[0] === '-' ? ['', arg.slice(1)] : arg.split('--'), m = id.match(/^log-([\w.-]+)$/);
    if (m) { view = 'log'; if (R?.id !== m[1]) { const rec = await getWork('live', m[1]); R = { id: m[1], rec, busy: '', err: '' }; if (live.liveNew === m[1]) { live.liveNew = ''; const r = R; setTimeout(() => write(r)); } } return; }
    view = 'pick'; msg = ''; stuck = false; models(); sweepOld(); lost = readBackup(); const [s, p, k] = await Promise.all([getDoc('ai/liveset').catch(() => null), listWork('live').catch(() => []), karteSummary()]); set = { ...DEF, ...s, mins: { ...s?.mins } }; if (!TYPES[set.type]) set.type = 'jugyo'; past = p; karte = k;
    if (live.liveAsk) { const a = live.liveAsk; live.liveAsk = null; if (TYPES[a.type]) set.type = a.type; topic = a.topic || ''; } if (TYPES[want]) set.type = want; else if (id && set.type === 'free') set.type = 'jugyo';
    await useUnit(book.unit[id] ? id : set.type === 'free' ? '' : meta?.id || recentUnits()[0].id);
  },
  render: () => view === 'class' && C ? classView() : view === 'log' ? logView() : pickView(),
  mount() { if (view === 'class' && C) mountClass(); else if (view === 'log') fillPics(); },
  /** 離開或登出：關咪、關鏡頭、停止收費。逐字稿照存，報告可以之後再寫 */
  leave() { const c = C; if (c) { c.link.end(cloud.in ? 'leave' : 'logout'); C = null; } document.body.classList.remove('in-class'); if (R && !R.busy) R = null; view = 'pick'; },
  acts,
  input: { topic: v => { topic = v; }, call: v => { set.call = v; clearTimeout(keepSet.t); keepSet.t = setTimeout(keepSet, 800); }, typing: v => { if (C) C.typed = v; } },
  change: {
    async year(v) { try { await useUnit(v ? unitsOf(v)[0].id : ''); } catch { toast('課文載入不到，檢查網絡後再試'); } draw(); }, async unit(v) { try { await useUnit(v); } catch { toast('課文載入不到，檢查網絡後再試'); } draw(); },
    async work(v) { try { await useUnit(meta.id, v); } catch { toast('課文載入不到，檢查網絡後再試'); } draw(); },
    async part(v) { try { data = await load(`texts/${meta.text}-${+v}.json`); part = +v; readUp(); rng = 0; } catch { toast('課文載入不到，檢查網絡後再試'); } draw(); }, step: v => { step = +v; rng = 0; draw(); }, rng: v => { rng = +v; },
    set(v, k) { if (k === 'mins') set.mins = { ...set.mins, [set.type]: +v }; else if (k === 'sub') set.sub = v === '1'; else if (k in DEF) set[k] = v; keepSet(); },
  },
  submit: { typed() { const c = C, t = cut(c?.typed, 300); if (!t || !c.link.live) return; c.typed = ''; const i = $('#lv-in'); if (i) i.value = ''; c.link.jot(t); cue('typed', t.replace(/[「」]/g, '”')); } },
};
export default page;
/** 給其他頁用：帶着題目或レジュメ去上一堂。例如ゼミ完了轉做口頭試問：openLive({unit:'u4-koto', type:'shimon', topic}) */
export function openLive({ unit = '', type = 'jugyo', topic: t = '' } = {}) { live.liveAsk = { type, topic: String(t).slice(0, 2000) }; go(unit ? `live-${unit}--${type}` : `live--${type}`); }
