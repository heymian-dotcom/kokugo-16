import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildRequest, claudeFail, plainSchema, toMessages } from '../lib/claude.mjs';
import { loadConfig } from '../lib/config.mjs';
import { claudeCost } from '../lib/prices.mjs';
import { boot, events, wait } from './kit.mjs';

let k; before(async () => { k = await boot(); await k.setup(); }); after(() => k.close());
const post = (b, o = {}) => k.raw('/v1/claude', { method: 'POST', body: JSON.stringify(b), headers: { 'Content-Type': 'application/json' }, ...o });
const run = async b => { const r = await post(b), t = await r.text(); return { r, ev: r.status === 200 ? events(t) : [], err: r.status === 200 ? null : JSON.parse(t).error, t }; };
const sent = () => k.ai.log.filter(x => x.path === '/v1/messages').at(-1).body, spent = async () => (await k.api('GET', '/v1/usage'))[1];
const SCHEMA = { type: 'object', properties: { score: { type: 'integer', minimum: 0, maximum: 20 }, items: { type: 'array', maxItems: 3, items: { type: 'object', properties: { quote: { type: 'string', maxLength: 9 } } } } } };

test('送出的請求：opus 5.6、max、思考開着、備援開着，不夾帶不收的參數', async () => {
  const u0 = (await spent()).usd, { ev } = await run({ task: 'talk', system: '你是老師。', context: '今日。', input: '「月」は何と読む？' }), b = sent(), end = ev.at(-1);
  assert.equal(b.model, 'claude-opus-5-6'); assert.equal(b.output_config.effort, 'max'); assert.equal(b.max_tokens, 128000); assert.deepEqual(b.thinking, { type: 'adaptive' }); assert.equal(b.fallbacks, 'default'); assert.equal(b.system[0].cache_control.type, 'ephemeral'); assert.equal(b.system[1].text, '今日。');
  assert.equal(end.type, 'response.completed'); const text = end.response.output.find(x => x.type === 'message').content[0].text; assert.match(text, /Claude 測試回覆/); assert.equal(ev.filter(e => e.type === 'response.output_text.delta').map(e => e.delta).join(''), text);
  const u = await spent(); assert.ok(u.usd > u0); assert.ok(u.models['claude-opus-5-6'] > 0); assert.ok(end.response.usage.output_tokens > 60);
});
test('結構化輸出：上限改寫在說明，結果是 JSON', async () => {
  const { ev } = await run({ input: '評分', schema: SCHEMA }), s = sent().output_config.format.schema; assert.equal(s.properties.score.maximum, undefined); assert.match(s.properties.score.description, /0 至 20/); assert.deepEqual(s.required, ['score', 'items']); assert.equal(s.properties.items.items.additionalProperties, false);
  assert.ok(Number.isInteger(JSON.parse(ev.at(-1).response.output.find(x => x.type === 'message').content[0].text).score));
});
test('格式對不上：重做一次；仍然不對就報錯，兩次都記帳', async () => {
  const n = k.ai.log.length, a = await run({ input: '甲 MOCK:cschema', schema: SCHEMA }); assert.equal(a.ev.at(-1).type, 'response.completed'); assert.equal(k.ai.log.slice(n).filter(x => x.path === '/v1/messages').length, 2);
  const b = await run({ input: '乙 MOCK:cschemas', schema: SCHEMA }); assert.equal(b.ev.at(-1).code, 'bad_output');
});
test('工具往返：思考原封不動送回去；改動過就會被拒', async () => {
  const tools = [{ type: 'function', name: 'lookup', description: '查字典', parameters: { type: 'object', properties: { word: { type: 'string' } } } }], q = [{ role: 'user', content: '查 MOCK:ctool' }], a = await run({ input: q, tools }); assert.equal(sent().tools[0].strict, true);
  const out = a.ev.at(-1).response.output, call = out.find(x => x.type === 'function_call'); assert.equal(call.name, 'lookup'); assert.equal(out[0].type, 'claude'); const next = [...q, ...out, { type: 'function_call_output', call_id: call.call_id, output: '{"r":"つき"}' }];
  const b = await run({ input: next, tools }); assert.equal(b.ev.at(-1).type, 'response.completed'); assert.deepEqual(sent().messages.map(m => m.role), ['user', 'assistant', 'user']); assert.equal(sent().messages[1].content.filter(x => x.type === 'tool_use').length, 1);
  const again = [...next, ...b.ev.at(-1).response.output, { role: 'user', content: '更正' }]; assert.equal((await run({ input: again, tools, last: true })).ev.at(-1).type, 'response.completed'); assert.equal(sent().tool_choice.type, 'none');
  next[1] = { type: 'claude', content: next[1].content.map(x => (x.type === 'thinking' ? { ...x, signature: 'z' } : x)) }; const c = await run({ input: next, tools }); assert.equal(c.r.status, 400); assert.equal(c.err.code, 'bad_request');
});
test('網上搜尋：引用連位置；停一停會自動接着做', async () => {
  const a = await run({ input: '文化庁 MOCK:csearch', tools: [{ type: 'web_search' }] }), m = a.ev.at(-1).response.output.find(x => x.type === 'message').content[0]; assert.equal(m.annotations[0].url, 'https://www.bunka.go.jp/'); assert.equal(m.annotations[0].end_index, m.text.length); assert.ok(a.ev.some(e => e.item?.type === 'web_search_call'));
  const b = await run({ input: '研究 MOCK:cpause', tools: [{ type: 'web_search' }] }); assert.equal(b.ev.at(-1).type, 'response.completed');
});
test('相片：data URL 變成 base64 圖；網址不收', async () => {
  await run({ input: [{ role: 'user', content: [{ type: 'input_text', text: '讀' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/4AAQ', detail: 'original' }] }] }); assert.deepEqual(sent().messages[0].content[1].source, { type: 'base64', media_type: 'image/jpeg', data: '/9j/4AAQ' });
  assert.equal((await run({ input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://x.test/a.jpg' }] }] })).err.code, 'bad_request');
});
test('串流前的錯誤逐種分清，並標明是哪一家；原文不外洩', async () => {
  for (const [w, code] of [['cquota', 'upstream_quota'], ['ckey', 'upstream_key'], ['cmodel', 'upstream_model'], ['cregion', 'upstream_region'], ['cbusy', 'upstream_busy'], ['cretain', 'upstream_model'], ['cbad', 'bad_request']]) { const { err, t } = await run({ input: 'MOCK:' + w }); assert.equal(err?.code, code, w); assert.equal(err.by, 'claude'); assert.ok(!/user text|balance is too low/.test(t)); }
});
test('拒答、太長、串流中途出錯', async () => {
  assert.equal((await run({ input: 'MOCK:crefuse' })).ev.at(-1).response.output.find(x => x.type === 'message').content[0].type, 'refusal'); assert.equal((await run({ input: 'MOCK:climit' })).ev.at(-1).type, 'response.incomplete'); const e = (await run({ input: 'MOCK:cerror' })).ev.at(-1); assert.equal(e.type, 'error'); assert.equal(e.code, 'upstream_busy');
});
test('按了取消：上游中止，用量照估算記帳，預留放開', async () => {
  const u0 = (await spent()).usd, n = k.ai.aborted, ac = new AbortController(), r = await post({ input: '長 MOCK:cslow' }, { signal: ac.signal }), rd = r.body.getReader(); await rd.read(); await wait(200); ac.abort(); await rd.read().catch(() => {}); await wait(400);
  assert.equal(k.ai.aborted, n + 1); assert.ok((await spent()).usd > u0); const u = await k.store.get('usage/' + (await spent()).month); assert.deepEqual(u.holds, {});
});
test('壞的參數和未登入', async () => {
  for (const b of [{}, { input: '' }, { input: [] }, { input: 'x', effort: 'ultra' }, { input: 'x', tools: [{ type: 'mcp' }] }, { input: [{ role: 'assistant', content: 'x' }] }, { input: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] }, { input: [{ type: 'claude', content: [{ type: 'container_upload' }] }] }, { input: 'x', schema: 'y' }, { input: 'x', task: 'A B' }]) assert.equal((await run(b)).err?.code, 'bad_request', JSON.stringify(b));
  assert.equal((await post({ input: 'x' }, { token: '' })).status, 401);
});
test('到了每月上限就不送出', async () => { const [, u] = await k.api('GET', '/v1/usage'); await k.api('PUT', '/v1/limit', JSON.stringify({ usd: 1 })); const n = k.ai.log.length; assert.equal((await run({ input: 'x' })).err.code, 'budget'); assert.equal(k.ai.log.length, n); await k.store.tx(async t => t.set('meta/limit', { usd: u.cap, at: Date.now() })); });
test('沒有設金鑰：清單上沒有它，直接叫也不會連出去；日誌沒有金鑰', async () => {
  assert.ok((await k.api('GET', '/v1/models'))[1].includes('claude-opus-5-6')); await k.restart(undefined, { ANTHROPIC_API_KEY: '' }); assert.ok(!(await k.api('GET', '/v1/models'))[1].includes('claude-opus-5-6')); const { err } = await run({ input: 'x' }); assert.equal(err.upstream, 'none'); assert.ok(!JSON.stringify(k.logs).includes('SECRETKEY'));
});
test('正式環境不准改上游網址', () => assert.throws(() => loadConfig({ STORE: 'firestore', SERVER_SECRET: 'x'.repeat(40), ORIGIN: 'https://a.test', RP_ID: 'a.test', OPENAI_API_KEY: 'k', ANTHROPIC_BASE: 'https://evil.test' }), /ANTHROPIC_BASE/));
test('純函數：價錢、合併、schema', () => {
  assert.equal(claudeCost({ model: 'claude-opus-5-6', usage: { input_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6, output_tokens: 1e6 } }), 4 + 0.2 + 5 + 20);
  assert.equal(claudeCost({ model: 'claude-opus-4-8', usage: { input_tokens: 9, output_tokens: 9, iterations: [{ type: 'message', model: 'claude-opus-5-6', input_tokens: 1e6, output_tokens: 0 }, { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 1e6, output_tokens: 1e6 }] } }), 4 + 5 + 25);
  assert.equal(toMessages([{ role: 'user', content: 'a' }, { role: 'user', content: [{ type: 'input_text', text: 'b' }] }]).length, 1); assert.deepEqual(plainSchema({ type: ['string', 'null'], enum: ['a', null] }), { type: ['string', 'null'], enum: ['a', null] });
  assert.equal(buildRequest({ input: 'x', max: 5 }).max_tokens, 1024); assert.equal(claudeFail(new Error('x')).code, 'upstream_error');
});
