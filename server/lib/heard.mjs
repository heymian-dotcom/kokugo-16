// 比對「模型說自己讀了甚麼」和原文。朗讀模型偶然會加開場白、回答問題或漏一句，聲音本身聽不出錯，只有逐字稿看得到。
// 同一個字可以寫成漢字或假名，所以容忍這類差異；抓不到的是漢字讀錯音（逐字稿仍然寫同一個漢字）。

const OLD = '學学國国會会來来當当氣気體体對対發発與与餘余聲声戀恋變変邊辺處処數数點点圖図廣広惡悪應応歸帰舊旧擧挙驛駅圓円壓圧爲為榮栄衞衛價価畫画繪絵覺覚樂楽關関觀観顏顔經経輕軽藝芸劍剣嚴厳號号黑黒濟済雜雑殘残絲糸實実寫写壽寿收収從従澁渋獸獣敍叙燒焼條条狀状乘乗淨浄讓譲神神眞真盡尽靜静攝摂專専戰戦錢銭淺浅潛潜總総爭争莊荘裝装臟臓屬属續続墮堕帶帯滯滞臺台瀧滝擇択澤沢單単團団斷断晝昼鑄鋳廳庁聽聴鐵鉄轉転傳伝燈灯黨党盜盗讀読腦脳霸覇拜拝賣売麥麦晚晩祕秘濱浜甁瓶佛仏拂払竝並變変寶宝豐豊沒没每毎萬万滿満默黙譯訳藥薬譽誉搖揺樣様謠謡賴頼亂乱覽覧龍竜兩両獵猟綠緑壘塁勵励禮礼靈霊齡齢曆暦歷歴練練戾戻勞労樓楼灣湾云言';
const NEW = new Map(); { const c = [...OLD]; for (let i = 0; i < c.length; i += 2) NEW.set(c[i], c[i + 1]); }
const DIGIT = [...'〇一二三四五六七八九'];
/** 1920 → 千九百二十：原文寫數字、逐字稿寫漢字（或相反）都要當作一樣 */
function kanjiNumber(s) {
  s = s.replace(/^0+(?=\d)/, ''); if (s === '0') return '〇'; if (s.length > 16) return [...s].map(d => DIGIT[d]).join('');
  let out = '';
  for (let big = Math.ceil(s.length / 4) - 1; big >= 0; big--) {
    const part = s.slice(Math.max(0, s.length - big * 4 - 4), s.length - big * 4).padStart(4, '0'); if (part === '0000') continue;
    [...part].forEach((d, i) => { if (d !== '0') out += (d === '1' && i < 3 ? '' : DIGIT[d]) + ['千', '百', '十', ''][i]; }); out += ['', '万', '億', '兆'][big];
  }
  return out;
}
export function normal(s) {
  s = String(s).normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/%/g, 'ぱせんと');
  s = s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/[〇一二三四五六七八九]{2,}/g, r => (/〇|.{3}/.test(r) ? [...r].map(c => DIGIT.indexOf(c)).join('') : r)).replace(/\d+/g, kanjiNumber);
  s = s.replace(/([^\s])[々ゝヽ〻]/g, '$1$1').replace(/([かきくけこさしすせそたちつてとはひふへほ])[ゞヾ]/g, (_, c) => c + String.fromCharCode(c.charCodeAt(0) + 1));
  return [...s.replace(/[^\p{L}\p{N}]|ー/gu, '')].map(c => NEW.get(c) ?? SOUND[c] ?? c).join('');
}
const SOUND = { ゐ: 'い', ゑ: 'え', を: 'お', ぢ: 'じ', づ: 'ず' };
const kana = c => c >= 'ぁ' && c <= 'ゖ';
const PAST = new Set(['ふう', 'ひい', 'へえ', 'ほお', 'はわ', 'やよ', 'くか', 'まう', 'むん', 'つっ', 'やゃ', 'ゆゅ', 'よょ'].flatMap(p => [p, p[1] + p[0]])); // 歷史假名遣：思ふ／思う
const READ = [0, 0.05, 0.05, 0.1, 0.4, 1]; // 一個漢字對應幾個假名，愈長愈可疑
const ASK = /何|なに|なん|誰|だれ|どこ|何処|いつ|どう|なぜ|どれ|どちら|どの|どんな|いくつ|いくら/g;
const POLITE = /(です|ます|でした|ました|ません|ください|ですね|ですよ|だよ|だね|でしょう)$/;

/** 回傳 {ok, cost, limit}。cost 大約是「有幾個字不同」 */
export function compare(text, said) {
  const A = [...normal(text)], B = [...normal(said)], n = A.length, m = B.length, limit = n < 8 ? 0.9 : 1 + n / 40;
  if (!n || A.join('') === B.join('')) return { ok: n ? true : !m, cost: n ? 0 : m, limit };
  if (!m || m > n * 4 + 8 || n > m * 5 + 8) return { ok: false, cost: Math.abs(n - m), limit };
  // 整段沒有假名：多半是中文，逐字稿可能轉了簡體，字形不同不算大錯，但多讀少讀仍然要抓
  const swap = n >= 6 && !A.some(kana) ? 0.25 : 1;
  const gap = (S, i) => (!kana(S[i]) ? 2 : i > 0 && i < S.length - 1 && !kana(S[i - 1]) ? 0.5 : 1); // 漏一個漢字等於漏兩拍；送假名寫多寫少（行う／行なう）不算甚麼
  const pair = (a, b) => (a === b ? 0 : kana(a) !== kana(b) ? READ[1] : PAST.has(a + b) ? 0.25 : kana(a) ? 1 : swap);
  // 先用一般的編輯距離對齊（寫法不同也算一步），再沿着對齊結果評分。直接用評分來對齊的話，會把前後的漢字逐個挪位來「消化」多讀的假名
  const W = m + 1, D = new Float64Array((n + 1) * W).fill(Infinity), from = new Int32Array((n + 1) * W); D[0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const at = i * W + j, d = D[at]; if (d === Infinity) continue;
    const go = (a, b, c) => { const to = (i + a) * W + j + b; if (d + c < D[to]) { D[to] = d + c; from[to] = at; } };
    if (i < n) go(1, 0, 1); if (j < m) go(0, 1, 1);
    if (i < n && j < m) {
      const a = A[i], b = B[j]; go(1, 1, a === b ? 0 : PAST.has(a + b) ? 0.5 : 1);
      if (!kana(a) && kana(b)) for (let k = 2; k <= 5 && j + k <= m && kana(B[j + k - 1]); k++) go(1, k, 1 + k / 100);
      if (!kana(b) && kana(a)) for (let k = 2; k <= 5 && i + k <= n && kana(A[i + k - 1]); k++) go(k, 1, 1 + k / 100);
    }
  }
  let cost = 0; const steps = [], gaps = [];
  for (let at = n * W + m; at > 0; at = from[at]) {
    const i = Math.floor(from[at] / W), j = from[at] % W, di = Math.floor(at / W) - i, dj = at % W - j;
    const c = !dj ? gap(A, i) : !di ? gap(B, j) : di === dj ? pair(A[i], B[j]) : READ[Math.max(di, dj)]; steps.push(c); gaps.push(!di || !dj); cost += c;
  }
  // 長文容許的總數較多，所以另看局部：十步之內錯三個字，就是漏了或加了一截
  let run = 0, worst = 0; steps.forEach((c, i) => { run += c - (i >= 10 ? steps[i - 10] : 0); worst = Math.max(worst, run); });
  // 開頭的「はい」和結尾的「以上です」特別常見，長文的總數容不下它們
  const edge = list => { let c = 0; for (const i of list) { if (!gaps[i]) break; c += steps[i]; } return c; }, ends = Math.max(edge(steps.keys()), edge([...steps.keys()].reverse()));
  const a = A.join(''), b = B.join('');
  if (/か$/.test(a) && !/か$/.test(b)) cost += 2; // 問句的「か」不見了，多半是把問題答了
  if (/[?？]|か[。」]/.test(text + '。') && (b.match(ASK)?.length ?? 0) < (a.match(ASK)?.length ?? 0)) cost += 3;
  const tail = POLITE.exec(b); if (tail && !a.endsWith(tail[0]) && !a.endsWith(tail[0].slice(-1))) cost += 2;
  return { ok: cost <= limit && worst < 3 && ends < 1.5, cost: Math.round(cost * 100) / 100, limit, worst: Math.round(worst * 100) / 100 };
}
