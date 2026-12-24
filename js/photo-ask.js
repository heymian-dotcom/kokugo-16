import { respond, shrink } from './oai.js';
import { quote as fence } from './ai.js';
import { kanjiMap, look } from './dict.js';
import { diff, hasKanji, toHira } from './jp.js';
import { strokes } from './kanji.js';
import { POINTS, karteSummary } from './karte-core.js';
import { formLine, formOf, newForm, oldForms } from './forms.js';
import { RUBY, bare, found, tidyRuby } from './furi.js';
import { DATA, canvasOf, checkBoxes, partial, picture, say } from './pic-kit.js';
// 影相（photo.js）背後的提問：提示詞、格式、以及對模型答案的核對。這個檔案不碰畫面。
// 認字和講解分兩步。認字由兩個模型各讀一次，對不上的地方交給學生看相片決定。

const s = (description, more) => ({ type: 'string', description, ...more }), int = (description, more) => ({ type: 'integer', description, ...more }), yes = description => ({ type: 'boolean', description });
const list = (items, description, more) => ({ type: 'array', items, description, ...more }), obj = (properties, description) => ({ type: 'object', properties, ...(description ? { description } : {}) }), pick = (L, description) => ({ type: 'string', enum: L, description });
const BOX = obj({ x: int('左邊', { minimum: 0, maximum: 1000 }), y: int('上邊', { minimum: 0, maximum: 1000 }), w: int('寬', { minimum: 0, maximum: 1000 }), h: int('高', { minimum: 0, maximum: 1000 }) }, '那個字在相片上的位置。整張相片闊和高都當作 1000，左上角是 0,0；不肯定就四個都填 0');
const STUDENT = '學生是香港的成年人，母語粵語，識繁體中文和英文，日語 N1；看漢字明白意思，但常常不知道日文讀音，也較弱於和語和省略。';
const STYLE = '解說一律用繁體中文書面語（香港用詞），引用日文放在「」。不要用 Markdown 記號。不肯定的寫「不肯定」，不要猜。不要空泛稱讚。';

// —— 第一步：認字 ——
const READ = `你負責把相片上的日文轉成文字。之後會有人用你的轉寫批改作文，或者逐字查字典，所以不可以改、補、刪，也不可以順手更正。
規則：
1. 逐字照抄。舊字體（國、學、會）、歷史假名遣（思ふ、ゐる、やうに）、送り仮名、錯字、漏字、標點，都照相片寫，不要換成現代或正確的寫法。
2. 先看欄線、標題和段落走向，決定閱讀次序，再開始抄。直排由最右一行讀起，由上而下；分欄的（報紙、雜誌、兩段組的書）讀完一欄再讀下一欄。
3. 因為版面闊度而換行的，不要換行，同一段連成一行。真正分段、詩歌分行、對話另起一行，才用換行。段首空格用全形空格「　」照留。
4. 注音（ルビ）寫成 {漢字:かな}，只包住有注音的字，例如 {憂鬱:ゆううつ}な。注音照相片的假名寫。相片上沒有注音的字，不要自己加。
5. 頁碼寫在 page；頁眉、章節名、欄目名寫在 head；都不放進正文。傍點、底線、顏色不用標。
6. 看不清的字寫 □，一個字一個 □。大概認得、但沒有十足把握的字照寫，並在 unsure 列出。不可以憑上下文猜出整句填進去。
7. 相片裏沒有讀得到的日文時，readable 給 false，text 留空。
${DATA}`;
const READ_MORE = {
  hand: '這是學生手寫的作文或習作。格線、紅筆、老師的印和批語不要抄；塗掉的字不抄，插入的字放在他指示的位置；題目寫在 head，姓名不用抄。助詞、送り仮名、文法錯了也照抄，更正是之後老師的工作。認得出想寫甚麼、但字形寫錯了的字：正文寫他想寫的字，並在 odd 說明實際寫成甚麼樣。學生寫中文字形（說、國、黃）就照抄，不要換成日本字形。',
  book: '這是書、報紙、信或者海報的一頁，學生自己的，只供他自己閱讀。拍到旁邊一頁的零碎字不要抄。插圖和表格的說明文字排在正文之後，各佔一行。頁首一句由上一頁接過來，starts_mid 給 true；頁尾一句未完、要接下一頁，ends_mid 給 true。',
  town: '這是街上拍的餐牌、告示、招牌或商品包裝。每一項各佔一行，由最重要的（大字、標題）開始，再按上至下、左至右。價錢、日期、電話照抄，和所屬的一項放在同一行。',
};
const PAGE = mode => obj({
  layout: pick(['縦書き', '横書き', '両方'], '正文的方向'), page: s('頁碼，沒有就留空'), head: s('頁眉、標題、題目，沒有就留空'), readable: yes('有沒有讀得到的日文'),
  text: s('正文，逐字照抄'), starts_mid: yes('開頭一句是不是由上一頁接過來'), ends_mid: yes('最後一句是不是未完，要接下一頁'),
  unsure: list(obj({ quote: s('正文中連同前後共 2 至 8 個字，和 text 逐字一樣'), why: s('為甚麼不肯定，可能是哪個字；中文一句') }), '沒有把握的地方，沒有就空陣列', { maxItems: 20 }),
  ...(mode === 'hand' ? { odd: list(obj({ c: s('想寫的字，一個字'), seen: s('實際寫成甚麼樣，中文一句') }), '字形寫錯的字，沒有就空陣列', { maxItems: 20 }) } : {}),
});
const tidy = t => tidyRuby(String(t ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
/** 第二次由 Claude 讀；未接上它時兩次是同一個模型，所以第二次也換一種看法，兩份才會各自挑出對方看錯的字 */
const AGAIN = '這是第二次獨立轉寫，用來和第一次核對：逐行逐字看筆畫，形近字、濁點半濁點、小字「っゃゅょ」、送假名和標點特別小心，不要憑文意補字。';
/** 讀一頁。onText：第一個模型邊寫邊給。傳回 {text, head, page, starts, ends, unsure, odd, twice, doubts} */
export async function readPage(blob, { mode, n = 1, of = 1, hint = '', signal, onText }) {
  const img = await picture(blob), schema = PAGE(mode), ask = (model, more, extra = '') => respond({ task: 'photo-read', model, effort: 'medium', schema, name: 'page', signal, max: 24000, system: `${READ}\n${READ_MORE[mode]}`, input: [{ role: 'user', content: [say(`${of > 1 ? `這是第 ${n} 頁，共 ${of} 頁。` : ''}${hint ? `學生說：${fence(hint)}\n` : ''}請轉寫這張相片。${extra}`), img] }], ...more }).then(r => ({ ...r.json, by: r.by }));
  const [a, b] = await Promise.allSettled([ask('best', { onText: ({ text }) => onText?.(partial(text, 'text')) }), ask('main', { by: 'claude' }, AGAIN)]); if (signal?.aborted) throw a.reason || b.reason || { code: 'cancelled' };
  const A = a.value || b.value, B = a.value && b.value ? b.value : null; if (!A) throw a.reason;
  const best = !A.readable && B?.readable ? B : A, other = best === A ? B : A, text = tidy(best.text), alt = other?.readable ? tidy(other.text) : '';
  return { text: best.readable ? text : '', head: String(best.head || '').trim().slice(0, 80), page: String(best.page || '').trim().slice(0, 12), starts: !!best.starts_mid, ends: !!best.ends_mid, twice: !!alt, duo: !!alt && (A.by === 'claude') !== (B?.by === 'claude'), doubts: best.readable ? [...(alt ? compare(text, alt) : []), ...(best.unsure || []).filter(u => u.quote && bare(text).includes(bare(u.quote))).map(u => ({ a: u.quote, why: String(u.why || '').slice(0, 120) }))].slice(0, 40) : [], odd: (best.odd || []).filter(o => [...String(o.c)].length === 1 && text.includes(o.c)).slice(0, 20) };
}
/** 比較時當作一樣的寫法：全半形、空格、破折號 */
const loose = t => t.normalize('NFKC').replace(/\s/g, '').replace(/[‐‑‒–—―─]/g, '-').replace(/[〜～]/g, '~').replace(/[“”]/g, '"');
const units = t => t.match(/\{[^{}]+\}|[\ud800-\udbff][\udc00-\udfff]|[\s\S]/g) || [];
/** 兩次轉寫對不上的地方：[{a, b, before, after}]，a 是正在用的一份 */
export function compare(text, alt) {
  const A = units(text), B = units(alt); if (!A.length || !B.length || A.length * B.length > 3e7) return []; const P = diff(A, B), o = []; let at = 0;
  for (let i = 0; i < P.length;) {
    if (P[i].t === '=') { at += P[i++].s.length; continue; } let a = '', b = ''; const from = at; while (i < P.length && P[i].t !== '=') { if (P[i].t === '-') { a += P[i].s; at += P[i].s.length; } else b += P[i].s; i++; }
    if (loose(a) !== loose(b)) o.push({ a, b, at: from, before: units(text.slice(Math.max(0, from - 24), from)).slice(-6).join(''), after: units(text.slice(at, at + 24)).slice(0, 6).join('') });
  } return o;
}
/** 把第 d 處改成另一個讀法；文字已經改過、找不到那一處就傳回 null */
export function swap(text, d, to) {
  const from = d.now ?? d.a, near = (pat, off) => { let best = -1; for (let i = text.indexOf(pat); i >= 0; i = text.indexOf(pat, i + 1)) if (best < 0 || Math.abs(i + off - d.at) < Math.abs(best - d.at)) best = i + off; return best; };
  let at = near(d.before + from + d.after, d.before.length); if (at < 0 && d.before) at = near(d.before + from, d.before.length); if (at < 0 && d.after) at = near(from + d.after, 0); if (at < 0) return null;
  return text.slice(0, at) + to + text.slice(at + from.length);
}

// —— 字的事實：筆畫、部首、日港字形、舊字體 ——
/** 給模型核對用的字形資料 */
async function facts(text, max = 160) {
  const K = await kanjiMap(), L = [...new Set(bare(text))].filter(c => /[一-龯㐀-䶿]/.test(c)).slice(0, max), out = [], same = [], slight = [];
  for (const c of L) { const k = K.get(c), f = formOf(c, k?.g < 8); f.notes.length || f.cn ? out.push(`${c}：${formLine(c, k?.g < 8)}`) : f.diff === false ? same.push(c) : f.diff ? slight.push(c) : 0; }
  const cnt = L.map(c => K.get(c)).filter(k => k?.st).map(k => k.k + k.st).join(' '), old = await oldForms(bare(text));
  return `字形資料（已由字典和標準字體核對，和你的記憶不同時以它為準）：
標準筆畫數：${cnt || '沒有'}
日本和香港相同，不要說有分別：${same.join('') || '沒有'}
只有輕微分別，不值得提：${slight.join('') || '沒有'}
有分別：
${out.join('\n') || '沒有'}
學生寫了日本不用的字：${old.map(([a, b]) => `「${a}」日本寫「${b}」`).join('、') || '沒有'}`;
}

// —— 1　手寫批改 ——
const HAND = `你是日本小學和中學教硬筆書寫的老師，也熟悉香港學校教的字形。${STUDENT}
任務：看相片上的手寫字，指出最值得改的寫字問題。文章的內容和文法另有老師批改，這裏不談，只有送り仮名除外。
判斷標準：
- 標準是《常用漢字表》的字體和小學的教科書體。按文化庁《常用漢字表の字体・字形に関する指針》，長短、方向、相連或分開、停筆或起鈎、點或橫這些不影響辨認的分別，都是對的；想提就用「建議」，不可以當作「錯」。
- 「錯」只限於：少了一筆、多了一筆、部件寫錯、變成另一個字、寫了日本不用的繁體字、送り仮名錯、っゃゅょ寫成大字、濁點不見了。
- 日本字形和香港字形的分別，只根據附上的字形資料講。資料寫相同的不要說有分別，資料沒有的寫「不肯定」。
- 講平衡要具體到部件：哪一部分太大、太靠哪邊、重心在哪裏。不要只寫「不平衡」。
- 同一類問題只挑最明顯的一個字，在 what 順帶說明還有哪些字一樣。
- 最多八項，重要的先寫；沒有那麼多就少寫，不要湊數。看得不清楚的字不要評。
- 正文是學生核對過的文字，和相片對照着看。quote 抄正文裏包含這個字的 3 至 12 個字，逐字一樣。
- 不要在文字裏寫標準筆畫數，網頁會用字典顯示。seen 填你數到學生寫了多少畫，數不清填 0。
原稿用紙的規則（只有用原稿用紙時才看）：題目在第一行，上面空兩三格；姓名靠下，最後空一格；每段開頭空一格；一個字一格，っゃゅょ和句號逗號也各佔一格；句號、逗號、下引號不可以放在一行的頭一格，要和上一行最後一個字放在同一格；對話另起一行；直排的數字用漢字；「……」和「――」佔兩格。
${STYLE}
${DATA}`;
const HAND_OUT = obj({
  paper: pick(['原稿用紙', '有行線的紙', '白紙', '其他'], '寫在甚麼紙上'),
  items: list(obj({
    c: s('有問題的字，寫日本的正字，一個字'), quote: s('正文裏包含這個字的 3 至 12 個字'), page: int('第幾張相片，由 1 起', { minimum: 1 }), box: BOX,
    kind: pick(['筆畫', '部件', '字體', '平衡', '大小', '送り仮名', '小字和濁點'], '哪一類；「字體」指寫了繁體字或香港字形'), level: pick(['錯', '建議'], ''), seen: int('數到寫了多少畫，數不清填 0', { minimum: 0 }),
    what: s('看到甚麼問題，中文一兩句，要說出是哪一筆或哪個部件'), jp: s('日本怎樣寫，中文一句；和字形無關就留空'), hk: s('香港怎樣寫，中文一句；沒有分別或和字形無關就留空'), how: s('馬上可以怎樣改，中文一句'),
  }), '', { maxItems: 8 }),
  good: obj({ c: s('寫得最好的一個字；全部都差不多就留空'), quote: s('正文裏包含這個字的 3 至 12 個字'), why: s('好在哪一筆、哪個部件；中文一句') }),
  rules: list(obj({ rule: s('違反了哪一條，中文一句'), where: s('在哪裏，抄出附近的字'), how: s('應該怎樣寫') }), '原稿用紙格式的問題；不是原稿用紙就空陣列', { maxItems: 6 }),
  next: s('今日只練一件事：練哪個字、寫多少次、留意哪一筆；中文兩句以內'), comment: s('習字老師寫在旁邊的一句日文評語，30 字以內，要提到一個具體的字'), points: POINTS,
});
/** 文中那個字的前後幾個字 */
const around = (text, c) => { const t = bare(text).replace(/\s/g, ''), i = t.indexOf(c); return i < 0 ? '' : t.slice(Math.max(0, i - 4), i + 5).replace(/^[。、，．」』）]+/, ''); };
/** 看寫字。blobs：每頁相片。傳回核對過的結果 */
export async function judgeHand({ text, blobs, odd = [], signal }) {
  const K = await kanjiMap(), content = [...(await Promise.all(blobs.map(b => picture(b)))), say(`上面共 ${blobs.length} 張相片，按次序是第 1 至第 ${blobs.length} 張。
學生核對過的正文：
${fence(bare(text))}
${odd.length ? `認字的時候發現字形可能寫錯的字：${fence(odd.map(o => `${o.c}：${o.seen}`).join('\n'))}\n` : ''}${await facts(text)}
請看相片講寫字。`)];
  const { json: v } = await respond({ task: 'photo-hand', model: 'best', effort: 'high', schema: HAND_OUT, name: 'handwriting', signal, system: HAND, context: await karteSummary(), input: [{ role: 'user', content }] });
  const T = bare(text), m = await newForm(), items = [];
  for (const x of v.items) {
    const c = [...String(x.c).trim()][0] || '', here = T.includes(c) || [...m].some(([o, n]) => n === c && T.includes(o)); if (!c || !here) continue; // 正文沒有這個字：看錯了
    const k = K.get(c), f = formOf(c, k?.g < 8), it = { c, quote: x.quote.length > 1 && found(x.quote, T) || around(T, c), page: Math.min(blobs.length, Math.max(1, x.page)) - 1, box: x.box, kind: x.kind, level: x.level, what: x.what, how: x.how, jp: x.jp, hk: x.hk, note: '' }, wrote = [...m].find(([o, n]) => n === c && T.includes(o));
    if (x.kind === '字體' && f.diff === false && !wrote) continue; // 兩地寫法相同，沒有這回事
    if (f.notes.length && (x.kind === '字體' || x.jp || x.hk)) { it.jp = f.notes.map(n => n.jp).join('；'); it.hk = f.notes.map(n => n.hk).join('；'); it.sure = true; if (x.kind === '字體' && !wrote && f.notes.every(n => n.both)) { it.level = '建議'; it.note = '日本手寫兩種都接受，知道分別就可以。'; } }
    else if (f.diff === false) it.jp = it.hk = '';
    if (wrote) { it.jp = `日本寫「${c}」`; it.hk = `你寫的是「${wrote[0]}」`; it.sure = true; }
    if (x.kind === '筆畫' && x.seen && k?.st && x.seen === k.st) { it.level = '建議'; it.note = `老師數到 ${x.seen} 畫，和字典一樣，這一點可能看錯了，請自己對照標準字。`; }
    items.push(it);
  }
  for (let p = 0; p < blobs.length; p++) { const L = items.filter(x => x.page === p), ok = await checkBoxes(blobs[p], L.map(x => x.box)); L.forEach((x, i) => { if (!ok[i]) x.box = null; }); }
  await trust(blobs, items, signal);
  const g = v.good, gc = [...String(g?.c || '')][0]; return { paper: v.paper, items, good: gc && T.includes(gc) ? { c: gc, quote: found(g.quote, T) || around(T, gc), why: g.why } : null, rules: v.paper === '原稿用紙' ? v.rules : [], next: v.next, comment: v.comment, points: v.points.filter(p => !p.quote || found(p.quote, T)) };
}

// —— 2　漢字練習 ——
const FIND = `你負責找出練字紙上每一個手寫的字。印刷的範字、注音、格線、姓名、老師的紅筆不要列。
次序：直排由最右一行起，每行由上而下；橫排由左至右，由上而下。
c 寫這個字想寫的是甚麼（日本正字）；有範字就以範字為準。seen 只在實際寫成了別的字、或者寫得不成字時說明，否則留空。
box 要框住整個字，不要框到旁邊的字或者整格的空白。位置不肯定就四個都填 0，不要亂填。
最多列 80 個字。
${DATA}`;
const FIND_OUT = obj({ order: s('怎樣排列，例如：直排，三行，每行十格；中文一句'), chars: list(obj({ c: s('想寫的字，一個字'), seen: s('實際寫成甚麼樣；沒有問題就留空'), box: BOX }), '', { maxItems: 80 }) });
/** 找出一頁上的字 → {order, chars:[{c, seen, box|null}]} */
export async function findChars(blob, { want = '', signal }) {
  const { json: v } = await respond({ task: 'photo-find', model: 'best', effort: 'medium', schema: FIND_OUT, name: 'chars', signal, system: FIND, input: [{ role: 'user', content: [await picture(blob), say(`${want ? `學生說他今日練的是：${fence(want)}\n` : ''}請逐個列出手寫的字。`)] }] });
  const L = v.chars.map(x => ({ c: [...String(x.c).trim()][0] || '', seen: String(x.seen || '').slice(0, 80), box: x.box })).filter(x => x.c && !/\s/.test(x.c)), ok = await checkBoxes(blob, L.map(x => x.box)); L.forEach((x, i) => { if (!ok[i]) x.box = null; }); return { order: v.order, chars: L };
}
/** 把框住的字放大，排成一張張對照圖，紅色數字是編號。std：右邊加上標準筆畫 */
async function sheetsOf(blobs, L, std) {
  const src = await Promise.all(blobs.map(b => canvasOf(b, 2600))), out = [], W = std ? 400 : 226, H = 220, N = 24, COL = std ? 4 : 6;
  for (let a = 0; a < L.length && out.length < 4; a += N) {
    const part = L.slice(a, a + N), cv = document.createElement('canvas'); cv.width = W * COL; cv.height = H * Math.ceil(part.length / COL); const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < part.length; i++) {
      const { n, c, page, box } = part[i], X = i % COL * W, Y = Math.floor(i / COL) * H, S = src[page], side = Math.max(box.w / 1000 * S.width, box.h / 1000 * S.height) * 1.2, sx = (box.x + box.w / 2) / 1000 * S.width - side / 2, sy = (box.y + box.h / 2) / 1000 * S.height - side / 2, st = std && await strokes(c).catch(() => null);
      g.strokeStyle = '#999'; g.lineWidth = 1; g.strokeRect(X + 0.5, Y + 0.5, W - 1, H - 1); g.save(); g.beginPath(); g.rect(X + 38, Y + 21, 178, 178); g.clip(); g.drawImage(S, sx, sy, side, side, X + 38, Y + 21, 178, 178); g.restore();
      if (st) { g.save(); g.translate(X + 220, Y + 25); g.scale(170 / 109, 170 / 109); g.strokeStyle = '#1f4b3d'; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round'; for (const d of st) g.stroke(new Path2D(d)); g.restore(); } g.fillStyle = '#d4281f'; g.font = 'bold 26px sans-serif'; g.fillText(String(n), X + 6, Y + 30);
    }
    const b = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.9)); cv.width = 0; if (b) out.push(b);
  } for (const c of src) c.width = 0; return out;
}
/** 框得準不準：把框住的部分切出來，叫另一個模型讀是甚麼字，對不上的就不用那個位置 */
async function trust(blobs, items, signal) {
  const L = items.filter(x => x.box).map((x, i) => ({ ...x, n: i + 1, of: x })); if (!L.length) return; const m = await newForm(), same = (a, b) => a === b || (m.get(a) || a) === (m.get(b) || b), drop = f => L.forEach(x => { if (f(x)) x.of.box = null; });
  try {
    const { json: v } = await respond({ task: 'photo-box', model: 'main', effort: 'low', schema: obj({ cells: list(obj({ n: int('編號'), c: s('這一格正中最完整的一個字；看不出就留空') }), '', { maxItems: 24 }) }), name: 'cells', signal, input: [{ role: 'user', content: [...await Promise.all((await sheetsOf(blobs, L, false)).slice(0, 1).map(b => picture(b))), say(`每格是一個手寫的日文字，紅色數字是編號。逐格讀出正中的字，照看到的寫，不要猜。${DATA}`)] }] });
    const got = new Map(v.cells.map(x => [x.n, [...String(x.c).trim()][0] || ''])); drop(x => !same(got.get(x.n), x.c));
  } catch (e) { if (e?.code === 'cancelled') throw e; drop(() => true); }
}
const DRILL = `你是日本小學的硬筆老師，正在看學生的練字紙，逐個字評。${STUDENT}
標準和《常用漢字表の字体・字形に関する指針》一致：長短、方向、相連或分開、停筆或起鈎，不影響辨認的都算對。
○：寫對了，形也穩。△：寫對了，但有一處要調整。×：少了或多了一筆、部件錯、變成另一個字。
- 每個字都要評，i 照編號，不可以漏，也不可以多。
- △ 和 × 的 issue 要指出是哪一筆或哪個部件，和它左右、上下的比例；how 是一句可以馬上照做的話。○ 就兩欄都留空。
- 看不清楚的字用 △，issue 寫「看不清楚」。
- best 選同一批裏最好的一個，說明好在哪裏，令學生知道要照哪一個再寫。
- 不要寫標準筆畫數，網頁會顯示。seen 填你數到的筆畫，數不清填 0。
- 日本字形和香港字形的分別，只根據附上的字形資料講。
有放大對照圖時，左邊是學生寫的，右邊綠色是標準筆畫；以它為主，再看原相片。
${STYLE}
${DATA}`;
const DRILL_OUT = obj({
  chars: list(obj({ i: int('編號', { minimum: 1 }), mark: pick(['○', '△', '×'], ''), seen: int('數到多少畫，數不清填 0', { minimum: 0 }), issue: s('問題在哪一筆、哪個部件；中文一句'), how: s('下一個怎樣寫；中文一句') }), '', { maxItems: 80 }),
  best: obj({ i: int('最好的一個的編號', { minimum: 1 }), why: s('好在哪裏；中文一句') }),
  kanji: list(obj({ c: s('練的字'), trend: s('由第一個到最後一個，有沒有愈寫愈好，或者哪個毛病一直在；中文一句'), key: s('這個字最要緊的一點：中心、比例，或者とめ・はね・はらい；中文一句') }), '每個練的字一項', { maxItems: 12 }),
  next: s('下一頁怎樣練，中文兩句以內'), points: POINTS,
});
/** pages：[{blob, chars:[{c, seen, box}]}] */
export async function judgeDrill({ pages, signal }) {
  const K = await kanjiMap(), all = pages.flatMap((p, page) => p.chars.map(x => ({ ...x, page }))), boxed = all.map((x, i) => ({ ...x, n: i + 1 })).filter(x => x.box), sheets = boxed.length >= all.length * 0.6 ? await sheetsOf(pages.map(p => p.blob), boxed, true).catch(() => []) : [], pics = await Promise.all([...pages.map(p => p.blob), ...sheets].map(b => picture(b)));
  const { json: v } = await respond({ task: 'photo-drill', model: 'best', effort: 'high', schema: DRILL_OUT, name: 'drill', signal, system: DRILL, context: await karteSummary(), input: [{ role: 'user', content: [...pics, say(`${pages.length > 1 ? `頭 ${pages.length} 張是練字紙` : '第一張是練字紙'}${sheets.length ? `，之後 ${sheets.length} 張是放大對照圖，紅色數字是編號` : ''}。
學生核對過，要評的字（編號：字${pages.length > 1 ? '，第幾張' : ''}）：
${all.map((x, i) => `${i + 1}：${x.c}${pages.length > 1 ? `，第 ${x.page + 1} 張` : ''}${x.seen ? `（看來寫成：${x.seen}）` : ''}`).join('\n')}
${await facts(all.map(x => x.c).join(''))}
請逐個評。`)] }] });
  const got = new Map(v.chars.map(x => [x.i, x])), items = all.map((x, i) => { const r = got.get(i + 1), k = K.get(x.c); if (!r) return { ...x, mark: '', issue: '', how: '' }; const same = r.mark === '×' && r.seen && k?.st === r.seen && /[少多漏缺]/.test(r.issue); return { ...x, mark: same ? '△' : r.mark, issue: r.mark === '○' ? '' : r.issue + (same ? '（數到的筆畫和字典一樣，可能看錯，請對照標準字。）' : ''), how: r.mark === '○' ? '' : r.how }; });
  const b = v.best.i - 1; return { items, best: items[b] && items[b].mark !== '×' ? { i: b, why: v.best.why } : null, kanji: v.kanji.filter(x => all.some(y => y.c === x.c)), next: v.next, points: v.points, sheet: sheets.length > 0 };
}

// —— 3　自己的書：五個難處、文體、三條問題 ——
const AID = `你是日本高校的國語教師，陪一位自學者讀他自己買的書。${STUDENT}
他影了書的一段，你要做四件事。
1. gist：這一段在做甚麼，一句中文。只講這一段寫了的，不要透露之後的情節；推理小說不要講真相。
2. style：文體（です・ます、だ、である、文語、混用），一句中文說明這樣寫有甚麼效果，並引一處原文。
3. hard：五個難處，按出現次序。選的是 N1 學習者真的會讀錯、或者以為明白其實漏了意思的地方：省略了誰、指示語指甚麼、修飾到哪裏為止、句末的語氣（のだ、まい、かねない、ものを）、和語動詞的細微分別、慣用的搭配、和中文同形異義的詞、舊假名、要知道當時的事才明白的地方。查字典就解決的生詞不要選，除非讀音特別。五個不要同一類。文字太短、找不到五個就少寫，不要湊數。
   - quote 逐字抄原文 4 至 40 個字，標點一樣，不要寫注音記號。focus 是 quote 裏難的那幾個字，也要逐字一樣。
   - reading 寫 focus 的讀音（平假名）；mean 是這裏的意思；why 說明憑本文哪裏這樣理解，或者換成另一個說法會有甚麼分別；try 是一件馬上可以做的事（例如：把主語補回去再讀一次、用它造一句、去下一段找同一個人的另一個稱呼）。
4. qs：三條問題，日文寫，附中文。第一條問發生了甚麼，第二條問為甚麼，第三條問作者為甚麼這樣寫。每條都要在這段找得到根據，at 抄出應該重讀的一句（逐字一樣）。不要問「有甚麼感想」。
不要續寫，不要背出書裏其他段落。
${STYLE}
${DATA}`;
const AID_OUT = obj({
  gist: s('一句中文'), style: obj({ name: pick(['です・ます体', 'だ体', 'である体', '文語体', '混用', '看不出'], ''), quote: s('一處原文，逐字一樣'), why: s('中文一兩句') }),
  hard: list(obj({ quote: s('原文，逐字一樣'), focus: s('quote 裏難的字'), kind: s('哪一類，例如：省略、指示語、和語、語氣'), reading: s('focus 的平假名讀音'), mean: s('這裏的意思，中文'), why: s('中文'), try: s('馬上可以做的一件事，中文') }), '', { maxItems: 5 }),
  qs: list(obj({ q: s('日文問題'), zh: s('中文'), at: s('應該重讀的一句，逐字一樣') }), '', { minItems: 3, maxItems: 3 }),
});
/** 讀音和原書注音、字典對照。傳回 {r, by: '原書'|'字典'|''} */
export async function checkReading(word, r, text) {
  const own = [...String(text).matchAll(RUBY)].find(m => m[1] === word); if (own) return { r: toHira(own[2]), by: '原書' }; const h = toHira(String(r || '')); if (!hasKanji(word)) return { r: '', by: '' };
  const L = await look(word).catch(() => []), R = [...new Set(L.filter(e => e.k.includes(word)).flatMap(e => e.r.map(toHira)))]; if (!R.length) return { r: h, by: '' }; return R.includes(h) ? { r: h, by: '字典' } : { r: R.slice(0, 2).join('・'), by: '字典' };
}
/** text 可以帶注音；before：上一節的尾段。引文對不上的先叫模型重寫一次，仍然對不上就丟掉 */
export async function aidFor({ text, before = '', title = '', signal, onStep }) {
  const T = bare(text), ask = input => respond({ task: 'photo-aid', model: 'best', effort: 'high', schema: AID_OUT, name: 'reading_aid', signal, system: AID, input }), first = [{ role: 'user', content: `書名：${fence(title || '不知道')}\n${before ? `上一節的結尾（只供理解，不要由這裏選難處）：${fence(bare(before).slice(-400))}\n` : ''}這一段：\n${fence(text)}` }];
  const exact = v => { const hard = []; for (const x of v.hard) { const quote = [...bare(x.quote)].length > 1 ? found(x.quote, T) : '', focus = quote && found(x.focus, quote); if (focus) hard.push({ ...x, quote, focus }); } return { ...v, hard, style: { ...v.style, quote: found(v.style.quote, T) }, qs: v.qs.map(q => ({ ...q, at: found(q.at, T) })) }; }; // 引文換成原文的樣子，對不上的難處丟掉
  const r = await ask(first), raw = r.json; let v = exact(raw); const wrong = [...raw.hard.filter(x => !v.hard.some(y => y.mean === x.mean)).map(x => `${x.quote}／${x.focus}`), ...raw.qs.filter((q, i) => !v.qs[i].at).map(q => q.at), ...(v.style.quote ? [] : [raw.style.quote])];
  if (wrong.length) {
    onStep?.('有引文和原文對不上，請老師重寫'); try { const w = exact((await ask([...r.history, { role: 'user', content: `網頁逐字核對過，以下引文不在原文裏（或者 focus 不在 quote 裏）：\n${fence(wrong.join('\n'))}\n請重新輸出整份 JSON，這幾處改用原文逐字存在的句子。` }])).json); if (w.hard.length >= v.hard.length) v = w; } catch (e) { if (e?.code === 'cancelled') throw e; }
  }
  const hard = []; for (const x of v.hard.slice(0, 5)) { const c = await checkReading(x.focus, x.reading, text); hard.push({ ...x, reading: c.r, by: c.by }); }
  hard.sort((a, b) => T.indexOf(a.quote) - T.indexOf(b.quote)); return { gist: v.gist, style: v.style, hard, qs: v.qs, lost: Math.max(0, raw.hard.length - hard.length), at: Date.now() };
}

// —— 4　街上的日文 ——
const TOWN = `你是長住日本的日語老師，陪學生看街上拍到的日文。${STUDENT}
- what：這是甚麼，一句中文。
- items：逐項解釋學生看到時會不明白、或者會誤會的字，最多十二項，重要的先寫。quote 逐字抄核對過的文字 1 至 40 個字。ja 是同一段文字加上注音，寫成 {漢字:かな}，除了注音一個字都不可以多或少。zh 是意思；note 說明用法、語氣、為甚麼這樣寫，或者和中文字面不同的地方。不要逐行翻譯人人看得懂的字。
- culture：和這張相片有關的背景，最多三項，例如為甚麼這樣稱呼、甚麼季節、客人應該怎樣做。只寫有把握的；不知道的店名、品牌、活動不要編故事。
- lines：學生在這個場合用得着的日文，最多三句（例如點這道菜、問店員），附中文，寫明甚麼時候說。
- care：過敏、藥物、收費、限期、安全、法律這些地方，提醒以原文和店員的說法為準；沒有就留空。
${STYLE}
${DATA}`;
const TOWN_OUT = obj({
  what: s('一句中文'), items: list(obj({ quote: s('逐字抄錄'), ja: s('加上注音的同一段文字'), zh: s('意思'), note: s('用法、語氣、和中文的分別；沒有就留空') }), '', { maxItems: 12 }),
  culture: list(obj({ t: s('題目，10 字以內'), b: s('中文兩三句') }), '', { maxItems: 3 }), lines: list(obj({ when: s('甚麼時候說，中文'), ja: s('日文'), zh: s('中文') }), '', { maxItems: 3 }), care: s('提醒，沒有就留空'),
});
/** 注音和字典不同的，改用字典的 */
async function dictRuby(ja) { let o = '', i = 0; for (const m of ja.matchAll(RUBY)) { o += ja.slice(i, m.index); i = m.index + m[0].length; const w = m[1]; if ([...w].length > 1 && [...w].every(hasKanji)) { const c = await checkReading(w, m[2], ''); o += `{${w}:${c.by ? c.r.split('・')[0] : toHira(m[2])}}`; } else o += m[0]; } return o + ja.slice(i); }
export async function judgeTown({ text, blobs, place = '', signal }) {
  const T = bare(text), { json: v } = await respond({ task: 'photo-town', model: 'best', effort: 'medium', schema: TOWN_OUT, name: 'street', signal, system: TOWN, input: [{ role: 'user', content: [...(await Promise.all(blobs.map(b => picture(b, 'high')))), say(`${place ? `在哪裏影的：${fence(place)}\n` : ''}學生核對過的文字：\n${fence(T)}\n請解釋。`)] }] });
  const items = []; for (const x of v.items) { const q = found(x.quote, T).trim(); if (!q) continue; const ja = tidyRuby(x.ja); items.push({ quote: q, ja: bare(ja).replace(/\s/g, '') === q.replace(/\s/g, '') ? await dictRuby(ja) : q, zh: x.zh, note: x.note }); } return { ...v, items, lost: v.items.length - items.length };
}

/** 影相之後追問：和課後的老師同一套（teacher.js），只是角色不同 */
export const ASK = '學生影了一張相片，你已經講解過，現在回答他的追問。先直接回答，再說根據；200 字以內，除非他要求詳細。店舖、活動、價錢、近年的事用網上搜尋，並附來源。他答錯時，先說哪一處對，再指出和原文哪一句不符。相片或資料沒有寫的，就說沒有寫。引用學生相片裏的字用「」就可以。';
/** 小工具：縮成送出用的大小（長邊 2560，夠看清書上的小字） */
export const forSend = (blob, w, h, crop) => crop || Math.max(w, h) > 2560 ? shrink(blob, { side: 2560, crop, quality: 0.9 }) : Promise.resolve({ blob, w, h });
