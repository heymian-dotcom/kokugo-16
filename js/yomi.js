import { kanjiMap } from './dict.js';
import { diff, toHira, hasKanji, SEG, CHUNK, ENDS, split, plainOf as bareOf } from './jp.js';
import { tokenize } from './tok.js';
// 課文 → 交給朗讀模型的文字。
//
// 為甚麼不整句換成假名：模型靠漢字斷詞和決定高低音，全是假名的句子會讀得平板，而且「ははははなを」這類連在一起會斷錯。
// 所以只有不換就很可能讀錯的詞才換，規則依次是：
//   1 人名、地名、字典沒有的詞（課文檔裏沒有字典編號的多字詞；分詞結果標作固有名詞）→ 換
//   2 含有常用漢字表以外的字（傍、呟、蝋燭……）→ 換。這些詞現代日文本來就多數寫假名
//   3 熟字訓、當て字：讀音不能由各個字的音訓拼出來（流石、尋常〔よのつね〕、独逸〔ドイツ〕）→ 換；人人會讀的（今日、部屋、時計……）不換
//   4 多音詞：只在「作者注過讀音」時換（人気〔ひとけ〕、私〔わたくし〕、開〔あ〕く）。
//     自動注音的多音詞不換：分詞程式不看文意，每次都給同一個讀法，強行照讀反而會把模型本來讀得對的讀錯。
//     例外是自動注音和程式平日給的不同：那是由作者在別處的注音帶過來的，照樣換
//     編輯核對過的讀音（課文檔的 fix，例如 大身〔おおみ〕、三間〔さんげん〕）就是因為會讀錯才補上，一律換
//   5 其餘（作者為小學生逐字注音、但不會讀錯的）→ 留漢字
// 舊假名的課文（地獄変、富嶽百景……）先改成現代假名；文語文的古文課有 yomi 欄（現代發音），直接用它。
// 本站的注音寫法：{漢字:かな} 是作者注，{漢字;かな} 是自動注。

export { SEG, split, plainOf as bareOf } from './jp.js';
export const kanaOf = m => m.replace(SEG, '$3');
let KM = null;
export const isYomiReady = () => !!KM;
export const yomiReady = () => kanjiMap().then(m => { KM = m; memo.clear(); heads.clear(); });
const easy = c => (KM?.get(c)?.g ?? 9) <= 7; // 常用漢字

/** 人人會讀的熟字訓；換成假名反而奇怪 */
const PLAIN = new Set('今日きょう 明日あした 昨日きのう 今年ことし 今朝けさ 一人ひとり 二人ふたり 大人おとな 友達ともだち 部屋へや 時計とけい 眼鏡めがね 真面目まじめ 息子むすこ 景色けしき 果物くだもの 田舎いなか 風邪かぜ 母かあ 父とう 兄にい 姉ねえ 手伝てつだ 笑顔えがお 土産みやげ 二十歳はたち 梅雨つゆ 二日ふつか 三日みっか 四日よっか 五日いつか 六日むいか 七日なのか 八日ようか 九日ここのか 十日とおか 二十日はつか 上手じょうず 下手へた 仮名かな 博士はかせ 八百屋やおや 迷子まいご 相撲すもう 吹雪ふぶき 日本にっぽん 日本にほん 芝生しばふ 木綿もめん 清水しみず 行方ゆくえ 素人しろうと 叔父おじ 伯父おじ 叔母おば 伯母おば 真赤まっか 真白まっしろ 真青まっさお 浴衣ゆかた 七夕たなばた 尻尾しっぽ 砂利じゃり 白髪しらが 大和やまと 師走しわす 五月雨さみだれ 時雨しぐれ 老舗しにせ 雪崩なだれ 為替かわせ 乳母うば 海女あま 弥生やよい 数珠じゅず 太刀たち 名残なごり 若人わこうど'.split(' '));
/** 同一個寫法有幾個常見讀音的詞。作者注了音就照作者的 */
const MANY = new Set('先生 一日 人間 二人 一人 今日 明日 昨日 昨夜 今朝 主人 一度 二度 三度 身体 理由 女房 気味 一寸 他人 何処 夫婦 大分 一言 少女 故郷 変化 一方 大事 十分 前後 大人 一枚 去年 一向 顔色 宿直 何故 下手 上手 茶店 盗人 一時 正面 有様 如何 天下 何時 工夫 四方 仮令 足音 見物 幾度 丈夫 百姓 犠牲 左右 工場 仲間 太刀 大将 夜中 連中 永久 日々 食堂 手数 黄金 親子 気色 大臣 大声 落葉 真実 玩具 文字 手足 一目 適当 父母 手拭 商人 一夜 一間 男女 死人 武士 明白 手前 一行 人気 旅人 女性 墓地 利益 今年 流行 心地 夫人 地方 刺青 何人 草原 能力 昼間 御前 大勢 先方 便宜 戸口 夕日 博士 修業 頭巾 足跡 種々 現場 灰色 悪口 女子 天地 墓石 地金 住居 不便 青山 良人 目標 燈火 清水 毎朝 従妹 小刀 妻子 初夏 人数 五月 上衣 上着 黒人 翌朝 月日 所々 家中 合点 千万 前日 上下 黒髪 造作 老爺 終日 紫色 素人 空地 海辺 枯木 悪戯 後日 左手 小柄 宝物 人手 万歳 一足 一月 面目 誰彼 生地 洞穴 最中 所為 愛想 因縁 四人 何分 代々 人影 主従 一定 食物 銀杏 行方 白人 消息 河口 水車 気質 正気 市場 色紙 生物 目下 心中 大家 一途 仮名 外面 水面 白髪 紅葉 追従 風車 黒子 背後 入会 名代 国境 地主 寒気 細々 床上 末期 上方 下野 強力 評定 頭骨 遊山 音声 遺言 礼拝 建立 出生 身上 経緯 古今 金色 五分 七夕 小路 大路 神戸 八幡 別れ 家主 塩気 声色 夜半 彼方 此方 我家 吾家 生魚 川面 見得 内裏 祝言 重複 早急 続柄 固執 難波 上人 仏語 人事 分別 半月 一分 二十 二十日 三日 四季 後生 後世 能面 名主 本文 出来 気骨 工合 十八番 蒸気 大夫 太夫 町家 田畑 夜叉 木立 若衆 御身 御国 小人 大蛇 下界 作法 白粉 手練 手水 初日 風情 空言 空虚 水底 山上 山中 山下 里人 村人 花車 花弁 草木 真中 天降 羽根'.split(' '));
/** 分詞程式對多音詞平日給的讀音。自動注音和這裏不同，就是作者在別處注過 */
const USUAL = new Map('私わたし 家いえ 今日きょう 明日あす 昨日きのう 一日いちにち 人気にんき 眼め 女おんな 男おとこ 娘むすめ 他ほか 傍そば 後あと 間あいだ 室へや 床ゆか 夫おっと 妻つま 身体からだ 理由りゆう 昨夜さくや 少女しょうじょ 故郷こきょう 工場こうじょう 主人しゅじん 夜よる 朝あさ 声こえ 空そら 額ひたい 角かど 縁ふち 頬ほお 何時いつ 何処どこ 二人ふたり 一人ひとり 大人おとな 上手じょうず 下手へた 父母ふぼ 良人りょうじん 一寸ちょっと 誰だれ 何なに 君きみ 彼かれ 我われ 己おのれ 汝なんじ 友とも 術すべ 業わざ 主ぬし 頭あたま 面めん 表おもて 端はし 所ところ 処ところ 抱だ 描か 止と 開ひら 怒おこ 脅おど 避さ 汚よご 覆おお 被かぶ 拭ふ 結むす'.split(' ').map(x => { const k = x.match(/^[^ぁ-ゖ]+/)[0]; return [k, x.slice(k.length)]; }));

/** 讀音沒有疑問的地名 */
const PLACES = new Set('日本 東京 京都 大阪 奈良 神戸 名古屋 横浜 札幌 仙台 広島 長崎 福岡 沖縄 北海道 東北 関東 関西 九州 四国 本州 江戸 香港 中国 台湾 韓国 英国 米国'.split(' '));
/** 本站課程出現的作家、古人：分詞詞典沒有或者會讀錯 */
export const PEOPLE = new Map('中島敦なかじまあつし 原民喜はらたみき 坂口安吾さかぐちあんご 堀辰雄ほりたつお 夏目漱石なつめそうせき 漱石そうせき 太宰治だざいおさむ 太宰だざい 宮沢賢治みやざわけんじ 賢治けんじ 小川未明おがわみめい 山本周五郎やまもとしゅうごろう 新美南吉にいみなんきち 南吉なんきち 梶井基次郎かじいもとじろう 森鴎外もりおうがい 鴎外おうがい 森鷗外もりおうがい 楠山正雄くすやままさお 横光利一よこみつりいち 江戸川乱歩えどがわらんぽ 乱歩らんぽ 芥川龍之介あくたがわりゅうのすけ 芥川あくたがわ 葉山嘉樹はやまよしき 谷崎潤一郎たにざきじゅんいちろう 谷崎たにざき 鈴木三重吉すずきみえきち 魯迅ろじん 三好達治みよしたつじ 与謝野晶子よさのあきこ 石川啄木いしかわたくぼく 正岡子規まさおかしき 中原中也なかはらちゅうや 高村光太郎たかむらこうたろう 中川李枝子なかがわりえこ 丸山眞男まるやままさお 井上ひさしいのうえひさし 今西祐行いまにしすけゆき 野口雨情のぐちうじょう 兼好法師けんこうほうし 司馬遷しばせん 向田邦子むこうだくにこ 多和田葉子たわだようこ 村上春樹むらかみはるき 大塚勇三おおつかゆうぞう 孔子こうし 孟浩然もうこうねん 杜甫とほ 李白りはく 宮部みゆきみやべみゆき 小川洋子おがわようこ 島崎藤村しまざきとうそん 川端康成かわばたやすなり 志賀直哉しがなおや 斎藤隆介さいとうりゅうすけ 柳宗元りゅうそうげん 東野圭吾ひがしのけいご 松尾芭蕉まつおばしょう 芭蕉ばしょう 与謝蕪村よさぶそん 蕪村ぶそん 小林一茶こばやしいっさ 一茶いっさ 椋鳩十むくはとじゅう 橘曙覧たちばなのあけみ 高浜虚子たかはまきょし 種田山頭火たねださんとうか 清少納言せいしょうなごん 白居易はくきょい 陶淵明とうえんめい 立松和平たてまつわへい 紀貫之きのつらゆき 紫式部むらさきしきぶ 菅原孝標女すがわらのたかすえのむすめ 萩原朔太郎はぎわらさくたろう 室生犀星むろうさいせい 韓非子かんぴし 高畑勲たかはたいさお 鴨長明かものちょうめい 黒澤明くろさわあきら'.split(' ').map(x => { const k = x.match(/^.*[一-龯](?=[ぁ-ゖ]+$)/)[0]; return [k, x.slice(k.length)]; }).map(([k, r]) => /^(井上|宮部)$/.test(k) ? [k + { 井上: 'ひさし', 宮部: 'みゆき' }[k], r.slice(3)] : [k, r]));
// —— 讀音能不能由各個字的音訓拼出來 ——
const VOICE = { か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ', た: 'だ', ち: 'ぢじ', つ: 'づず', て: 'で', と: 'ど', は: 'ばぱ', ひ: 'びぴ', ふ: 'ぶぷ', へ: 'べぺ', ほ: 'ぼぽ' }, IROW = { く: 'き', ぐ: 'ぎ', う: 'い', す: 'し', つ: 'ち', ぬ: 'に', ぶ: 'び', む: 'み', る: 'り' };
const heads = new Map();
/** 一個字可能的讀音（平假名），連用形名詞（取引〔とりひき〕）也算 */
function readings(c) {
  let L = heads.get(c); if (L) return L; const k = KM?.get(c), S = new Set(); if (!k) return []; const strip = x => toHira(x.replace(/[（）]/g, ''));
  for (const x of k.on) S.add(strip(x));
  for (const x of k.kun) { const [a, b = ''] = strip(x).split('-'); S.add(a); if (b) { S.add(a + b); if (IROW[b.at(-1)]) S.add(a + b.slice(0, -1) + IROW[b.at(-1)]); if (b.at(-1) === 'る') S.add(a + b.slice(0, -1)); } }
  L = [...S].filter(Boolean).sort((a, b) => b.length - a.length); heads.set(c, L); return L;
}
const memo = new Map();
export function made(b, r) {
  const key = b + '|' + r; if (memo.has(key)) return memo.get(key); if (!KM) return false; /* 漢字表未載入時判斷不到，不可以記下來，否則之後一直當作「拼不出」 */ const C = [...b], h = toHira(r).replace(/ー/g, '');
  const go = (i, at) => {
    if (i === C.length) return at === h.length; const c = C[i] === '々' ? C[i - 1] : C[i] === 'ヶ' || C[i] === 'ケ' ? 'が' : C[i]; if (!c) return false;
    if (!hasKanji(c) || c === 'が') return h.startsWith(toHira(c), at) && go(i + 1, at + 1);
    for (const x of readings(c)) {
      const seen = h.slice(at, at + x.length); if (seen.length < x.length) continue; let ok = seen === x;
      if (!ok && (at > 0) && (VOICE[x[0]] || '').includes(seen[0]) && seen.slice(1) === x.slice(1)) ok = true; // 連濁
      if (!ok && x.length > 1 && i < C.length - 1 && seen.at(-1) === 'っ' && 'つくちきう'.includes(x.at(-1)) && seen.slice(0, -1) === x.slice(0, -1)) ok = true; // 促音化
      if (!ok && at > 0 && x.length > 1 && i < C.length - 1 && seen.at(-1) === 'っ' && 'つくちき'.includes(x.at(-1)) && (VOICE[x[0]] || '').includes(seen[0]) && seen.slice(1, -1) === x.slice(1, -1)) ok = true;
      if (ok && go(i + 1, at + x.length)) return true;
    } return false;
  };
  const v = go(0, 0); if (memo.size > 20000) memo.clear(); memo.set(key, v); return v;
}

// —— 舊假名 → 現代假名 ——
const DAKU = { か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ', た: 'だ', ち: 'ぢ', つ: 'づ', て: 'で', と: 'ど', は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ' }, CLEAR = Object.fromEntries(Object.entries(DAKU).map(([a, b]) => [b, a]));
const by = map => c => { const h = toHira(c), v = map[h]; return !v ? c : h === c ? v : String.fromCharCode(v.charCodeAt(0) + 0x60); }, voiced = by(DAKU), clear = by(CLEAR);
/** 踊り字：あゝ、たゞ、などゝ（などと）、いろ／＼ */
export const odori = s => s.replace(/([^\s、。「」]{1,8})[／〳](″)?[＼〵]/g, (_, a, d) => { const A = [...a], n = A.length, kana = c => /[ぁ-ヿ]/.test(c); let k = 1; if (n > 1) k = kana(A[n - 1]) ? n > 2 && kana(A[n - 2]) && /[ゃゅょャュョっッー]/.test(A[n - 2] + A[n - 1]) ? 3 : 2 : /[一二三四五六七八九十]/.test(A[n - 2]) ? 2 : 1; const t = A.slice(-k); return a + (d ? voiced(t[0]) : t[0]) + t.slice(1).join(''); }).replace(/([ぁ-ヿ])[ゝヽ]/g, (_, c) => c + clear(c)).replace(/([ぁ-ヿ])[ゞヾ]/g, (_, c) => c + voiced(c)).replace(/([一-龯])〻/g, '$1$1');
/** 整節是不是舊假名：看「やう」「ゐる」「言ふ」「買ひて」這些現代文不會出現的寫法 */
export const isHist = s => { const t = bareOf(s), n = (t.match(/[ゐゑ]|やう(?=[なにだで])|[せで]せう|だらう|[一-龯]ふ(?=[、。」とがるべもよか])|[一-龯]ひ(?=[てしぬつ出])|[思言云]ひ|つて[ゐい]/g) || []).length; return n > 2 && n / t.length > 0.0012; };
const HA = '言思云会逢遇買習笑払使歌願失違追縫酔迷誓漂補養拾狂競従誘救襲装償奪伺雇洗疑問食吸吐舞結祝呪嫌慕敬扱沿添負背賄賜給争向慰合叶逢衰'; // ハ行四段動詞常用的字：後面的は・ひ・ふ・へ・ほ是詞尾
const HE = '考伝数訴変換替代与加教抱抑押終迎答応備供添支仕鍛捕捉蓄違整控構耐堪衰冷唱称携据飢震従調揃拵聳携誂萎貯'; // ハ行下二段：後面的へ一定是え
const HIST = [
  [/らつしや/g, 'らっしゃ'], [/おつしや/g, 'おっしゃ'], [/ぎよつと/g, 'ぎょっと'], [/はひ(?=[つっるりら])/g, 'はい'], [/けふ/g, 'きょう'], [/きのふ/g, 'きのう'], [/てふ/g, 'ちょう'], [/でせう/g, 'でしょう'], [/せう/g, 'しょう'], [/ぜう/g, 'じょう'], [/れう/g, 'りょう'], [/めう/g, 'みょう'], [/ねう/g, 'にょう'],
  [/([しじちぢきぎひびりみに])やう/g, '$1ょう'], [/([しじちきにり])う(?!り)/g, (m, c, at, s) => /[あかさたなはまやらわがざだば]/.test(s[at - 1] || '') && c === 'り' ? m : c + 'ゅう'],
  [/やうやう/g, 'ようよう'], [/やう/g, 'よう'], [/さう/g, 'そう'], [/かう/g, 'こう'], [/がう/g, 'ごう'], [/だらう/g, 'だろう'], [/らう/g, 'ろう'], [/たう/g, 'とう'], [/まう/g, 'もう'], [/はう/g, 'ほう'], [/ばう/g, 'ぼう'], [/なう/g, 'のう'], [/だう/g, 'どう'], [/わう/g, 'おう'],
  [/いふ/g, 'いう'], [/(じ|ち|ぢ)や(?=な|あ|、|。|」|ん|い|と)/g, '$1ゃ'], [/ちよ(?=つと|いと|こん)/g, 'ちょ'], [/しよ(?=う|つ|に)/g, 'しょ'],
  [/([^か]|[なわつむあか]か)つ(?=[たて])/g, '$1っ'], [/かつた/g, 'かった'], [/つ(?=[ぱぴぷぺぽ])/g, 'っ'], [/ツ(?=[パピプペポ])/g, 'ッ'], [/(や|も|ず|き|さ|じ|ぢ|ほ|そ|は|ふ|ざ|すう|どう|ちょ|ひよ|ひょ)つと/g, '$1っと'], [/(す|う|し|が|ぽ)つ(か[りとけ])/g, '$1っ$2'], [/(び|ゆ|そ|ぽ|じ|む|ひ)つ(く[りと])/g, '$1っ$2'], [/はつき/g, 'はっき'], [/(さ|ぽ)つき/g, '$1っき'], [/いつし[よょ]/g, 'いっしょ'], [/(ぎ|ど|び|ま)つし/g, '$1っし'], [/あつけ/g, 'あっけ'],
  [/ゐ/g, 'い'], [/ゑ/g, 'え'], [/ヰ/g, 'イ'], [/ヱ/g, 'エ'], [/ヂ/g, 'ジ'],
  [/あは(?=れ|て|せ|ひ|い)/g, 'あわ'], [/いは(?=ゆ|ば|れ|く|う)/g, 'いわ'], [/かは(?=い|り|る|っ|つ|ら)/g, 'かわ'], [/まは(?=り|る|っ|つ|し|す)/g, 'まわ'], [/さは(?=り|が|る)/g, 'さわ'], [/こは(?=い|く|れ|し|す|が)/g, 'こわ'], [/すは(?=る|り|っ|つ)/g, 'すわ'], [/つたは/g, 'つたわ'], [/くは(?=え|へ|し|せ)/g, 'くわ'], [/にはか/g, 'にわか'], [/には(?=とり)/g, 'にわ'], [/([らたかまそさどとよ])は(?=れ[るてたま、。])/g, '$1わ'],
  [/つひ/g, 'つい'], [/ちひさ/g, 'ちいさ'], [/しまひ/g, 'しまい'], [/くらひ/g, 'くらい'], [/たがひ/g, 'たがい'], [/ちがひ/g, 'ちがい'], [/もらひ/g, 'もらい'], [/いひ/g, 'いい'], [/あひ/g, 'あい'], [/おもひ/g, 'おもい'], [/ならひ/g, 'ならい'], [/ひろひ/g, 'ひろい'], [/たぐひ/g, 'たぐい'], [/さい[はわ]ひ/g, 'さいわい'], [/ふるひ/g, 'ふるい'], [/ねがひ/g, 'ねがい'],
  [/まふ/g, 'まう'], [/らふ/g, 'らう'], [/かふ/g, 'かう'], [/がふ/g, 'がう'], [/たふ/g, 'とう'], [/おもふ/g, 'おもう'], [/ゆふ/g, 'ゆう'],
  [/まへ/g, 'まえ'], [/うへ/g, 'うえ'], [/さへ/g, 'さえ'], [/たとへ/g, 'たとえ'], [/すへ/g, 'すえ'], [/こたへ/g, 'こたえ'], [/(か|つか|つた|むか|かか|ふ|ふる|おさ|おぼ|そ)へ(?=[なるてたらよればつ])/g, '$1え'], [/いへ(?=ば|ど|る|な)/g, 'いえ'], [/おもへ/g, 'おもえ'], [/ゆへ/g, 'ゆえ'], [/とらへ/g, 'とらえ'],
  [/なほ/g, 'なお'], [/かほ/g, 'かお'], [/とほ/g, 'とお'], [/おほ/g, 'おお'], [/こほり/g, 'こおり'], [/しほ/g, 'しお'], [/にほひ/g, 'におい'], [/にほ/g, 'にお'], [/いきほひ/g, 'いきおい'], [/ほのほ/g, 'ほのお'],
  [new RegExp(`([${HA}])は(?=[なぬずれせねば])`, 'g'), '$1わ'], [/([現表顕変代替伝加関備教終賜携交合])は(?=[れるらりつっせ])/g, '$1わ'], [new RegExp(`([${HA}])ひ`, 'g'), '$1い'], [new RegExp(`([${HA}])へ(?=[ばどるてたりらな])`, 'g'), '$1え'], [new RegExp(`([${HE}])へ`, 'g'), '$1え'], [/([一-龯々])ふ(?!ゆ|か[くい])/g, '$1う'], [/([一-龯])ひ(?=[しつてけぬにぞたな])/g, '$1い'], [/あふ(?=[がてのとか、。])/g, 'あう'], [/ずまひ/g, 'ずまい'],
  [/をかし/g, 'おかし'], [/をさな/g, 'おさな'], [/をしへ/g, 'おしえ'], [/をしえ/g, 'おしえ'], [/をり(?=[、。まし])/g, 'おり'], [/([てで])をる/g, '$1おる'], [/をつと/g, 'おっと'], [/あを/g, 'あお'],
  [/([てけせらなさ見])む(?=[、。」とかも]|$)/g, '$1ん'],
  [/([^ちはな]|^)ぢ/g, '$1じ'], [/はぢ/g, 'はじ'], [/まづ/g, 'まず'], [/先づ/g, '先ず'], [/いたづら/g, 'いたずら'], [/はづ/g, 'はず'], [/いづ/g, 'いず'], [/わづ/g, 'わず'], [/づつ/g, 'ずつ'], [/めづら/g, 'めずら'], [/しづ/g, 'しず'], [/みづ/g, 'みず'], [/よろづ/g, 'よろず'],
];
/** 舊假名改成現代假名。只改讀音會不同的地方；分不清是助詞還是詞尾的（歌は）不改 */
export const modernKana = s => HIST.reduce((t, [a, b]) => t.replace(a, b), s);
const flat = s => toHira(s).replace(/[ぁぃぅぇぉっゃゅょゎ]/g, c => String.fromCharCode(c.charCodeAt(0) + 1)); // 小字變大字
// 注音裏的舊假名，逐處試換，哪一種能由各字的音訓拼出來就是哪一種
const OLD = [['くわう', 'こう'], ['ぐわう', 'ごう'], ['くわ', 'か'], ['ぐわ', 'が'], ['けふ', 'きょう'], ['てふ', 'ちょう'], ['せふ', 'しょう'], ['れふ', 'りょう'], ['せう', 'しょう'], ['ぜう', 'じょう'], ['てう', 'ちょう'], ['でう', 'じょう'], ['けう', 'きょう'], ['げう', 'ぎょう'], ['れう', 'りょう'], ['めう', 'みょう'], ['へう', 'ひょう'], ['べう', 'びょう'], ['ねう', 'にょう'], ['えう', 'よう'],
  ...[...'きしちにひみりぎじぢびぴ'].flatMap(c => [[c + 'やう', c + 'ょう'], [c + 'う', c + 'ゅう'], [c + 'や', c + 'ゃ'], [c + 'ゆ', c + 'ゅ'], [c + 'よ', c + 'ょ']]), ['ぢやう', 'じょう'], ['ぢ', 'じ'], ['づ', 'ず'],
  ...[...'かさたなはまやらわがざだば'].flatMap((c, i) => [[c + 'う', 'こそとのほもよろおごぞどぼ'[i] + 'う'], [c + 'ふ', 'こそとのほもよろおごぞどぼ'[i] + 'う']]), ['つ', 'っ'], ['ゐ', 'い'], ['ゑ', 'え'], ['を', 'お'], ['は', 'わ'], ['ひ', 'い'], ['ふ', 'う'], ['へ', 'え'], ['ほ', 'お'], ['む', 'ん']];
/** 作者的注音可能是舊假名，又把「きゃ」「っ」印成大字：しくわうてい → しこうてい、きやしや → きゃしゃ */
export function ruby1(b, r, lemma = '', hist = true) {
  r = odori(r); if (/[ァ-ヶ]/.test(r)) return r; if (made(b, r)) { const y = r.replace(/つ(?=[かきくけこさしすせそたちつてとぱぴぷぺぽ])/g, 'っ'); return hist && y !== r && made(b, y) ? y : r; } const seen = new Set([r]); let L = [r];
  for (let round = 0; round < 5; round++) { // 由少改到多
    const N = []; for (const x of L) for (const [o, n] of OLD) for (let i = x.indexOf(o); i >= 0; i = x.indexOf(o, i + 1)) { if (!i && o.length === 1 && 'つはひふへほ'.includes(o)) continue; const y = x.slice(0, i) + n + x.slice(i + o.length); if (!seen.has(y)) { seen.add(y); if (made(b, y)) return y; N.push(y); } }
    L = N.slice(0, 160); if (!L.length) break;
  }
  if (lemma && [r, modernKana(r)].some(x => flat(x) === flat(lemma))) return lemma; if (!hist) return r;
  const m = modernKana(r).replace(/[ゐゑを]/g, c => ({ ゐ: 'い', ゑ: 'え', を: 'お' })[c]), ha = c => 'わいうえお'['はひふへほ'.indexOf(c)]; return [...b].length > 1 ? m.replace(/^(..+)([はひふへほ])$/, (_, x, c) => x + ha(c)) : m.replace(/(?!^)[はひふへほ]/g, ha); // 訓讀的詞中 は行 → わ行。多字的詞可能是複合詞（良秀 よしひで），只改詞尾
}

// —— 逐個詞決定 ——
const NUM = /^[〇一二三四五六七八九十百千万億0-9０-９]/;
const TAILS = { う: 'わいうえおっ', く: 'かきくけこいっ', ぐ: 'がぎぐげごい', す: 'さしすせそ', つ: 'たちつてとっ', ぬ: 'なにぬねのん', ぶ: 'ばびぶべぼん', む: 'まみむめもん', る: 'らりるれろっ' };
/** 單字詞：這個寫法（連後面的送假名）在常用漢字表有沒有另一個同類的訓讀。開く〔あく／ひらく〕、床〔とこ／ゆか〕 */
function forked(b, h, after) {
  const k = [...b].length === 1 && KM?.get(b); if (!k) return false; const verb = new Set(), noun = new Set(), kana = after.match(/^[ぁ-ゖ]*/)[0];
  for (const x of k.kun) { const [a, o = ''] = toHira(x.replace(/[（）]/g, '')).split('-'), st = o.slice(0, -1); if (!o) noun.add(a); else if (kana && (st ? kana.startsWith(st) : kana === o[0] || TAILS[o]?.includes(kana[0]) || o === 'い' && /^[いくかけさ]/.test(kana))) verb.add(a); }
  const S = verb.has(h) ? verb : noun; return S.size > (S.has(h) ? 1 : 0);
}
/** 這個注音要不要換成假名。own：作者注；name：字典沒有的詞；near：[前一字, 後面的文字] */
export function needKana(b, r, { own, name, after = '', hint } = {}) {
  if (!hasKanji(b) || PLAIN.has(b + r) || PLACES.has(b)) return false; const h = toHira(r), C = [...b].filter(hasKanji), ok = made(b, r), odd = C.some(c => c !== '々' && !easy(c));
  if (hint?.has(b + '|' + h)) own = true;
  if (!own && !ok && b[0] === '御' && C.length > 1) return false; // 自動注音在「御」字頭的詞常常斷錯
  if (odd) return true;
  if (name && C.length > 1 && !NUM.test(b)) return true;
  if (!ok) return true;
  if (own) { if (MANY.has(b) || forked(b, h, after)) return true; }
  else { const u = USUAL.get(b); if (u && u !== h && !(C.length === 1 && [...VOICE[u[0]] || ''].some(v => v + u.slice(1) === h)) && after.search(/^[ぁ-ゖ]/) < 0) return true; }
  return false;
}
/** 換了之後會和前後的假名連成同一個音而斷錯詞（母は → ははは），而且漢字本來就會讀，就不換 */
const clump = (r, prev, next, ok) => ok && (next === r.at(-1) || prev === r[0]);
/**
 * tokens：課文檔一段的 p[2]（字串或 [寫法, 字典編號]）。v：課文檔的 v（編號 → 詞條）；hist：舊假名；hint：作者注過的「漢字|かな」；fix：編輯核對過、一定要照讀的「漢字|かな」。
 * → 交給朗讀模型的文字；pieces：改為傳回 [[文字, 讀音, 是不是留了漢字]…]
 */
export function sayTokens(tokens, { v = {}, hist = false, hint, fix, pieces = false } = {}) {
  const whole = tokens.map(t => typeof t === 'string' ? t : t[0]).join(''), swap = []; let out = '', at = 0; const now = s => s.replace(/[\ue000-\uf8ff]/g, '');
  for (const t of tokens) {
    const m = typeof t === 'string' ? t : t[0], id = typeof t === 'string' ? null : t[1], lemma = id && v[id]?.[1] || ''; let i = 0;
    for (const x of m.matchAll(SEG)) {
      out += m.slice(i, x.index); i = x.index + x[0].length; const own = x[2] === ':', b = x[1], r = ruby1(b, x[3], lemma, hist), after = bareOf(whole.slice(at + i)).slice(0, 8), prev = now(out).at(-1) || '';
      const need = fix?.has(b + '|' + toHira(r)) || needKana(b, r, { own, name: id == null, after, hint }) && !clump(r, prev, after[0], made(b, r) && [...b].every(easy)); if (need || pieces) { out += String.fromCharCode(0xe000 + swap.length % 6000); swap.push([b, r, need]); } out += b; // 先留着漢字：改舊假名時要看前面是甚麼字
    }
    out += m.slice(i); at += m.length;
  }
  out = odori(out); if (hist) out = modernKana(out);
  if (pieces) return out.split(/(?=[\ue000-\uf8ff])/).flatMap(x => { const w = x.charCodeAt(0) >= 0xe000 && swap[x.charCodeAt(0) - 0xe000]; return w ? [[w[2] ? w[1] : w[0], w[1], !w[2]], [x.slice(1 + w[0].length)]] : [[x]]; });
  return tidy(out.split(/(?=[\ue000-\uf8ff])/).map((x, i) => { const w = swap[x.charCodeAt(0) - 0xe000]; return w && x.charCodeAt(0) >= 0xe000 ? w[1] + x.slice(1 + w[0].length) : x; }).join(''));
}
/** 課文裏的人名地名：沒有字典編號的多字詞 → Map(漢字 → 假名)，給沒有注音的板書、発問、廣播稿用 */
export function namesFrom(docs) {
  const H = new Map(), N = /^[〇一二三四五六七八九十百千万]/; for (const d of docs) for (const p of d.p) if (p && p[0] !== 't' && p[0] !== 'i') for (const t of p[2]) if (typeof t === 'string') for (const x of t.matchAll(SEG)) if ([...x[1]].length > 1 && !/[ァ-ヶ]/.test(x[1]) && !(N.test(x[1]) && [...x[1]].filter(c => N.test(c)).length >= [...x[1]].length - 1)) H.set(x[1], toHira(x[3])); return H;
}
/** 朗讀文字的收尾：去掉不讀的符號，長破折號和箭嘴變停頓，三〜五讀作三から五 */
const tidy = s => s.replace(/([一-龯々0-9０-９）」])\s*[〜～]\s*(?=[一-龯0-9０-９「（])/g, '$1から').replace(/[〜～]/g, 'ー').replace(/\s*[＝=→⇒⇔▼▲●○■□◆◇★☆※]+\s*/g, '、').replace(/ーー+/g, 'ー').replace(/［[^］]*］|〔|〕/g, '').replace(/[―─—]{2,}/g, '、').replace(/(^|[「『（、。！？])、+/g, '$1').replace(/^[\s　、]+/, '').replace(/[\s　]+$/, '');

const same = s => toHira(s).replace(/[^ぁ-ゖ]/g, '').replace(/[はへをぢづ]/g, c => ({ は: 'わ', へ: 'え', を: 'お', ぢ: 'じ', づ: 'ず' })[c]);
/**
 * 現代化之後仍然寫成「は」「へ」的，是助詞還是詞的一部分（くるはせ、おはす、さすらへ）。p：前面的字，n：後面的字，kj：緊接在漢字的詞之後
 * 後面接否定、使役、被動的詞尾，就是動詞；認不出的當作助詞
 */
const INNER = { は: (p, n) => /[ぁ-ゖ]$/.test(p) && (/^(?:[ずぬでばじ]|ざ[りるれ]|せ[てたらさぬず給、。]|す[るれべ、。]|し[きくけまうゅてたつむ、。]|れ[てぬたずけむんば給、。]|[むん](?:[とかも、。」]|こと)|ま[しほ])/.test(n) || /い$/.test(p) && /^(?:く|けな)/.test(n) || /[おかや]$/.test(p) && /^[らりるれ]/.test(n)), へ: (p, n, kj) => kj ? /(?:たま|そうら|さぶら)$/.test(p) || /^[ばどてたりるずざけむん]/.test(n) : /[ぁ-ゖ]$/.test(p) && !/(?:こ|なた|ちら|もと|かた|ほど|うち|そと|うえ|まえ|ひと|くに|さと|の|に|と|で|まで|は)$/.test(p) };
/**
 * 古文一行。全部假名的 yomi 讀起來平板，助詞又寫成「お」「わ」，模型斷不了詞。所以以「改成現代假名、留下好讀的漢字」的一版做底，
 * 逐個音和 yomi 對齊：讀音一樣的照留，只有讀得不同的一截才換成 yomi 的假名；助詞照原文寫「は」「へ」「を」。兩邊差得太遠才整句用 yomi。
 */
export function kotenSay(ja, yomi) {
  if (!yomi) return sayTokens([ja], { hist: true }); const Y = [...toHira(yomi).replace(/[^ぁ-ゖー]/g, '').replace(/ー/g, '')], U = []; // U：{o 要寫的字, r 讀音}，漢字一詞一格，假名一字一格
  for (const [t, r] of sayTokens([ja], { hist: true, pieces: true })) if (r !== undefined) U.push({ o: t, r: toHira(r).replace(/[^ぁ-ゖ]/g, '') }); else for (const c of t) { const h = toHira(c); U.push({ o: c, r: /[ぁ-ゖ]/.test(h) ? h : '', k: true }); }
  const R = U.flatMap((u, i) => [...u.r].map(() => i)), one = L => L.map(c => same(c) || c).join(''), first = new Map(), last = new Map(), bad = new Set(); let i = 0, j = 0, hit = 0;
  for (const d of diff(one(U.flatMap(u => [...u.r])), one(Y))) for (const _ of d.s) {
    if (d.t === '=') { const u = R[i++]; if (!first.has(u)) first.set(u, j); last.set(u, ++j); hit++; } else if (d.t === '-') bad.add(R[i++]); else { const u = R[i - 1], v = R[i]; if (u === v && u !== undefined) bad.add(u); else if (u !== undefined && (bad.has(u) || v === undefined)) bad.add(u); else bad.add(v), first.set(v, first.has(v) ? first.get(v) : j); j++; }
  }
  if (hit < Y.length * 0.5 || U.some(u => !u.r && hasKanji(u.o))) return yomi; // 差得太遠，或者有漢字沒有注音，對不齊
  const gaps = new Set(); { let k = 0; for (const c of toHira(yomi)) if (/[ぁ-ゖ]/.test(c)) k++; else if (/\s/.test(c)) gaps.add(k); } // yomi 的分かち書き：前後都是假名時照樣空開，才斷得到詞
  let o = '', at = 0; const put = (x, from) => { o += (gaps.has(from) && /[ぁ-ゖ]$/.test(o) && /^[ぁ-ゖ]/.test(x) ? ' ' : '') + x; }; // at：yomi 用到第幾個音
  for (let n = 0; n < U.length; n++) {
    const u = U[n]; if (!u.r) { o += u.o; continue; }
    if (bad.has(n)) { let e = n; while (bad.has(e + 1)) e++; let k = e + 1; while (k < U.length && !(U[k].r && first.has(k) && !bad.has(k))) k++; const to = k < U.length ? first.get(k) : Y.length; put(Y.slice(at, to).join(''), at); at = to; n = e; continue; } // 相連的幾個都不同，就由前一個對得上的音，換到下一個對得上的音
    const y = Y[at], from = at; at = last.get(n); if (!u.k) { put(/[^ぁ-ゖ]/.test(u.o) ? u.o : Y.slice(from, at).join(''), from); continue; } // 換成假名的詞照 yomi（ひとへばかま → ひとえばかま）
    if (u.o === 'わ' && y === 'は' || u.o === 'え' && y === 'へ') { put(y, from); continue; } // 改現代假名時改過了頭：「行来に・はかり」不是「にわか」
    const p = o.slice(-3), q = U.slice(n + 1, n + 4).map(x => x.o).join(''), inside = 'はへ'.includes(u.o) && 'わえ'.includes(y) && INNER[u.o](p, q, n > 0 && !U[n - 1].k) || u.o === 'を' && !/[ぁ-ゖァ-ヶ一-龯々」』]$/.test(p); put(inside ? y : u.o, from);
  } return tidy(o);
}

/**
 * 作者注過的讀音 → Map(漢字 → 假名)，給板書、発問用：盗人〔ぬすびと〕、饑死〔うえじに〕、己〔おれ〕。
 * 不收：同一篇有兩種讀法的；不換也讀得對的；後面有送假名的（是動詞的一半）；單一個常用字而用普通讀法的（下〔さが〕り，板書的「門の下」就不是這樣讀）
 */
export function ownWords(docs) {
  const M = new Map(), out = new Set(); for (const d of docs) for (const p of d.p) if (p && p[0] !== 't' && p[0] !== 'i') { const m = p[2].map(t => typeof t === 'string' ? t : t[0]).join(''); for (const x of m.matchAll(SEG)) if (x[2] === ':') { const b = x[1], r = toHira(ruby1(b, x[3])), next = m[x.index + x[0].length] || ''; if (M.has(b) && M.get(b) !== r || [...b].length < 2 && (/[ぁ-ゖ]/.test(next) && !/[はがをにのでともへやか]/.test(next) || easy(b) && made(b, r))) out.add(b); M.set(b, r); } }
  for (const [b, r] of M) if (out.has(b) || !needKana(b, r, { own: true })) M.delete(b); return M;
}
/** 「」裏引用的舊文章：舊假名改成現代假名，通篇片假名（雨ニモマケズ）改成平假名 */
const OLDJA = /[ゐゑヰヱ]|[やさ]う(?=[なにだでいしか])|だらう|せう|けふ|てふ|[一-龯]ふ(?=[、。とがるべもよか]|$)|[思言云]ひ|つて[ゐい]|[なあ思言行云]つ[たて]/, KATA = /[ヰヱヲ]|シテ|デス|マス|ナイ|ケレ|タリ|ニモ|ハ[\s　、。]/;
const quoted = s => s.replace(/「([^「」]+)」/g, (m, x) => { const k = !/[ぁ-ゖー]/.test(x) && (x.match(/[ァ-ヶ]/g) || []).length > 5 && KATA.test(x), y = k ? toHira(x) : x; return k || OLDJA.test(y) ? `「${modernKana(odori(y))}」` : m; });

/** 沒有注音的文字（板書、発問、講義例句、廣播稿）：先分詞再照同一套規則。hint：Map 漢字 → 讀音，優先 */
export async function sayPlain(text, { hint } = {}) {
  await yomiReady(); hint = new Map([...PEOPLE, ...(hint || [])]); let s = String(text ?? ''); if (/\{[^{}:;]+[:;][^{}]+\}/.test(s)) s = bareOf(s); s = quoted(s);
  const T = await tokenize(odori(s)), long = Math.max(...[...hint.keys()].map(k => k.length)); let out = '';
  for (let n = 0; n < T.length; n++) {
    const t = T[n]; let k = n, w = '', hit = 0; while (k < T.length && w.length < long) { w += T[k++].s; if (hint.has(w) && hasKanji(w)) hit = k; } // 只在詞的邊界對上才換，否則「粒」會換掉「粒子」的一半
    if (hit) { out += hint.get(T.slice(n, hit).map(x => x.s).join('')); n = hit - 1; continue; }
    if (!t.r || !hasKanji(t.s)) { out += t.s; continue; }
    const [a, b, r, z] = split(t.s, t.r); out += a + (needKana(b, r, { name: t.p === 'N', after: z + (T[n + 1]?.s || '') }) && !clump(r, out.at(-1), T[n + 1]?.s[0], false) ? r : b) + z;
  }
  return tidy(out);
}

// —— 課文檔 → 逐句 ——
/** 作者注過的讀音：同一篇之後出現同一寫法也照讀 */
export const ownOf = (docs, S = new Set()) => { for (const d of docs) for (const p of d.p) if (p && p[0] !== 't' && p[0] !== 'i') for (const t of p[2]) for (const x of (typeof t === 'string' ? t : t[0]).matchAll(SEG)) if (x[2] === ':') S.add(x[1] + '|' + toHira(ruby1(x[1], x[3]))); return S; };
/**
 * texts/*.json 的一節 → [{n, toks, plain, kana, say, head}]，n 和閱讀頁的 data-l 相同。
 * 沒有可讀的字（只有符號）的句子不列出。
 */
export function linesOf(d, { hist, hint } = {}) {
  let all = d.p.map(p => p && p[0] !== 't' && p[0] !== 'i' ? p[2].map(t => typeof t === 'string' ? t : t[0]).join('') : '').join(''); const plain = bareOf(all), kata = (plain.match(/[ァ-ヶ]/g) || []).length > 12 * (plain.match(/[ぁ-ゖ]/g) || []).length + 20; // 全篇片假名（雨ニモマケズ）：改成平假名，語調才自然
  const hira = s => kata ? toHira(s) : s; if (kata) all = toHira(all); hist ??= kata || isHist(all); const fix = d.fix && new Set(d.fix), by = []; let n = 0, para = 0; const add = (t, head) => { (by[n] ||= { n, para, toks: [], head }).toks.push(t); };
  for (const p of d.p) {
    if (!p || p[0] === 't' || p[0] === 'i') continue; const head = p[0] === 'h';
    for (const t of p[2]) if (typeof t === 'string') for (const c of t.match(CHUNK) || [t]) { add(c, head); if (ENDS.test(c)) n++; } else add(t, head);
    n++; para++;
  }
  return by.filter(Boolean).map(l => {
    const m = l.toks.map(t => typeof t === 'string' ? t : t[0]).join(''), read = hira(m), T = kata ? l.toks.map(t => typeof t === 'string' ? hira(t) : [hira(t[0]), t[1]]) : l.toks;
    return { ...l, plain: bareOf(m).trim(), kana: toHira(hist ? modernKana(odori(read)).replace(SEG, (_, b, k, r) => ruby1(b, r)) : kanaOf(odori(read))).trim(), say: sayTokens(T, { v: d.v, hist, hint, fix }) };
  }).filter(l => /[ぁ-ヿ一-龯々A-Za-z0-9０-９]/.test(l.plain));
}
