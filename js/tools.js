import { $, html, raw, put, toast, shuffle, uid } from './dom.js';
import { store, setPrefs, saveItem, dropItem, exportAll, importAll, resetProgress } from './store.js';
import { book, load, textsOf, live, go } from './live.js';
import { table, NAME } from './kanji.js';
import { kanjiMap } from './dict.js';
import { body, toolbar } from './reader.js';
import { voiceInfo, say, hush } from './voice.js';
import { kanjiRow } from './sheet.js';
import { aiName } from './ai.js';
import { cloud } from './cloud.js';
import { versionPanel } from './updates.js';
// 字音對照、貼文讀解、課程計劃、設定
// —— 用廣東話推日文讀音 ——
let S = null, KT = [], quiz = null, sw = '國立大學';
const FIN = [['n', '-n 尾', 'ン', '讀「ン」。廣東話分得清 -n 和 -m，日文兩個都變成 ン。'], ['m', '-m 尾', 'ン', '同樣讀「ン」：三 saam1 サン、心 sam1 シン。韓文仍保留 ㅁ，中文方言中粵語也保留。'], ['ng', '-ng 尾', 'ウ／イ', '變成長音。東 dung1 トウ、生 sang1 セイ。看到 -ng 就不要讀短音，也不會是 ン。'], ['k', '-k 尾', 'ク／キ', '入聲字最容易推。學 hok6 ガク、力 lik6 リキ／リョク。後面接カ行會變促音：學校 ガッコウ。'], ['t', '-t 尾', 'ツ／チ', '一 jat1 イチ／イツ、出 ceot1 シュツ。後面接カ・サ・タ・ハ行多變促音：出發 シュッパツ。'], ['p', '-p 尾', 'ウ（舊寫フ）／ツ', '古時寫「フ」，後來變成長音「ウ」：十 sap6 ジュウ（ジフ）、集 zaap6 シュウ（シフ）。立 lap6 リツ、雜 zaap6 ザツ 是例外。'], ['-', '沒有鼻音和入聲尾', '長短都有', '這一組廣東話幫不到長短音，要個別記。韓文也推不出。']];
const KOF = { n: 'ㄴ', m: 'ㅁ', ng: 'ㅇ', k: 'ㄱ', t: 'ㄹ', p: 'ㅂ', '-': '-' };
const INI = [['g', 'g-', '乾 gon1 カン、教 gaau3 キョウ'], ['h', 'h-', '日文當時沒有 h 音，全部歸入カ行：漢 hon3 カン、學 hok6 ガク'], ['ng', 'ng-', '我 ngo5 ガ、銀 ngan4 ギン'], ['f', 'f-', '國語、粵語唇音化的字分兩路：風 fung1 フウ、花 faa1 カ'], ['m', 'm-', '吳音マ行、漢音バ行：馬 maa5 バ、門 mun4 モン'], ['l', 'l-', '幾乎沒有例外：力 lik6 リョク'], ['n', 'n-', '吳音ナ行、漢音ダ行：男 naam4 ダン／ナン'], ['j', 'j-', '最散：有ア、ヤ、ガ、ザ、ナ 幾行'], ['z', 'z-', '以サ行為主'], ['s', 's-', '以サ行為主'], ['c', 'c-', '以サ行為主，也有タ行']];
const bar = (n, c) => html`<div class="bars">${c.map(([t, k]) => html`<div style="grid-template-columns:64px 1fr 48px"><b lang="ja">${t === '-' ? '其他' : t}</b><i><span style="width:${k / n * 100}%"></span></i><span>${Math.round(k / n * 100)}%</span></div>`)}</div>`;
export const sounds = {
  async enter() { S = await load('sounds.json'); KT = await table(); if (!quiz) ask(); await kanjiMap(); },
  render: () => html`<div class="band"><div class="in"><h1>用廣東話推日文讀音</h1><p style="max-width:44em;margin-top:10px">音讀是古時由中國傳到日本的讀法。粵語和韓文都保留了古音的韻尾，所以識廣東話的人看到漢字，可以推出音讀的結尾。下面的百分比是我們用 2,136 個常用漢字逐字統計出來的。</p>
    <h2 style="margin-top:26px">試一個詞</h2><div class="row" style="max-width:460px;flex-wrap:nowrap"><label class="sr" for="sw">漢字詞</label><input type="text" id="sw" value="${sw}" data-input="soundw" maxlength="8"></div><div id="swr">${split()}</div>
    <h2 style="margin-top:34px">韻尾</h2><div class="cols">${FIN.map(([k, n, to, d]) => html`<section><h3>${n}（韓文 <span lang="ko">${KOF[k] === '-' ? '無收音' : KOF[k]}</span>）→ <span lang="ja">${to}</span></h3><p class="dim">${d}</p>${bar(S.fin[k][0], S.fin[k][1])}<p class="note" style="margin-top:8px">${S.fin[k][1][0][2].slice(0, 5).map(x => html`<span lang="ja">${x[0]}</span> ${x[1]} <span lang="ja">${x[2]}</span> <span lang="ko">${x[3]}</span>　`)}</p></section>`)}</div>
    <h2 style="margin-top:34px">聲母</h2><div class="cols">${INI.map(([k, n, d]) => html`<section><h3>${n}</h3><p class="note">${d}</p>${bar(S.ini[k][0], S.ini[k][1].map(([a, b]) => [a + '行', b]))}</section>`)}</div>
    <h2 style="margin-top:34px">練習</h2><div id="sq">${sq()}</div><p class="note" style="margin-top:20px">訓讀（和語）推不出來，例如「山」讀 やま。音讀還分吳音、漢音、唐音，同一個字可以有幾個，所以推出來的是候選，最後要用字典確認。</p></div></div>`,
};
const split = () => { const m = new Map(KT.map(k => [k.k, k])), old = new Map(KT.filter(k => k.old).map(k => [k.old, k])); const extra = { 國: '国', 學: '学' }; const L = [...sw].map(c => m.get(c) || old.get(c) || m.get(extra[c])).filter(Boolean); return L.length ? html`<div style="max-width:620px">${L.map(k => { const j = (k.jy[0] || '').replace(/\d/, ''), f = j.match(/(ng|[ptkmn])$/)?.[1] || '-', F = FIN.find(x => x[0] === f); return html`<div class="kj"><span class="c" lang="ja">${k.k}</span><div>粵 ${k.jy[0] || '—'}　→　${F ? html`推測結尾 <b lang="ja">${F[2]}</b>` : ''}　實際音讀 <b lang="ja">${k.on.join('・') || '沒有音讀（國字）'}</b></div><div class="note">韓 <span lang="ko">${k.ko.join('・') || '—'}</span>　普 ${k.py[0] || '—'}　訓讀 <span lang="ja">${k.kun.join('・') || '—'}</span></div></div>`; })}</div>` : html`<p class="note">打幾個常用漢字試試，香港字形也可以。</p>`; };
const tailOf = y => 'ツチクキンウイ'.includes(y.at(-1)) && y.length > 1 ? y.at(-1) : '-';
function ask() { const L = KT.filter(k => k.g <= 7 && k.on.length === 1 && k.jy.length && k.on[0].length > 1 && !k.on[0].includes('（')), k = L[Math.floor(Math.random() * L.length)]; const o = new Set([k.on[0]]); for (const x of shuffle(L)) { if (o.size >= 4) break; if (tailOf(x.on[0]) !== tailOf(k.on[0]) && ![...o].some(y => tailOf(y) === tailOf(x.on[0])) && x.on[0][0] === k.on[0][0]) o.add(x.on[0]); } for (const t of ['ン', 'ク', 'ツ', 'ウ']) if (o.size < 4 && ![...o].some(y => y.at(-1) === t)) o.add(k.on[0].slice(0, -1) + t); quiz = { k, o: shuffle([...o]), a: null, n: quiz?.n || 0, ok: quiz?.ok || 0 }; }
const sq = () => { const { k, o, a } = quiz; return html`<div class="row" style="gap:22px"><span class="big" lang="ja">${k.k}</span><div><p style="margin:0">粵 <b>${k.jy[0]}</b>　韓 <b lang="ko">${k.ko[0] || '—'}</b></p><p class="note" style="margin:4px 0">音讀是哪一個？　答對 ${quiz.ok}／${quiz.n}</p></div></div><div class="row" style="margin-top:12px">${o.map(x => html`<button lang="ja" class="${a ? x === k.on[0] ? 'pri' : '' : ''}" data-act="sq" data-arg="${x}" ${raw(a ? 'disabled' : '')}>${x}</button>`)}${a ? html`<button data-act="sq-next">下一題</button>` : ''}</div>${a ? html`<p style="margin-top:10px">${a === k.on[0] ? '答對了。' : html`正確是 <b lang="ja">${k.on[0]}</b>。`}${FIN.find(f => f[0] === (k.jy[0].replace(/\d/, '').match(/(ng|[ptkmn])$/)?.[1] || '-'))[3]}</p>` : ''}`; };
// —— 貼文讀解 ——
let pd = null, pt = { title: '', text: '' }, pstep = '';
const pastes = new Map();
let pasteUnit = '';
export const paste = {
  async enter(arg) {
    const [id, key] = arg.split('--'), unit = book.unit[id];
    const next = unit?.id || '';
    if (pasteUnit !== next) {
      pastes.set(pasteUnit, { pd, pt });
      pasteUnit = next;
      ({ pd, pt } = pastes.get(next) || { pd: null, pt: { unit: next, title: unit?.title || '', text: '' } });
    }
    if (key?.startsWith('paste-') && next && store.notes[key]?.unit === next) {
      pt = { ...store.notes[key], id: key }; pd = null; await parse(false);
    }
  },
  render() {
    const pu = book.unit[pasteUnit], back = pu ? html`<p style="margin-bottom:10px"><a href="#u-${pasteUnit}">← 返回 <span lang="ja">${pu.title}</span></a></p>` : '';
    return pd ? html`<div class="band"><div class="in">${back}<div class="row sp"><h1 lang="ja">${pt.title || '貼文讀解'}</h1><div class="row"><button data-act="paste-save">存入書摘</button><button data-act="paste-back">換一段</button></div></div>${toolbar('')}<p class="note">注音由分詞程式自動標，名字和多音字會有錯；點字可以看其他讀法。</p>${body(pd, { id: 'paste', title: pt.title || '自己的書', g: pu ? Math.min(12, book.year[pu.y].g) : 12, y: pu?.y || 'u3' })}</div></div>`
      : html`<div class="band"><div class="in" style="max-width:860px">${back}<h1>貼文讀解</h1><p style="margin-top:10px">村上春樹、東野圭吾這些作品仍有版權，不能放進來。但你自己買的電子書、網上試讀、新聞，都可以貼在這裏：立刻變成直排、有注音、點字查中英韓解釋的課文。內容只存在你自己的私人空間。</p>
    <label for="pti">題目（可以不填）</label><input type="text" id="pti" lang="ja" value="${pt.title}" data-input="ptitle" style="margin-bottom:12px"><label for="ptx">日文段落</label><textarea id="ptx" lang="ja" rows="10" data-input="ptext" placeholder="ここに本文を貼り付けてください。">${pt.text}</textarea><div class="row" style="margin-top:10px"><button class="pri" data-act="paste-go" ${raw(pstep ? 'disabled' : '')}>注音並閱讀</button><span class="note" id="pst">${pstep || '第一次使用要下載約 6MB 的分詞詞典。一次最多 20,000 字。'}</span></div>${cloud.in ? html`<p style="margin-top:12px">手上是紙本，就<a href="#photo-book">影書頁</a>，字會自動認出來。</p>` : ''}
    ${mine().length ? html`<h2 style="margin-top:30px">書摘</h2>${mine().map(([id, n]) => html`<div class="unit">${cloud.in && n.book ? html`<a class="t" lang="ja" href="#photo-n-${id}">${n.title}</a>` : html`<button class="quiet t" style="justify-content:flex-start;padding:0;color:inherit" lang="ja" data-act="paste-open" data-arg="${id}">${n.title}</button>`}<span class="a" lang="ja">${n.text.slice(0, 50)}</span><span class="st"><button class="quiet" data-act="paste-del" data-arg="${id}">刪除</button></span></div>`)}` : ''}</div></div>`;
  },
};
const mine = () => Object.entries(store.notes).filter(([k]) => k.startsWith('paste-')).sort((a, b) => b[1].at - a[1].at);
async function parse(draw = true) {
  const source = pt, text = pt.text;
  const st = s => { pstep = s; const e = $('#pst'); if (e) e.textContent = s; }; st('準備中');
  try { const result = await (await import('./furi.js')).annotate((source.ruby || text).slice(0, 24000), st); if (source === pt && text === pt.text) pd = result; } catch { toast('分詞詞典載入不到，檢查網絡後再試'); } pstep = ''; if (draw) paste.draw();
}
// —— 課程計劃 ——
let per = 40;
const mins = u => (u.mode === 'full' ? textsOf(u).reduce((n, t) => n + book.text[t].n, 0) / 300 : u.mode === 'koten' ? 15 : u.mode === 'lesson' ? 20 : u.mode === 'guide' ? 10 : 45) + 35;
export const project = {
  render() {
    const by = s => book.units.filter(u => u.y[0] === s), H = L => L.reduce((a, u) => a + mins(u), 0) / 60, F = [['小學六年', 'e'], ['中學三年', 'j'], ['高校三年', 'h'], ['大學四年', 'u']], tot = H(book.units), c = m => book.units.filter(u => u.mode === m).length;
    return html`<div class="band soft"><div class="in"><h1>十六年課程計劃</h1><p style="max-width:46em;margin-top:10px">目標：用母語者的次序，重新走一次日本人的國語教育。日本小朋友用十六年，你已經有 N1 和中文底子，要補的是他們在課室裏得到的東西：音讀、和語的語感、學校文法、古文漢文、人人讀過的那幾十篇課文，以及用日文論證。</p></div></div>
    <div class="band"><div class="in"><h2>要花多少時間</h2><div class="row"><span>每天上課</span>${[20, 40, 60, 90].map(n => html`<button aria-pressed="${per === n}" class="${per === n ? 'pri' : ''}" data-act="pace" data-arg="${n}">${n} 分鐘</button>`)}</div>
      <table class="stack" style="margin-top:14px;max-width:820px"><thead><tr><th>階段</th><th>課數</th><th>上課時數</th><th>照這個速度</th></tr></thead><tbody>${F.map(([n, s]) => { const L = by(s), h = H(L); return html`<tr><td><b>${n}</b></td><td>${L.length} 課</td><td>約 ${Math.round(h)} 小時</td><td>約 ${Math.max(1, Math.round(h * 60 / per / 7))} 星期</td></tr>`; })}<tr><td><b>全部</b></td><td>${book.units.length} 課</td><td>約 ${Math.round(tot)} 小時</td><td>約 ${(tot * 60 / per / 30.4).toFixed(0)} 個月</td></tr></tbody></table><p class="note">以每分鐘讀 300 字計算本文時間，每課另加 35 分鐘上課和測驗。讀有版權的原書、溫習漢字的時間未計。</p>
      <h2 style="margin-top:34px">四個階段各自要拿到甚麼</h2><div class="cols">${[['小學', '讀出聲。重點是和語、擬聲擬態詞、助詞的語感、筆順，以及日本人都記得的故事。N1 讀者每課半小時可以讀完，但請真的朗讀。'], ['中學', '學校文法和古典入門。日本人說的「五段活用」「連體形」由這裏開始，和 JLPT 的講法不同。讀得懂公司文件裏的文語用法也靠這一段。'], ['高校', '論證和古文漢文。讀評論、寫小論文，做共通考試的題目。漢文是你最大的優勢，也最容易讀錯，因為訓讀不等於中文意思。'], ['大學', '日本文學、日本語學專攻。先學分析工具，再精讀芥川、太宰、谷崎、安吾，然後進入村上春樹、東野圭吾和當代作家的ゼミ，最後寫一篇畢業論文。']].map(([a, b]) => html`<section class="fact"><h3>${a}</h3><p>${b}</p></section>`)}</div>
      <h2 style="margin-top:34px">建議的每日流程</h2><ol style="max-width:46em;padding-inline-start:22px"><li>先溫習到期的漢字和生詞。</li><li>讀本文，出聲讀一次，不識的字點開查。</li><li>看板書，用日文回答老師的発問，再對答案。</li><li>做單元測驗。60 分算完成，記述題對照給分點自評<span class="ai">，或者請 ${aiName() === 'Claude' ? 'Claude 當老師' : 'AI 老師'}批改</span>。</li><li>做宿題，在音讀卡蓋印。</li></ol>
      <h2 style="margin-top:34px">課文從哪裏來</h2><div style="max-width:48em"><p>小一至中三的進度，對照光村圖書現行教科書的官方目錄；高校對照東京書籍、三省堂、大修館、筑摩、第一學習社等出版社的公開目錄；大學部分參考早稻田、東大等校公開的課程和科目資料。</p><p>一共 ${book.units.length} 課：${c('full')} 課有整篇原文，${c('koten')} 課是詩歌、古文、漢文原文連現代語譯和中譯，${c('lesson')} 課是文法、漢字、語言學講義，${c('write')} 課是寫作，${c('guide')} 課是「作品案內」。</p><p><b>「作品案內」沒有原文。</b>《スイミー》《お手紙》《モチモチの木》、村上春樹、東野圭吾等作品仍受著作權保護（日本是作者死後七十年）。每課都有對應的延伸閱讀。手上有原書可以用<a href="#paste">貼文讀解</a>。</p><p>有三處和學校用的不同：魯迅〈故鄉〉教科書用竹內好譯本，這裏用著作權已過的井上紅梅譯本；〈いなばの白うさぎ〉〈浦島太郎〉〈わらしべ長者〉用較早期作家的再話。每一課都有註明。</p><p>授業流程、発問、模範答案、測驗和考試題是為這個 app 新寫的，形式仿照日本學校，不是真實試題。</p></div>
      <h2 style="margin-top:34px">資料與授權</h2><ul style="max-width:48em;padding-inline-start:20px"><li>文學原文：<a href="https://www.aozora.gr.jp/" target="_blank" rel="noopener">青空文庫</a>，每篇末尾列出底本和校對者；古典參考維基文庫。</li><li>日英詞典：JMdict、KANJIDIC2，© Electronic Dictionary Research and Development Group，CC BY-SA 4.0。</li><li>筆順：KanjiVG，© Ulrich Apel，CC BY-SA 3.0。聲調：Kanjium，CC BY-SA 4.0。</li><li>常用漢字音訓：《常用漢字表》（平成 22 年內閣告示），經維基百科整理。</li><li>韓國漢字音：libhangul（BSD）。粵拼：to-jyutping（BSD）。分詞：IPADIC。</li><li>中文、韓文釋義和課程文字由 AI 協助撰寫，可能有錯。發現不對勁，以教科書和字典為準。</li></ul></div></div>`;
  },
};
// —— 設定 ——
export const prefs = {
  render() {
    const p = store.prefs, V = voiceInfo(), sel = (id, L, v) => html`<select id="${id}" data-change="pref" data-arg="${id}" style="max-width:340px">${L.map(([a, b]) => html`<option value="${a}" ${raw(String(v) === String(a) ? 'selected' : '')}>${b}</option>`)}</select>`;
    const row = (l, c, n) => html`<div class="q"><label for="${l[0]}"><b>${l[1]}</b></label>${n ? html`<p class="note" style="margin:0 0 6px">${n}</p>` : ''}${c}</div>`;
    return html`<div class="band"><div class="in" style="max-width:760px"><h1>設定</h1>
    ${versionPanel()}
    ${row(['name', '名字'], html`<input type="text" id="name" value="${p.name}" data-change="pref" data-arg="name" maxlength="20" style="max-width:340px">`, '會寫在黑板的「日直」、試卷和通知表上。')}
    ${row(['year', '現在的學年'], sel('year', book.years.map(y => [y.id, y.name]), p.year), '教室會由這一年未完成的課開始。')}
    ${row(['furi', '注音'], sel('furi', [['grade', '只注這個學年未學的字（教科書的做法）'], ['all', '全部注音'], ['author', '只留作者原本的注音'], ['none', '不注音']], p.furi))}
    ${row(['words', '課文語句底線'], sel('words', [[1, '顯示'], ['', '不顯示']], p.words ? 1 : ''))}
    ${row(['newKanji', '每天新漢字'], sel('newKanji', [0, 3, 5, 10, 20, 40].map(n => [n, n + ' 個']), p.newKanji))}
    ${row(['newWords', '每天新生詞'], sel('newWords', [0, 5, 8, 15, 30].map(n => [n, n + ' 個']), p.newWords))}
    ${row(['zh', '中文字體'], sel('zh', [['hk', '繁體'], ['cn', '简体']], p.zh))}
    ${row(['voice', '朗讀聲音'], sel('voice', [['auto', '自動'], ...(V.system.length ? [['system', '裝置的日文語音']] : []), ...(V.claude ? [['claude', V.by + ' 的聲音（AI 語音）']] : [])], p.voice), V.claude && V.by !== 'Claude' ? html`自動：課文用 AI 語音，單詞用裝置的聲音。AI 語音不是真人，讀音以課文注音和字典為準。<a href="#narrate">選哪一把聲音、看已下載的</a>` : V.system.length || V.claude ? '' : '這裏暫時沒有可用的日文語音。')}
    ${row(['rate', '朗讀速度'], sel('rate', [[0.7, '慢（小學音讀）'], [0.9, '稍慢'], [1, '正常'], [1.2, '快']], p.rate))}
    <div class="q"><b>學習記錄</b><p class="note">${store.sync === 'ok' ? '已存到你的私人空間，換裝置也會接上。' : store.sync === 'busy' ? '正在儲存。' : store.why || '暫時存在這部裝置。'}</p><div class="row">${window.claude ? '' : html`<button data-act="backup-file">下載備份檔</button>`}<button data-act="backup">複製備份</button><button data-act="restore">由備份還原</button><button data-act="wipe">清空溫習進度</button></div><div id="bk"></div></div>${accountRow()}</div></div>`;
  },
};
/** 設定頁底部的一段：訪客只見到一行連結；claude.ai 內甚麼都沒有 */
const accountRow = () => !cloud.allowed ? '' : cloud.in ? html`<div class="q"><b>AI 老師</b><p class="note">已登入。批改、上課、朗讀和同步都經你自己的後端。功能有問題，可以逐項測試。</p><div class="row"><a class="btn" href="#security">登入與安全</a><a class="btn" href="#aitest">自我測試</a><button data-act="sec-out">登出</button></div><p class="note" style="margin-top:8px">登出後，學習記錄仍留在這個瀏覽器。共用的電腦請到「登入與安全」選「登出並清走本機記錄」。</p></div>` : html`<p class="note owner"><a href="#login">擁有者登入</a></p>`;
export const toolActs = {
  sq: a => { if (quiz.a) return; quiz.a = a; quiz.n++; if (a === quiz.k.on[0]) quiz.ok++; put($('#sq'), html`${sq()}`); }, 'sq-next': () => { ask(); put($('#sq'), html`${sq()}`); },
  'paste-go': () => { if (!pt.text.trim()) { toast('先貼上一段日文'); return; } parse(); }, 'paste-back': () => { hush(); pd = null; paste.draw(); },
  'paste-save': () => { const ok = saveItem('notes', pt.id ||= 'paste-' + uid(), { ...store.notes[pt.id], title: pt.title || pt.text.trim().slice(0, 16), text: pt.text.slice(0, 20000), unit: pt.unit || '', at: Date.now() }); toast(ok ? '已存入書摘' : '太長，只存在這部裝置'); },
  'paste-open': a => { pt = { ...store.notes[a], id: a }; parse(); }, 'paste-del': a => { dropItem('notes', a); paste.draw(); },
  pace: a => { per = +a; project.draw(); },
  backup: async () => { const s = exportAll(); try { await navigator.clipboard.writeText(s); toast('備份已複製，貼到記事簿保存'); } catch { put($('#bk'), html`<textarea rows="4" readonly>${s}</textarea>`); } },
  'backup-file': () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exportAll()], { type: 'application/json' })); a.download = `kokugo16-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); },
  restore: () => put($('#bk'), html`<label for="bkf" style="display:block;margin-top:10px">選備份檔</label><input type="file" id="bkf" accept=".json,application/json" data-change="bkfile"><label for="bkt" style="display:block;margin-top:10px">或者貼上備份內容</label><textarea id="bkt" rows="4"></textarea><button data-act="restore-go">還原</button>`),
  'restore-go': () => bring($('#bkt').value),
  wipe: () => put($('#bk'), html`<p style="margin-top:10px">漢字和生詞的溫習進度會全部歸零，課文進度、成績和作文保留。</p><button class="pri" data-act="wipe-go">確定清空</button>`),
  'wipe-go': () => { resetProgress(); put($('#bk'), ''); toast('溫習進度已清空'); },
};
export const toolInput = { soundw: v => { sw = v; put($('#swr'), html`${split()}`); }, ptitle: v => { pt.title = v; }, ptext: v => { pt.text = v; pt.id = pt.ruby = undefined; } };
const bring = t => { try { toast(`已還原 ${importAll(t)} 項`); put($('#bk'), ''); } catch { toast('這不是本 app 的備份'); } };
export const toolChange = { bkfile: async (v, a, el) => { const f = el.files?.[0]; if (f) bring(await f.text()); }, pref: (v, a) => { const num = ['newKanji', 'newWords', 'rate']; setPrefs({ [a]: num.includes(a) ? +v : a === 'words' ? !!v : a === 'name' ? v.trim() : v }); toast('已更新'); } };
