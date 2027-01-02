import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
// 朗讀文字的讀音規則（js/yomi.js），用真的課文檢查。網頁模組要有 fetch 和 document 才載入得到，這裏給最少的替身。
const ROOT = new URL('../../', import.meta.url), nothing = () => {};
globalThis.fetch = async f => { const b = await readFile(new URL(f, ROOT)).catch(() => null); return b ? { ok: true, json: async () => JSON.parse(b) } : { ok: false, status: 404 }; };
Object.assign(globalThis, { document: { querySelector: () => null, querySelectorAll: () => [], addEventListener: nothing }, addEventListener: nothing, localStorage: { getItem: () => null, setItem: nothing } });
const Y = await import(new URL('js/yomi.js', ROOT)), early = Y.made('学校', 'がっこう'); await Y.yomiReady(); // early：漢字表多數未載入，當時的答案不可以一直留着
const { toHira } = await import(new URL('js/jp.js', ROOT));
const book = JSON.parse(await readFile(new URL('data/index.json', ROOT))), docs = async id => Promise.all(book.texts.find(t => t.id === id).parts.map(async (_, i) => JSON.parse(await readFile(new URL(`data/texts/${id}-${i}.json`, ROOT)))));
const say = async (id, part = 0) => { const D = await docs(id); return Object.fromEntries(Y.linesOf(D[part], { hint: Y.ownOf(D) }).map(l => [l.n, l.say])); };
const kanji = s => (s.match(/[一-龯々]/g) || []).length;

test('人名、難讀字、作者注音換成假名，其餘留漢字', async () => {
  const g = await say('gon'); assert.equal(g[1], 'これは、わたしが小さいときに、村のもへいというおじいさんからきいたお話です。'); assert.equal(g[25], '「ひょうじゅうだな」と、ごんは思いました。'); assert.match(g[14], /もずの声/); assert.match(g[39], /しもての川の中/);
});
test('編輯核對過的讀音一定讀得出；漢字表載入前問過的字之後再判斷', async () => {
  assert.equal(typeof early, 'boolean'); assert.equal(Y.made('学校', 'がっこう'), true);
  const F = JSON.parse(await readFile(new URL('raw/reading/readings.json', ROOT))); let n = 0;
  for (const [id, W] of Object.entries(F)) { const D = await docs(id), L = Y.linesOf(D[0], { hint: Y.ownOf(D) }); for (const [w, r] of Object.entries(W)) { const re = new RegExp(w), hit = L.filter(l => re.test(l.plain)); if (hit.length) n++; /* 有前後條件的鍵，同一句可能還有另一讀 */ for (const l of hit) assert.ok(l.kana.includes(toHira(r)) && (w.includes('(') || !l.say.includes(w)), `${id} ${w}〔${r}〕　→　${l.say}`); } }
  assert.ok(n > 90);
});
test('低學年全假名的課文：點查的是課文裏的詞，不是同音的動詞', async () => {
  const at = async id => Object.values((await docs(id))[0].v).map(v => v[0] + '|' + v[1]), k = await at('read-e1-kabu');
  for (const w of ['蕪|かぶ', '帯|おび', '畑|はたけ', '腰|こし', '鼻|はな', '土|つち', '孫|まご']) assert.ok(k.includes(w), w); for (const w of ['かぶる', 'おびる', 'はたける', 'こす', 'ちる']) assert.ok(!k.some(x => x.startsWith(w + '|')), w);
  const s = await at('read-e2-suho'); assert.ok(s.includes('首輪|くびわ') && s.includes('鈴|すず'));
});
test('舊假名改成現代假名，不碰助詞', async () => {
  const j = await say('jigoku'), r = await say('ramune'); assert.equal(j[1], '堀川の大殿様のような方は、これまではもとより、後の世には恐らく二人とはいらっしゃいますまい。'); assert.match(j[5], /しこうていやようだいに比べるものもございますが、それはことわざにいう/); assert.match(r[5], /言われているが、そうじゃない。/); assert.match(r[1], /たまたまラムネに及んで、ラムネの玉がチョロチョロと/); assert.match(r[9], /話がうますぎる/);
});
test('全篇片假名的課文改成平假名', async () => { const a = await say('ame'), d = await say('denden'); assert.equal(a[2], '雪にも夏の暑さにもまけぬ'); assert.match(d[4], /うっかりして　いたけれど/); });
test('注音的舊假名和大寫的拗音促音', () => { for (const [b, r, to] of [['百鬼夜行', 'ひやつきやぎやう', 'ひゃっきやぎょう'], ['始皇帝', 'しくわうてい', 'しこうてい'], ['微恙', 'びやう', 'びよう'], ['現', 'あらは', 'あらわ'], ['良秀', 'よしひで', 'よしひで'], ['冊子', 'さつし', 'さっし'], ['取引', 'とりひき', 'とりひき']]) assert.equal(Y.ruby1(b, r), to); });
test('沒有注音的文字：人名靠對照表，只在詞的邊界換', async () => {
  const hint = new Map([['兵十', 'ひょうじゅう'], ['粒', 'つぶ']]); assert.equal(await Y.sayPlain('兵十は粒を見た。粒子ではない。', { hint }), 'ひょうじゅうはつぶを見た。粒子ではない。'); assert.equal(await Y.sayPlain('芥川龍之介は東京で生まれた。'), 'あくたがわりゅうのすけは東京で生まれた。'); assert.equal(await Y.sayPlain('三〜五の場面'), '三から五の場面'); assert.equal(await Y.sayPlain('つぐない　いわし→くり'), 'つぐない　いわし、くり');
});
test('古文：只有讀法不同的一截換成假名，助詞照原文寫', async () => {
  assert.equal(Y.kotenSay('{日々:ひび}{旅:たび}にして旅を{栖:すみか}とす。'.replace('旅を', '{旅:たび}を'), 'ひびたびにしてたびおすみかとす。'), 'ひび旅にして旅をすみかとす。'); assert.equal(Y.kotenSay('心をくるはせ、笠うち敷きて', 'こころおくるわせ、かさうちしきて'), 'こころおくるわせ、かさうちしきて');
  let n = 0, flat = 0; for (const m of book.units.filter(u => u.mode === 'koten')) { const u = JSON.parse(await readFile(new URL(`data/u-${m.y}.json`, ROOT))).find(x => x.id === m.id); for (const t of u.text) t.ja.forEach((l, i) => {
    const y = t.yomi[i], ja = Y.bareOf(l); if (!y || !ja.trim()) return; const o = Y.kotenSay(l, y), has = (s, re) => (s.match(re) || []).length, K = kanji(ja); assert.doesNotMatch(o, /[{}\ue000-\uf8ff]|undefined/, ja);
    assert.ok(has(o, /を/g) >= has(ja, /[一-龯々」]を/g), `助詞「を」寫成了「お」：${ja}　→　${o}`); assert.ok(has(o, /は/g) >= has(ja, /[一-龯々」]は(?=[、。　]|$)/g), `助詞「は」寫成了「わ」：${ja}　→　${o}`);
    if (K > 2 && ja.trim().length >= 14) { n++; if (!kanji(o)) flat++; } }); }
  assert.ok(n > 400 && flat / n < 0.08, `${n} 句之中有 ${flat} 句整句是假名`);
});
test('板書、発問照本文作者的注音，但不套用只屬於某一處的讀法', async () => {
  const hint = Y.ownWords(await docs('rashomon')); assert.equal(hint.get('盗人'), 'ぬすびと'); assert.equal(hint.get('饑死'), 'うえじに'); assert.equal(hint.get('己'), 'おれ'); assert.equal(hint.get('下'), undefined); assert.equal(await Y.sayPlain('饑死か盗人か、門の下で迷う。', { hint }), 'うえじにかぬすびとか、門の下で迷う。');
  assert.equal(await Y.sayPlain('「さうでなくて、そのやうな」と書いてある。'), '「そうでなくて、そのような」と書いてある。'); assert.equal(await Y.sayPlain('「ウツカリシテ　ヰタケレド」と「コンビニ」'), '「うっかりして　いたけれど」と「コンビニ」');
});
test('古文：改現代假名時不可改過頭，換成假名的詞照 yomi 的讀音', () => {
  for (const [ja, yomi, want] of [['{行来:ゆきき}にはかり{知:し}られぬ', 'ゆききにはかりしられぬ', 'ゆききにはかり知られぬ'], ['{思:おも}ふ{心:こころ}にはかられて', 'おもうこころにはかられて', '思う心にはかられて'], ['{継母:ままはは}などやうの', 'ままははなどような', 'ままはは'], ['{藤原:ふぢはら}のときざね', 'ふじわらのときざね', 'ふじわら'], ['{露:つゆ}たがはざりしよ', 'つゆたがわざりしよ', 'たがわざりし'], ['にはかに{風:かぜ}{吹:ふ}く', 'にわかにかぜふく', 'にわかに']]) assert.ok(Y.kotenSay(ja, yomi).includes(want), `${ja} → ${Y.kotenSay(ja, yomi)}`);
});
test('全部課文：句子不會整句變成假名，也不留下注音記號', async () => {
  let all = 0, kept = 0, flat = 0, lines = 0;
  for (const t of book.texts) { const D = await docs(t.id), hint = Y.ownOf(D); for (const d of D) for (const l of Y.linesOf(d, { hint })) { assert.doesNotMatch(l.say, /[{}\u0000-\u0008\ue000-\uf8ff]/, t.id); assert.ok(l.say.length, t.id + l.n); const n = kanji(l.plain), k = kanji(l.say); all += n; kept += k; lines++; if (n > 6 && k / n < 0.25) flat++; } }
  assert.ok(kept / all > 0.75, `漢字只留下 ${(kept / all * 100).toFixed(0)}%`); assert.ok(flat / lines < 0.004, `有 ${flat} 句幾乎全是假名`);
});
