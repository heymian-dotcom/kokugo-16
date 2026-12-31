import { $, html, put, toast, ago } from './dom.js';
import { store } from './store.js';
import { book } from './live.js';
import { api, cloud, unsentDocs } from './cloud.js';
import { listWork, dropWork } from './karte-core.js';
import { jaDate } from './board.js';
import { todayAdvice } from './karte.js';
import { delBtn, twice } from './ai-kit.js';
import { recentUnits } from './unit.js';
// 職員室：今日做甚麼 → 各樣功能（按讀、寫、聽、講分） → 最近的產物 → 用量

/** 產物種類 → [名稱, 打開的網址]。沒有列出的是快取（角色表、用例說明），不顯示 */
const WORK = {
  live: ['語音課', id => 'live-log-' + id], coach: ['朗讀', id => 'coach-r-' + id], drill: ['補習', id => 'drill-open-' + id], seminar: ['ゼミ', id => 'seminar-open-' + id], shoken: ['所見', () => 'karte'],
  mark: ['記述題', id => 'marking-s-mark-' + id], see: ['発問', id => 'marking-s-see-' + id], pen: ['作文', id => 'marking-s-pen-' + id], essay: ['作文多稿', id => 'marking-s-essay-' + id], exam: ['考卷', id => 'marking-s-exam-' + id],
  read: ['精讀', id => 'seidoku-s-' + id], talk: ['問老師', id => 'seidoku-c-' + id], photo: ['影相', id => 'photo-w-' + id], enikki: ['繪日記', id => 'enikki-w-' + id], radio: ['電台', id => 'radio-' + id], taidan: ['対談', id => 'taidan-open-' + id],
};
let advice = null, works = [], more = 10, unit = null, usage = null;
const redraw = () => page.draw?.(), last = (...t) => { const x = works.find(w => t.includes(w.type)); return x ? ago(x.at) : ''; };
function groups() {
  const u = unit, full = u.mode === 'full' || u.mode === 'koten', at = full ? '-' + u.id : '', now = html`<span lang="ja">「${u.title}」</span>`;
  const L = [
    ['授業', [['live-' + u.id, '即時語音課', html`開聲上${now}，或者口試、和同學討論、閒談`, last('live')], ['seminar' + (u.y[0] === 'u' ? '-' + u.id : ''), 'ゼミ', '發表自己的讀法，答兩個同學和教授的質疑', last('seminar')]]],
    ['読む', [['seidoku', '精讀與提問', '一句拆五層，或者追問到明白為止', last('read', 'talk')], ['taidan' + (u.text && book.text[u.text] ? '-' + u.text : ''), '対談', 'GPT 和 Claude 讀同一篇，各有讀法，互相反駁，由你判斷', last('taidan')], ['photo', '影相', '影書頁、告示變成可以查字的課文；影手寫的字給老師批改', last('photo')]]],
    ['書く', [['marking', '批改', '作文改到合格為止，考卷和記述題的講評', last('mark', 'pen', 'essay', 'exam')], ['enikki', '繪日記', '寫一段，老師配一幅圖，再寫得具體一點', last('enikki')]]],
    ['話す', [['coach' + at, '讀給老師聽', full ? html`朗讀${now}，找出長短音和停頓的問題` : '朗讀一段，找出長短音和停頓的問題', last('coach')]]],
    ['聞く', [['radio', '通勤電台', '今日的生詞和錯處，做成一集節目', last('radio')], ['narrate', '聽老師讀', '課文、発問、考卷都可以聽，可以下載離線', '']]],
    ['練習', [['drill', '補習班', '按病歷出十題，句子取自真實作品', last('drill')]]],
    ['面談', [['karte', '學習病歷', '近況、每週所見和下星期的五件事', last('shoken')]]],
  ];
  if (store.prefs.drill) return [L, []];
  const by = Object.fromEntries(L); // 以閱讀為主：讀和聽放在最前，練習和批改收在下面
  return [[['読む', by['読む']], ['聞く', [...by['聞く']].reverse()], ['話す', [['live-' + u.id, '和老師傾這一課', html`開聲談${now}，或者和同學討論`, last('live')]]]], [['授業', by['授業'].slice(1)], ['書く', by['書く']], ['音読', by['話す']], ['練習', by['練習']], ['面談', by['面談']]]];
}
const list = G => html`<div class="months shoku">${G.map(([g, L]) => html`<b lang="ja">${g}</b><div class="stage">${L.map(([h, t, d, w]) => html`<a class="unit" href="#${h}"><span class="t">${t}</span><span class="a">${d}</span><span class="st">${w}</span></a>`)}</div>`)}</div>`;
const money = () => html`${usage ? html`本月約用了 <b>US$${usage.usd.toFixed(2)}</b>，上限 US$${usage.cap}。` : ''}<a href="#security">看用量明細和登入安全</a>`;
const page = {
  async enter() {
    more = 10; unit = recentUnits()[0]; [works, advice] = await Promise.all([listWork(), todayAdvice().catch(() => null)]); works = works.filter(w => WORK[w.type]);
    api('/v1/usage', { wait: 20000 }).then(v => { usage = v; put($('#ai-usd'), money()); }).catch(() => {});
  },
  render() {
    const a = advice, n = unsentDocs(), [G, more2] = groups();
    return html`<section class="kb band sk"><div class="in"><p class="date2" lang="ja">${jaDate()}　職員室</p>${a ? html`<h1>${a.t}</h1><p>${a.why}</p><div class="cta"><a class="btn" href="#${a.go}">${a.label}</a>${a.plan ? html`<a class="btn q" href="#karte">這星期的五件事</a>` : ''}</div>` : html`<h1>${store.sync === 'wait' ? '正在取回你的記錄' : '今日沒有要趕的事'}</h1><p>挑一樣喜歡的做。</p>`}</div></section>
    <div class="band"><div class="in">${list(G)}${more2.length ? html`<details style="margin-top:22px"><summary>練習、批改和口試</summary>${list(more2)}</details>` : ''}
      <h2 style="margin-top:36px">最近的產物</h2>${works.length ? html`<ul class="rows lk">${works.slice(0, more).map(w => html`<li><a class="grow" href="#${WORK[w.type][1](w.id)}"><span class="tag">${WORK[w.type][0]}</span> ${w.title || '（沒有題目）'}<span class="note">${ago(w.at)}</span></a>${delBtn('ai.del', w.path)}</li>`)}</ul>${works.length > more ? html`<button data-act="ai.more">再看 ${Math.min(20, works.length - more)} 份</button>` : ''}` : html`<p>還未有。批改、上課、朗讀的結果都會存在這裏，可以重看和刪除。</p>`}${n ? html`<p class="note">有 ${n} 份未送到後端，連上網絡後會自動補交。</p>` : ''}
      <h2 style="margin-top:36px">用量</h2><p id="ai-usd">${money()}</p><p class="note">老師是 AI，會有說錯的時候。引文和讀音由程式核對；其餘覺得不對，叫它再查。功能有問題就<a href="#aitest">逐項測試</a>。</p></div></div>`;
  },
  acts: { more: () => { more += 20; redraw(); }, del: async (p, b) => { if (!twice(b)) return; await dropWork(p); works = works.filter(w => w.path !== p); redraw(); toast('已刪除'); } },
  leave() { if (!cloud.in) { works = []; advice = usage = null; } },
};
export default page;
