import test from 'node:test';
import assert from 'node:assert/strict';
// js/oai.js 的「拉滿」：所有角色先用最強模型、升檔、加速通道，以及想得太久時降一檔重做。不連外。
const nil = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === 'then' ? undefined : nil, set: () => true, apply: () => nil, has: () => true });
const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }), ls = new Map([['kokugo16.cloud', 't'.repeat(43)]]);
for (const k of ['window', 'self', 'top']) set(k, globalThis); set('addEventListener', () => {}); set('dispatchEvent', () => {}); set('location', { hash: '', hostname: 'localhost', href: 'http://localhost/' });
set('localStorage', { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) }); set('sessionStorage', globalThis.localStorage);
set('document', { addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() {}, add() {}, remove() {} } }, documentElement: {}, hidden: false, createElement: () => nil });
let asked = [], reply = () => 'ok', clock = 0; const real = Date.now; Date.now = () => real() + clock;
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const stream = (type, why) => new Response(type ? `data: ${JSON.stringify({ type, response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'はい', annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 }, ...(why ? { incomplete_details: { reason: why } } : {}) } })}\n\n` : ': ping\n\n');
set('fetch', async (u, o = {}) => { if (!String(u).endsWith('/v1/respond')) return json(String(u).endsWith('/v1/models') ? ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'] : {}); const b = JSON.parse(o.body); asked.push(b); const r = await reply(b, asked.length); return r instanceof Response ? r : stream('response.completed'); });
const { respond } = await import('../../js/oai.js'), go = async (o, f = () => 0) => { asked = []; reply = f; return respond({ input: 'x', ...o }); }, eff = () => asked.map(b => b.reasoning.effort);

test('每個角色都用 6.3 Astra，強度升檔，走加速通道', async () => {
  for (const model of ['best', 'main', 'fast', 'tiny', 'ear']) { await go({ model, effort: 'medium' }); assert.equal(asked[0].model, 'gpt-6.3-astra'); assert.equal(asked[0].service_tier, 'fast'); }
  for (const [a, b, room] of [['low', 'high', 64000], ['medium', 'xhigh', 128000], ['high', 'max', 128000]]) { await go({ effort: a }); assert.deepEqual(eff(), [b]); assert.equal(asked[0].max_output_tokens, room); }
});
test('自我測試不升檔', async () => { await go({ task: 'selftest', effort: 'low', max: 4000 }); assert.deepEqual([eff()[0], asked[0].max_output_tokens, asked[0].service_tier], ['low', 4000, undefined]); });
test('想得太久被切斷：降一檔重做一次，不會無限重做', async () => {
  const r = await go({ effort: 'high' }, (b, n) => { if (n === 1) { clock += 590000; return stream(null); } }); assert.equal(r.text, 'はい'); assert.deepEqual(eff(), ['max', 'high']);
  await assert.rejects(go({ effort: 'high' }, () => { clock += 590000; return stream(null); }), { code: 'interrupted' }); assert.equal(asked.length, 2);
});
test('一開始就斷線不重做，免得重複收費', async () => { await assert.rejects(go({ effort: 'high' }, () => stream(null)), { code: 'interrupted' }); assert.equal(asked.length, 1); });
test('思考用盡輸出上限：降一檔重做一次', async () => { const r = await go({ effort: 'high' }, (b, n) => n === 1 ? stream('response.incomplete', 'max_output_tokens') : 0); assert.equal(r.cut, false); assert.deepEqual(eff(), ['max', 'high']); });
test('帳戶用不到加速通道：改用普通通道，之後不再要求', async () => {
  const f = b => b.service_tier ? json({ error: { code: 'bad_request', param: 'service_tier' } }, 400) : 0; await go({}, f); assert.deepEqual(asked.map(b => b.service_tier), ['fast', undefined]); await go({}, f); assert.equal(asked.length, 1);
});
test.after(() => { setTimeout(() => process.exit(process.exitCode), 200); }); // cloud.js 的輪詢計時器會令程序一直開着
