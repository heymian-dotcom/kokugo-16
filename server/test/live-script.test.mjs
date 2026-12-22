import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
// 即時語音課的教案：全部課、五個課型逐一產生，檢查長度、內容和引文核對。不用瀏覽器。
const ROOT = new URL('../../', import.meta.url), json = f => JSON.parse(readFileSync(new URL(f, ROOT)));
globalThis.fetch = async f => ({ ok: true, json: async () => json(f) }); globalThis.location ??= { hash: '' };
const S = await import('../../js/live-script.js'), KINDS = readFileSync(new URL('js/karte-core.js', ROOT), 'utf8').match(/KINDS = \[([^\]]+)\]/)[1].split(',').map(x => x.trim().slice(1, -1));
const index = json('data/index.json'), full = Object.fromEntries(index.years.flatMap(y => json(`data/u-${y.id}.json`).map(u => [u.id, u])));
function plan(id, type, { part = 0, r = 0, ...o } = {}) {
  const m = index.units.find(x => x.id === id), u = m && { ...m, ...full[id] }, y = m && index.years.find(x => x.id === m.y), t = m?.mode === 'full' ? index.texts.find(x => x.id === m.text) : null, lines = u ? S.linesOf(u, t && json(`data/texts/${m.text}-${part}.json`)) : [];
  const p = { type, y: m?.y || '', g: y?.g || 13, yearName: y?.name || '', unit: u || null, lines, range: null, part: t?.parts.length > 1 ? t.parts[part][0] : '', step: u?.flow?.[0] || null, mins: S.TYPES[type].min, speed: 'mid', wait: 'mid', voice: 'harema', help: 'yue', call: '', topic: '', recent: '', karte: '', last: null, today: '十二月二十二日', kinds: KINDS, ...o };
  const L = !lines.length ? [] : type === 'ondoku' ? S.cutRanges(lines, 4500, 14) : S.cutRanges(lines, S.roomFor(p)); if (L.length > 1) p.range = L[r]; return Object.assign(p, { L });
}
test('每一課、每個課型的教案都在長度上限之內，沒有漏填的欄位', () => {
  let n = 0; for (const m of index.units) for (const type of Object.keys(S.TYPES)) {
    const last = m.mode === 'full' ? index.texts.find(t => t.id === m.text).parts.length - 1 : 0;
    for (const part of new Set([0, last])) {
      const p = plan(m.id, type, { part }); if (S.cannot(type, p.lines)) continue; const v = S.voiceScript(p), b = S.backScript(p); n++; // est 比實際的分詞高一點，所以低過 16,384 就穩妥
      assert.ok(S.est(v) < 15800, `${m.id} ${type} ${S.est(v)}`); assert.ok(S.est(b) < 31000, `${m.id} ${type} 裏方 ${S.est(b)}`); assert.doesNotMatch(v + b, /undefined|NaN|\[object|null/, `${m.id} ${type}`);
      if (p.lines.length && !(type === 'shimon' && m.mode === 'write')) { const L = p.range ? p.lines.slice(p.range.a, p.range.b + 1) : p.lines; const bare = x => x.replace(/（[ぁ-ゖァ-ヺー・　]+）/g, ''), end = bare(L.at(-1).t).slice(-6); assert.ok(bare(v).includes(end) || /略/.test(L.at(-1).t), `${m.id} ${type} 本文被切斷：${end}`); }
    }
  } assert.ok(n > 900);
});
test('分段：每一句恰好落在一段之內', () => { for (const [id, part] of [['h2-kokoro', 0], ['u2-shunkin', 1], ['j2-melos', 0]]) for (const type of ['jugyo', 'ondoku']) { const { L, lines } = plan(id, type, { part }); let k = 0; for (const r of L) { assert.equal(r.a, k); k = r.b + 1; } if (L.length) assert.equal(k, lines.length); } });
const Y = await import('../../js/yomi.js');
/** 和 live-class.js 的 readUp 一樣：換上朗讀用的讀法 */
const readUp = async (id, p, part = 0) => { await Y.yomiReady(); const t = index.texts.find(t => t.id === index.units.find(u => u.id === id).text), D = t.parts.map((_, i) => json(`data/texts/${t.id}-${i}.json`)); S.readBy(p.lines, new Map(Y.linesOf(D[part], { hint: Y.ownOf(D) }).map(l => [l.n, l.say]))); return p; };
test('音読的「読み」用朗讀的寫法：沒有「いちつ」，舊假名改成現代假名', async () => {
  for (const id of index.units.filter(u => ['jigoku', 'fugaku'].includes(u.text)).map(u => u.id)) { const p = await readUp(id, plan(id, 'ondoku')), v = S.voiceScript(p), Yo = v.match(/^読み：.*$/gm); assert.ok(Yo.length > 8); for (const l of [...Yo, ...S.backScript(p).match(/^読み：.*$/gm)]) assert.doesNotMatch(l, /いちつ|いちさい|やう[なにだで]|さうで|[ゐゑ]/, id); assert.match(v, /漢字のまま残っている語はふつうに読み/); }
  assert.match(S.voiceScript(plan('h2-fugaku', 'jugyo')), /現代の発音で読む/); assert.doesNotMatch(S.voiceScript(plan('e4-gon', 'jugyo')), /歴史的仮名遣いで書かれている/);
});
test('未讀完就不說穿：長篇寫明讀到第幾節，沒有原文的作品先問讀到哪裏，讀完了就不用守', () => {
  const k = S.voiceScript(plan('h2-kokoro', 'jugyo', { upto: { done: false, part: 4, n: 28 } })); assert.match(k, /第5節まで読んでいる（全28節）/); assert.match(k, /におわせることもしない/); assert.doesNotMatch(S.voiceScript(plan('h2-kokoro', 'jugyo', { upto: { done: true, part: 27, n: 28 } })), /読み終えた」と言うまで/);
  const h = S.voiceScript(plan('u3-haruki1', 'jugyo')); assert.match(h, /どこまで読んだかを一言で尋ねる/); assert.match(h, /一文でも言わない/); assert.doesNotMatch(h, /この作品について言ってよい範囲/);
});
test('面接的收結不是「国語の授業を終わります」，入試有入室一段', () => { for (const [id, end] of [['e4-gon', /これでテストを終わります/], ['j1-torokko', /以上で面接を終わります/], ['h1-rashomon', /以上で面接を終わります/], ['u4-koto', /本日の口頭試問は以上です/]]) { const v = S.voiceScript(plan(id, 'shimon')); assert.match(v, end); assert.doesNotMatch(v, /国語の授業を終わります/); assert.equal(/受験番号とお名前/.test(v), /^[jh]/.test(id)); } });
test('影低筆記：只用核對過的字形資料', () => { const s = S.PHOTO.system(plan('e4-gon', 'jugyo'), KINDS); assert.match(s, /直植置殖：日本/); assert.doesNotMatch(s, /「骨」|「角」|「化」/); });
test('引文要逐字存在，可以跨句；對不上就沒有', () => {
  const { lines } = plan('e4-gon', 'jugyo'); assert.ok(S.spot(lines, 'ごん、お前だったのか')); assert.ok(S.spot(lines, '「ごん、お前（まい）だったのか'.replace('（まい）', ''))); const two = S.spot(lines, 'ごんは、一人ぼっちの小狐で、しだの一ぱいしげった森の中に穴をほって住んでいました。そして、夜でも昼でも'); assert.equal(two.ns.length, 2); assert.equal(S.spot(lines, 'ごんは泣いていました。'), null); assert.equal(S.spot(lines, '。'), null);
});
test('口吻按學年，口試不給提示，沒有原文的課不會叫老師背誦', () => {
  assert.match(S.voiceScript(plan('e1-nezumi', 'jugyo')), /小学一年生の担任/); assert.match(S.voiceScript(plan('j1-torokko', 'jugyo')), /中学校の国語科/); assert.match(S.voiceScript(plan('h1-rashomon', 'jugyo')), /高等学校/); assert.match(S.voiceScript(plan('u1-yabu', 'jugyo')), /大学文学部/);
  const x = S.voiceScript(plan('h1-rashomon', 'shimon')); assert.match(x, /ヒントを出さない/); assert.doesNotMatch(x, /# 助ける/); const k = S.voiceScript(plan('u3-keigo', 'hanashiai')); assert.match(k, /本文は手もとにない/); assert.match(k, /犯人、仕掛け、結末は/); assert.doesNotMatch(S.voiceScript(plan('e4-gon', 'jugyo')), /犯人/);
  assert.match(S.voiceScript(plan('j1-taketori', 'ondoku')), /読み：いまわ むかし/);
});
test('session：工具全部是嚴格格式；只有聽得到聲音的模型才附錄音；重連時交上近段對話', () => {
  const p = plan('e4-gon', 'jugyo', { karte: '病歷\n<<<\n助詞\n>>>' }), a = S.sessionOf(p, { model: 'gpt-live-1.2', brain: 'gpt-6.3-astra' }); assert.equal(a.delegation.responses.include_input_audio, true); assert.equal(a.tools, undefined);
  for (const t of a.delegation.responses.tools) { assert.equal(t.strict, true); assert.deepEqual(t.parameters.required, Object.keys(t.parameters.properties)); assert.equal(t.parameters.additionalProperties, false); }
  assert.equal(S.sessionOf(p, { model: 'gpt-live-1.1', brain: 'gpt-6.2-sol' }).delegation.responses.include_input_audio, undefined);
  const past = Array.from({ length: 400 }, (_, i) => ({ me: i % 2 === 0, t: `第${i}回の発言です。`.repeat(8) })), b = S.sessionOf(p, { model: 'gpt-live-1.2', brain: 'gpt-6.3-astra', past, board: '【心情】後悔' }); assert.ok(b.input.length <= 128); assert.ok(b.input.reduce((n, m) => n + S.est(m.content[0].text), 0) < 8192); assert.ok(b.input.at(-2).content[0].text.includes('第399回')); assert.match(b.input.at(-1).content[0].text, /後悔/); for (const m of b.input) assert.equal(m.content[0].type, m.role === 'assistant' ? 'output_text' : 'input_text');
});
test('途中附加的指示每次不超過 500 tokens', () => { const p = plan('e4-gon', 'jugyo'); for (const [k, f] of Object.entries(S.CUE)) for (const type of Object.keys(S.TYPES)) { const [kind, t] = f({ ...p, type }, k === 'left' ? 5 : 'あ'.repeat(300)); assert.ok(['guide', 'tell', 'speak'].includes(kind)); for (const s of S.pieces(t)) assert.ok(S.est(s) <= 500, k); } const L = S.pieces('長い文です。'.repeat(400)); assert.ok(L.length > 3 && L.every(s => S.est(s) <= 500)); assert.equal(L.join(''), '長い文です。'.repeat(400)); });
test('報告核對：學生沒有說過的話不留', () => {
  const v = { sum: 'a', comment: 'b', good: [{ quote: '根拠は三行目です', why: 'x' }, { quote: '言っていない', why: 'x' }], fixes: [{ said: 'ごんを見えました', better: 'ごんが見えました', why: 'x', k: '助詞' }, { said: '老師說的話', better: 'z', why: 'x', k: '助詞' }, { said: 'ごんを見えました', better: 'ごんを、見えました。', why: '一樣', k: '助詞' }], words: [{ w: 'つぐない', r: 'つぐない', zh: '補償', why: '' }], next: { from: 'c', ja: 'd', redo: '', tasks: ['e', ''] } };
  const r = S.checkReport(v, [{ me: true, t: '根拠は三行目です。ごんを 見えました。' }, { me: false, t: '老師說的話' }], KINDS); assert.equal(r.good.length, 1); assert.equal(r.fixes.length, 2); assert.deepEqual(r.next.tasks, ['e']); assert.equal(r.words.length, 0); assert.equal(S.checkReport(v, [{ me: false, t: 'これは、ごんのつぐないです。' }], KINDS).words.length, 1); assert.equal(S.checkReport({ words: [{ w: '償う' }, { w: '羅生門' }] }, [], KINDS, [], '兵十に償いをした').words.length, 1); assert.doesNotThrow(() => S.checkReport({}, [], KINDS));
});
