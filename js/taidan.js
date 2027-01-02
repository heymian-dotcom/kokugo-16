import { $, html, raw, toast, uid, ago } from './dom.js';
import { store, textNow } from './store.js';
import { book, go, live } from './live.js';
import { cloud } from './cloud.js';
import { claudeReady, hasClaude } from './oai.js';
import { checked, obj, list, s } from './checked.js';
import { findQuote, works } from './works.js';
import { quoteLink } from './cite.js';
import { DATA } from './ai.js';
import { listWork, getWork, dropWork, saveWork, readUpto } from './karte-core.js';
import { AWAY, STUDENT, aiNote, delBtn, errBox, fence, job, oops, twice } from './ai-kit.js';
// 対談：GPT 和 Claude 各自讀同一篇全文，提出讀法，再互相反駁；最後由你判斷，兩位再回應你。
// 兩位在第一輪互不知道對方說甚麼。引文由程式逐字核對，對不上的不當作根據。

const WHO = { gpt: { n: 'GPT', by: '' }, claude: { n: 'Claude', by: 'claude' } }, IDS = ['gpt', 'claude'], OTHER = { gpt: 'claude', claude: 'gpt' };
const ASKS = ['この作品の中心にある問いは何か', '語り手（視点）はどこまで信用できるか', '結末はどう読めるか', 'この作品が語らずに隠しているものは何か', '一文だけ選ぶなら、どの一文がこの作品を支えているか'];
let S = null, L = [], T = null, view = 'home', msg = '', filter = '', ready = null; // S：這一場，離開了這一頁也會繼續做；T：選中的作品
const redraw = () => page.draw?.(), work = job(redraw), save = () => saveWork('taidan', S.id, (({ id, ...x }) => x)(S)), key = () => 'taidan-' + (view === 'stage' ? S?.id : T?.id);
const here = () => view === 'stage' && location.hash === '#taidan-open-' + S?.id, tell = t => here() || toast(t, { act: 'go', arg: 'taidan-open-' + S.id, label: '去看' });

// —— 提示詞 ——
const RULE = `學生是第三者，會看你們兩位的對談，最後自己判斷。${STUDENT}
做法：
1. 一切由本文出發。每個論點都要有一句逐字抄自本文的引文（12 至 80 字，一個字、一個標點都不可以改），再說明這一句怎樣支持論點。中間不可以略去。
2. 要有立場。不說「可以有多種解釋」這種誰都不會反對的話；說一個有人會反對、但你願意辯護的讀法。
3. 不編造論文、學者、年份、作者的發言。研究史上常見的讀法可以說「常見的讀法」，不要安上人名。
4. 日文用大學演習的「です・ます」，句子清楚，不堆砌術語。
${DATA}`;
const text = async () => { const w = (await works()).by.get(S.tid); return w.parts.map((p, i) => `${w.parts.length > 1 ? `【第 ${i + 1} 節】\n` : ''}${p.filter(Boolean).join('\n')}`).join('\n\n'); };
const base = async (who, signal) => ({ ...(who === 'claude' ? { by: 'claude', only: true } : {}), task: 'taidan', model: 'best', effort: 'high', signal, system: `你是日本近代文學的研究者，和另一位研究者公開對談。兩人讀同一篇作品，各自提出讀法，再互相質疑。\n${RULE}\n\n作品：${S.author}「${S.title}」全文\n<<<\n${await text()}\n>>>` });
const POINT = obj({ quote: s('本文原句，逐字抄錄，12–80 字'), ja: s('這一句怎樣支持你的讀法，日文兩三句'), zh: s('上面的中文') });
const READ = obj({ thesis: s('你的讀法，日文一至兩句，要有人會反對'), zh: s('讀法的中文'), points: list(POINT, { minItems: 3, maxItems: 3 }), weak: s('你這個讀法最難解釋的一處，老實說出來，中文一兩句') });
const REBUT = obj({ accept: s('對方說得對、你願意接受的一點，日文一兩句'), attack: s('對方的讀法在哪裏站不住，日文三至五句；針對他的論點，不針對措辭'), quote: s('對方沒有處理到、對他不利的本文原句，逐字抄錄，12–80 字'), zh: s('accept 和 attack 的中文'), now: s('聽完之後，你現在的讀法：維持的話說明為甚麼仍然成立，改了的話說清楚改成怎樣；日文一兩句'), now_zh: s('now 的中文'), ask: s('留給學生判斷的一個問題，中文一句：答了它，就等於在兩個讀法之間選了一邊') });
const REPLY = obj({ ja: s('回應學生，日文兩至四句：他的判斷哪一點有本文支持、哪一點沒有。他站在你這邊也要指出弱處'), zh: s('上面的中文'), quote: s('他應該再看一次的本文原句，逐字抄錄，12–80 字'), fix: s('他的日文如果有一處最影響意思的錯，寫「原文 → 改法」和原因，中文；用中文寫的或者沒有錯就留空') });
const at = async q => { const r = await findQuote(q, { text: S.tid }).catch(() => null); return r?.ok ? r.where : null; };
const real = pick => async j => { const o = []; for (const q of pick(j)) if (!await at(q)) o.push(`「${q.slice(0, 40)}」在本文找不到，請由全文重新逐字抄錄一句`); return o; };
const show = (who, r) => `${WHO[who].n} 的讀法：${r.thesis}\n${r.points.map((p, i) => `${i + 1}.「${p.quote}」${p.ja}`).join('\n')}\n他自己承認的弱處：${r.weak}`;

// —— 流程：已經做好的一份留着，出錯只重做欠的 ——
async function both(box, make, note) {
  const me = S, need = IDS.filter(w => !box[w]); if (!need.length) return true; msg = ''; const g = work.start(note); let left = need.length;
  const R = await Promise.allSettled(need.map(async w => { const v = await make(w, g); if (S !== me || g.aborted) return; box[w] = v; await save(); if (--left) work.say(`${WHO[w].n} 已經做好，等另一位`); redraw(); }));
  if (!work.done(g) || S !== me) return false; const bad = R.map((r, i) => r.status === 'rejected' && [need[i], r.reason]).find(Boolean); if (bad) { msg = oops(bad[1]); redraw(); if (msg) tell('對談未做完，可以接着做'); return false; } return true;
}
async function run() {
  const me = S; S.reb ||= {}; S.read ||= {}; S.mine ||= [];
  if (!await both(S.read, async (w, signal) => { const { json: j } = await checked({ ...await base(w, signal), name: 'reading', schema: READ, input: `今日的題目：${fence('題目', S.q)}\n讀完全文，提出你的讀法。另一位研究者會獨立提出他的讀法，你現在不知道他說甚麼。` }, real(j => j.points.map(p => p.quote))); for (const p of j.points) p.at = await at(p.quote); return j; }, '兩位正在各自讀全文，寫自己的讀法')) return;
  if (S !== me || !await both(S.reb, async (w, signal) => { const o = OTHER[w], { json: j } = await checked({ ...await base(w, signal), name: 'rebuttal', schema: REBUT, input: `今日的題目：${fence('題目', S.q)}\n你（${WHO[w].n}）之前提出的：\n${fence('你的讀法', show(w, S.read[w]))}\n另一位研究者提出的：\n${fence('對方的讀法', show(o, S.read[o]))}\n現在回應對方。先承認他說得對的地方，再攻擊他最弱的一環。被說服了就改，不要為了面子堅持。` }, real(j => [j.quote])); j.at = await at(j.quote); return j; }, '兩位正在反駁對方')) return;
  redraw(); here() ? $('#td-mine')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) : tell('對談做好了，輪到你判斷');
}
async function judge() {
  const k = key(), t = (live.drafts[k] || '').trim(); if (t.length < 10) { toast('先寫下你的判斷，至少一兩句'); $('#td-a')?.focus(); return; } delete live.drafts[k]; S.mine ||= []; S.mine.push({ t, at: Date.now() }); await save(); redraw(); answer();
}
async function answer() {
  const m = S.mine[S.mine.length - 1], before = S.mine.slice(0, -1).map(x => `學生：${x.t}\n${IDS.filter(w => x[w]).map(w => `${WHO[w].n}：${x[w].ja}`).join('\n')}`).join('\n\n');
  const ok = await both(m, async (w, signal) => {
    const { json: j } = await checked({ ...await base(w, signal), name: 'reply', schema: REPLY, input: `今日的題目：${fence('題目', S.q)}\n${IDS.map(x => `${show(x, S.read[x])}\n反駁對方：${S.reb[x].attack}\n最後的讀法：${S.reb[x].now}`).join('\n\n')}\n${before ? fence('之前的往來', before) + '\n' : ''}你是 ${WHO[w].n}。學生聽完，現在說出自己的判斷：\n${fence('學生的判斷', m.t)}` }, real(j => [j.quote])); j.at = await at(j.quote); return j;
  }, '兩位正在看你的判斷'); if (ok) { redraw(); tell('兩位回應了你的判斷'); }
}

// —— 畫面 ——
const cite = (q, w) => w ? html`<p>${quoteLink(q, w)}</p>` : html`<p><span class="cite bad"><span lang="ja">「${q}」</span><small>未能在本文找到，不可當作根據</small></span></p>`;
const side = (w, body) => html`<section class="td-s"><h3>${WHO[w].n}</h3>${body}</section>`, zh = t => html`<details><summary>中文</summary><p>${t}</p></details>`;
const cols = f => html`<div class="td">${IDS.map(w => side(w, f(w)))}</div>`, wait = html`<p class="think">未做好</p>`;
function stage() {
  const r = S.read || {}, b = S.reb || {}, m = S.mine || [], some = IDS.some(w => r[w]), done = IDS.every(w => b[w]);
  return html`<p><a href="#taidan">← 対談</a>　<a href="#t-${S.tid}">讀「<span lang="ja">${S.title}</span>」</a></p><h1 lang="ja">${S.title}　対談</h1><p class="dim" lang="ja" style="margin:6px 0 16px">${S.author}　${S.q}</p>
  ${some ? html`<h2>一　各自的讀法</h2>${cols(w => r[w] ? html`<p lang="ja" class="td-t">${r[w].thesis}</p><p class="dim">${r[w].zh}</p>${r[w].points.map(p => html`${cite(p.quote, p.at)}<p lang="ja">${p.ja}</p>${zh(p.zh)}`)}<p class="note">自己承認的弱處：${r[w].weak}</p>` : wait)}` : ''}
  ${IDS.some(w => b[w]) ? html`<h2>二　反駁</h2>${cols(w => b[w] ? html`<p lang="ja">${b[w].accept}</p><p lang="ja">${b[w].attack}</p>${cite(b[w].quote, b[w].at)}${zh(b[w].zh)}<p lang="ja"><b>現在的讀法</b>　${b[w].now}</p><p class="dim">${b[w].now_zh}</p>` : wait)}` : ''}
  ${done ? html`<h2 id="td-mine">三　你的判斷</h2><ul>${IDS.map(w => html`<li>${b[w].ask}<span class="note">　${WHO[w].n} 問</span></li>`)}</ul>${m.map(x => html`<div class="said td-me">${x.t}</div>${cols(w => x[w] ? html`<p lang="ja">${x[w].ja}</p>${cite(x[w].quote, x[w].at)}${zh(x[w].zh)}${x[w].fix ? html`<p class="note">日文：${x[w].fix}</p>` : ''}` : wait)}`)}` : ''}
  ${work.on ? work.view('taidan.stop', AWAY) : ''}${errBox(msg)}
  ${work.on ? '' : !done || m.length && IDS.some(w => !m[m.length - 1][w]) ? html`<button class="pri" data-act="taidan.on">${some ? '接着做' : '開始'}</button>` : html`<label for="td-a"><b>${m.length ? '再回應' : '你同意哪一位，為甚麼'}</b></label><textarea id="td-a" rows="5" data-input="taidan.mine" placeholder="用日文最好，中文也可以。引用本文的一句會更有力。">${live.drafts[key()] || ''}</textarea><div class="row" style="margin-top:8px"><button class="pri" data-act="taidan.judge">送出</button></div>`}
  ${some ? aiNote('兩位都是 AI。引文已和原文逐字核對，讀法本身沒有標準答案。') : ''}`;
}
function setup() {
  const u = readUpto(T.id), n = T.parts.length; return html`<p><a href="#taidan">← 選另一篇</a></p><h1 lang="ja">${T.title}　対談</h1><p class="dim" lang="ja">${T.author}</p>
  ${u && !u.done ? html`<p class="note" style="margin-top:10px">你的記錄還未讀完這一篇${n > 1 ? `（共 ${n} 節）` : ''}。對談會談到結局，想自己先讀就<a href="#t-${T.id}">去讀</a>。</p>` : ''}
  <h2 style="margin-top:20px">題目</h2><div class="stage td-q">${ASKS.map((q, i) => html`<button data-act="taidan.q" data-arg="${i}" lang="ja" aria-pressed="${live.drafts[key()] === q}">${q}</button>`)}</div><label for="td-q">或者自己寫</label><textarea id="td-q" rows="2" data-input="taidan.ask" placeholder="中文或日文都可以">${live.drafts[key()] || ''}</textarea><p class="note">兩位會各自讀一次全文，用最高強度思考，之後互相反駁，要等一段時間；篇幅愈長愈久，也愈貴。</p><button class="pri" data-act="taidan.start">開始對談</button>`;
}
function home() {
  const F = filter.trim(), A = book.texts.filter(t => t.base && (!F || (t.title + t.author).includes(F)));
  return html`<h1>対談</h1><p style="max-width:44em;margin-top:8px">兩位老師 GPT 和 Claude 讀同一篇作品的全文，各自提出讀法，再互相反駁。最後由你判斷，他們會回應你。</p>${ready === false ? html`<div class="ans" style="margin:14px 0"><p>要先接上 Claude 才可以用。</p><a class="btn" href="guide.html#claude">看怎樣接上</a></div>` : ''}
  ${L.length ? html`<h2 style="margin-top:22px">以前的對談</h2><ul class="rows lk">${L.map(x => html`<li><a class="grow" href="#taidan-open-${x.id}"><span lang="ja">${x.title}</span><span class="note">${x.data?.q || ''}　${ago(x.at)}</span></a>${delBtn('taidan.del', x.path)}</li>`)}</ul>` : ''}
  <h2 style="margin-top:22px">選一篇</h2><label class="sr" for="td-f">找作品或作者</label><input type="search" id="td-f" data-input="taidan.filter" value="${filter}" placeholder="作品或作者"><div class="stage" id="td-l">${A.map(card)}</div>`;
}
const card = t => html`<a class="unit" href="#taidan-${t.id}"><span class="t" lang="ja">${t.title}</span><span class="a" lang="ja">${t.author}</span></a>`;
const VIEW = { stage, setup, home };
const page = {
  async enter(arg) {
    const id = arg.startsWith('open-') && arg.slice(5); if (id && S?.id === id) { view = 'stage'; return; } msg = '';
    if (id) { const d = await getWork('taidan', id); if (d && book.text[d.tid]) { work.stop(); S = { ...d, id }; view = 'stage'; return; } toast('找不到這一場'); }
    T = book.text[arg] || book.text[textNow(book.unit[arg])] || null; ready = await claudeReady(); view = T && ready ? 'setup' : 'home'; if (view === 'home') L = await listWork('taidan');
  },
  render: () => html`<div class="band"><div class="in" style="max-width:${view === 'stage' ? 1080 : 860}px">${VIEW[view]()}</div></div>`,
  leave() { if (!cloud.in) { work.stop(); S = T = null; L = []; view = 'home'; } }, // 離開這一頁照樣做
  acts: {
    q: i => { live.drafts[key()] = ASKS[i]; redraw(); }, on: () => S.reb && IDS.every(w => S.reb[w]) ? answer() : run(), judge, stop: () => { work.stop(); redraw(); },
    async start() { const q = (live.drafts[key()] || '').trim(); if (!q) { toast('先選或寫一個題目'); return; } if (!hasClaude()) { toast('Claude 還未接上'); return; } delete live.drafts[key()]; work.stop(); S = { id: uid(), at: Date.now(), tid: T.id, title: T.title, author: T.author, unit: T.unit || '', q, read: {}, reb: {}, mine: [] }; view = 'stage'; msg = ''; await save(); history.replaceState(null, '', '#taidan-open-' + S.id); redraw(); scrollTo(0, 0); run(); },
    del: async (p, b) => { if (!twice(b)) return; if (p === 'ai/taidan-' + S?.id) { work.stop(); S = null; } await dropWork(p); L = await listWork('taidan'); redraw(); toast('已刪除'); },
  },
  input: { ask: v => { live.drafts[key()] = v; }, mine: v => { live.drafts[key()] = v; }, filter: v => { filter = v; redraw(); } },
};
export default page;
