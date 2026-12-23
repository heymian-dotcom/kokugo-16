import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { day } from '../lib/util.mjs';
import { boot, events, ORIGIN, wait } from './kit.mjs';

const code = r => r[1]?.error?.code; let k;
before(async () => { k = await boot({ pingMs: 80 }); await k.setup(); }); after(() => k.close());
const ask = (text, o = {}) => ({ model: 'gpt-6.2-sol', task: 'test', input: [{ role: 'user', content: text }], ...o });
const usage = async () => (await k.api('GET', '/v1/usage'))[1];
const sse = async (b, o) => { const r = await k.raw('/v1/respond', { method: 'POST', body: b, ...o }); return [r, r.headers.get('content-type')?.includes('event-stream') ? events(await r.text()) : await r.json()]; };

describe('respond', () => {
  test('原樣轉發 SSE，強制 store:false，刪去不認得的欄位，並且記帳', async () => {
    const u0 = await usage(), [r, ev] = await sse(ask('こんにちは', { store: true, background: true, previous_response_id: 'resp_x', safety_identifier: 'me', metadata: { a: 'b' } })); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /^text\/event-stream/); assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(ev.at(-1).type, 'response.completed'); assert.deepEqual(ev.map(e => e.sequence_number), ev.map((_, i) => i)); assert.match(ev.filter(e => e.type === 'response.output_text.delta').map(e => e.delta).join(''), /こんにちは/);
    const sent = k.ai.log.at(-1).body; assert.equal(sent.store, false); assert.equal(sent.stream, true); assert.match(sent.safety_identifier, /^[0-9a-f]{40}$/); for (const x of ['background', 'previous_response_id', 'task']) assert.ok(!(x in sent), x); assert.deepEqual(sent.metadata, { a: 'b' }); assert.deepEqual(sent.stream_options, { include_obfuscation: false });
    const got = ev.at(-1).response.usage, want = (got.input_tokens * 2 + got.output_tokens * 10) / 1e6, u = await usage(); assert.ok(Math.abs(u.usd - u0.usd - want) < 2e-6); assert.ok(u.tasks.test > 0 && u.models['gpt-6.2-sol'] > 0 && u.days[day(Date.now())] > 0);
  });
  test('按 schema 得到 JSON；工具往返；網上搜尋的引用', async () => {
    const schema = { type: 'object', properties: { quote: { type: 'string' }, score: { type: 'integer', minimum: 0, maximum: 10 }, tags: { type: 'array', items: { type: 'string', enum: ['助詞', '活用'] } }, note: { type: ['string', 'null'] } }, required: ['quote', 'score', 'tags', 'note'], additionalProperties: false };
    let [, ev] = await sse(ask('雨が降っている。', { text: { format: { type: 'json_schema', name: 't', strict: true, schema } } })); const v = JSON.parse(ev.find(e => e.type === 'response.output_text.done').text); assert.equal(v.quote, '雨が降っている。'); assert.equal(v.score, 7); assert.deepEqual(v.tags, ['助詞', '活用']);
    const tools = [{ type: 'function', name: 'lookup', strict: true, parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false } }]; [, ev] = await sse(ask('MOCK:tool', { tools })); const call = ev.find(e => e.type === 'response.output_item.done' && e.item.type === 'function_call').item; assert.equal(call.name, 'lookup');
    [, ev] = await sse(ask('', { tools, input: [{ role: 'user', content: 'MOCK:tool' }, ...ev.at(-1).response.output, { type: 'function_call_output', call_id: call.call_id, output: '{}' }] })); assert.ok(ev.some(e => e.type === 'response.output_text.done'));
    [, ev] = await sse(ask('最近の話題', { tools: [{ type: 'web_search' }] })); assert.ok(ev.some(e => e.type === 'response.output_text.annotation.added'));
  });
  test('模型和工具白名單、壞的參數', async () => {
    for (const b of [ask('x', { model: 'gpt-4o' }), ask('x', { model: 'gpt-6.2-sol\n' }), ask('x', { model: undefined }), ask('x', { model: 'gpt-live-1.2' }), ask('x', { tools: [{ type: 'code_interpreter' }] }), ask('x', { tools: [{ type: 'mcp', server_url: 'https://x' }] }), ask('x', { tools: 'a' }), ask('x', { task: 'A b' }), ask('x', { input: [] }), ask('x', { reasoning: { experimental: { persistent: {} } } }), [1], '{']) assert.equal(code([0, (await sse(b))[1]]), 'bad_request', JSON.stringify(b));
    for (const model of ['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna']) assert.equal((await sse(ask('x', { model })))[0].status, 200, model);
  });
  test('input 的項目不可夾帶白名單以外的工具，也不可藉此改成長時間思考', async () => {
    const mcp = { type: 'mcp', server_label: 'x', server_url: 'http://169.254.169.254/' }, fn = { type: 'function', name: 'lookup', strict: true, parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } }, say = { role: 'user', content: 'x' }, n = k.ai.log.length;
    const evil = [{ type: 'additional_tools', role: 'developer', tools: [mcp] }, { type: 'additional_tools', role: 'developer', tools: [fn, { type: 'code_interpreter' }] }, { type: 'additional_tools', role: 'developer', tools: mcp }, { type: 'configuration_update', tools: [mcp] }, { type: 'configuration_update', reasoning: { experimental: { persistent: { deadline: '24h' } } } }, { type: 'tool_search_output', call_id: 'c', tools: [mcp] }, { type: 'mcp_approval_response', approval_request_id: 'a', approve: true }, { type: 'mcp_list_tools', tools: [] }, { type: 'item_reference', id: 'x' }, { ...say, tools: [mcp] }, 'x', null, [mcp]];
    for (const x of evil) { const [r, v] = await sse(ask('', { tools: [{ type: 'web_search' }], input: [say, x] })); assert.equal(code([0, v]), 'bad_request', JSON.stringify(x)); assert.equal(v.error.param, 'input'); assert.equal(r.status, 400); } assert.equal(k.ai.log.length, n, '沒有一個送到上游');
    const good = [{ role: 'developer', content: 'a' }, { type: 'message', ...say }, { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'e' }, { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'x' } }, { type: 'compaction', encrypted_content: 'e' }, { type: 'configuration_update', reasoning: { effort: 'high' } }, { type: 'additional_tools', role: 'developer', tools: [fn] }, say]; assert.equal((await sse(ask('', { input: good })))[0].status, 200); assert.deepEqual(k.ai.log.at(-1).body.input, good, '合用的原樣送出');
  });
  test('串流開始前的錯誤，逐種分清', async () => {
    const want = { quota: ['upstream_quota', 502], spend: ['upstream_quota', 502], busy: ['upstream_busy', 503], overload: ['upstream_busy', 503], region: ['upstream_region', 502], key: ['upstream_key', 502], scope: ['upstream_key', 502], model: ['upstream_model', 502], verify: ['upstream_verify', 502], blocked: ['upstream_refused', 502], param: ['bad_request', 400], error: ['upstream_error', 502] }, u0 = await usage();
    for (const [w, [c, st]] of Object.entries(want)) { const [r, v] = await sse(ask('MOCK:' + w)); assert.equal(v.error.code, c, w); assert.equal(r.status, st, w); assert.doesNotMatch(JSON.stringify(v), /sk-|SECRET|user text/, '不可夾帶上游原文'); if (w === 'busy') assert.equal(v.error.retry, 3); if (w === 'overload') { assert.equal(v.error.retry, 7); assert.equal(r.headers.get('retry-after'), '7'); } if (w === 'model') assert.equal(v.error.model, 'gpt-6.2-sol'); if (w === 'param') assert.equal(v.error.param, 'temperature'); }
    assert.equal((await usage()).usd, u0.usd, '沒有開始就不收費'); assert.deepEqual((await k.store.get('usage/' + u0.month)).holds, {});
  });
  test('串流中的失敗：事件照轉發；中途斷線補一個 error 事件', async () => {
    assert.equal((await sse(ask('MOCK:failed')))[1].at(-1).type, 'response.failed'); assert.equal((await sse(ask('MOCK:errorevent')))[1].at(-1).type, 'error'); const u0 = await usage(), inc = (await sse(ask('MOCK:incomplete', { max_output_tokens: 1000 })))[1]; assert.equal(inc.at(-1).type, 'response.incomplete'); assert.ok((await usage()).usd - u0.usd >= 0.01 - 1e-6, '被截斷而沒有 usage 的，按上限記帳');
    const cut = (await sse(ask('MOCK:cut')))[1]; assert.equal(cut.at(-1).type, 'error'); assert.equal(cut.at(-1).code, 'stream_cut'); assert.ok((await sse(ask('MOCK:refusal')))[1].some(e => e.type === 'response.refusal.done'));
  });
  test('長時間沒有輸出時插入註解行，不影響事件', async () => { k.ai.think = 400; const r = await k.raw('/v1/respond', { method: 'POST', body: ask('MOCK:think') }), t = await r.text(); assert.match(t, /\n\n: ping\n\n/); assert.equal(events(t).at(-1).type, 'response.completed'); });
  test('客戶端斷線就中止上游，已輸出的部分仍然記帳', async () => {
    const u0 = await usage(), n = k.ai.aborted, ac = new AbortController(), r = await k.raw('/v1/respond', { method: 'POST', body: ask('MOCK:slow ' + 'あ'.repeat(60)), signal: ac.signal }), rd = r.body.getReader(); await rd.read(); await wait(300); ac.abort(); await rd.read().catch(() => {});
    for (let i = 0; i < 40 && k.ai.aborted === n; i++) await wait(25); assert.equal(k.ai.aborted, n + 1); assert.equal(k.ai.active, 0);
    for (let i = 0; i < 80 && (await usage()).usd <= u0.usd; i++) await wait(25); // 記帳在斷線之後才做，機器忙時不止幾十毫秒
    assert.ok((await usage()).usd > u0.usd); assert.deepEqual((await k.store.get('usage/' + u0.month)).holds, {});
  });
  test('太大的 body', async () => { const r = await k.api('POST', '/v1/respond', JSON.stringify(ask('x'.repeat(33 * 1024 * 1024)))); assert.equal(code(r), 'too_large'); assert.equal(r[0], 413); });
  test('分段送來、沒有長度的 body 也限大小', async () => {
    const r = await new Promise((ok, no) => { const q = request(k.url + '/v1/data', { method: 'POST', headers: { Origin: ORIGIN, Authorization: 'Bearer ' + k.token } }, res => { let s = ''; res.on('data', d => { s += d; }).on('end', () => ok([res.statusCode, JSON.parse(s)])); }); q.on('error', no); const b = Buffer.alloc(1024 * 1024, 32); for (let i = 0; i < 11; i++) q.write(b); q.end(); }); assert.equal(code(r), 'too_large');
  });
});

describe('朗讀', () => {
  const speak = (text, o) => k.api('POST', '/v1/speak', { text, ...o }), wsCalls = () => k.ai.log.filter(l => l.path.startsWith('/v1/realtime')), http = () => k.ai.log.filter(l => l.path === '/v1/chat/completions');
  test('預設用 realtime，最高強度，輸出單聲道 160k mp3，第二次由快取回覆', async () => {
    const n = wsCalls().length, [st, v] = await speak('吾輩は猫である。名前はまだ無い。'); assert.equal(st, 200, JSON.stringify(v)); assert.match(v.id, /^[a-f0-9]{40}$/); assert.equal(v.said, '吾輩は猫である。名前はまだ無い。'); assert.ok(Math.abs(v.ms - 16 * 110) < 5);
    const m = await k.raw('/v1/media/' + v.id), b = Buffer.from(await m.arrayBuffer()); assert.equal(m.headers.get('content-type'), 'audio/mpeg'); assert.equal(m.headers.get('cache-control'), 'private, max-age=31536000, immutable'); assert.match(m.headers.get('vary'), /Authorization/, '登出後不可以由瀏覽器快取取回'); assert.match(m.headers.get('vary'), /Origin/);
    const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', '-'], { input: b })); assert.equal(p.streams[0].codec_name, 'mp3'); assert.equal(p.streams[0].channels, 1); assert.equal(p.streams[0].bit_rate, '160000'); assert.ok(Math.abs(b.length / 20000 - v.ms / 1000) < 0.15);
    const w = wsCalls().at(-1); assert.equal(w.path, '/v1/realtime?model=gpt-realtime-2.1'); assert.equal(w.body[0].session.audio.output.format.rate, 24000); assert.equal(w.body[0].session.reasoning.effort, 'xhigh'); assert.equal(w.body[1].response.conversation, 'none'); assert.deepEqual((await speak('吾輩は猫である。名前はまだ無い。'))[1], v); assert.equal(wsCalls().length, n + 1);
    const f = (await speak('吾輩は猫である。名前はまだ無い。', { fresh: true }))[0]; assert.equal(f, 200); assert.equal(wsCalls().length, n + 2); assert.notEqual((await speak('吾輩は猫である。名前はまだ無い。', { voice: 'cedar', style: '静かに' }))[1].error, 1); assert.match(wsCalls().at(-1).body[1].response.instructions, /静かに/);
  });
  test('媒體被刪之後會重新產生', async () => { const [, v] = await speak('山は青い。'); assert.equal((await k.api('DELETE', '/v1/media/' + v.id))[0], 200); assert.equal((await k.raw('/v1/media/' + v.id)).status, 404); const [, w] = await speak('山は青い。'); assert.equal((await k.raw('/v1/media/' + w.id)).status, 200); });
  test('同時要同一句，只產生一次', async () => { k.ai.speakDelay = 120; const n = wsCalls().length, all = await Promise.all(Array.from({ length: 6 }, () => speak('雪国であった。'))); k.ai.speakDelay = 0; assert.equal(wsCalls().length, n + 1); assert.equal(new Set(all.map(r => r[1].id)).size, 1); });
  test('加料、回答問題、漏句：重試一次就好', async () => { for (const w of ['add', 'answer', 'skip']) { const n = wsCalls().length, t = `今日は何曜日ですか。七足す八はいくつですか。MOCK:${w}`, [st, v] = await speak(t); assert.equal(st, 200, w); assert.equal(v.said, t); assert.equal(wsCalls().length, n + 2, w); } });
  test('同一引擎兩次都錯就換引擎；全部都錯就報錯，不存檔', async () => {
    k.ai.say = (t, { engine }) => (engine === 'audio' ? t : 'はい、どうぞ。' + t); let n = [wsCalls().length, http().length], r = await speak('換引擎の文です。'); assert.equal(r[0], 200); assert.deepEqual([wsCalls().length - n[0], http().length - n[1]], [2, 1]); assert.equal(http().at(-1).body.model, 'gpt-audio-1.5');
    k.ai.say = t => t + 'いかがでしたか。'; r = await speak('全部だめな文です。'); assert.equal(code(r), 'upstream_error'); assert.equal(r[1].error.upstream, 'transcript_mismatch'); k.ai.say = undefined;
    const m = wsCalls().length; r = await speak('全部だめな文です。'); assert.equal(r[1].error.upstream, 'transcript_mismatch'); assert.equal(wsCalls().length, m, '讀不準的句子兩星期內不再試'); assert.equal((await speak('全部だめな文です。', { fresh: true }))[0], 200); assert.equal((await speak('全部だめな文です。'))[0], 200); assert.equal(wsCalls().length, m + 1);
    n = http().length; r = await speak('音声エンジン。', { engine: 'audio' }); assert.equal(r[0], 200); assert.equal(http().length, n + 1); assert.ok(Math.abs(r[1].ms - 770) < 5);
  });
  test('逐字稿齊全但聲音斷了，也當作失敗', async () => assert.equal(code(await speak('これは長い文章なので、短い音では足りません。MOCK:noaudio')), 'upstream_error'));
  test('連不上 realtime 就用後備；額度用完就不再試', async () => {
    k.ai.next({ path: '/v1/realtime', refuse: true }); const n = http().length; assert.equal((await speak('接続できない時。'))[0], 200); assert.equal(http().length, n + 1); const r = await speak('額度。MOCK:voicequota'); assert.equal(code(r), 'upstream_quota'); assert.equal(http().length, n + 1);
    k.ai.models = k.ai.models.filter(m => !/realtime|audio/.test(m)); const kept = k.ai.say; const r2 = await speak('モデルなし。', { model: 'gpt-realtime-2.1' }); k.ai.models.push('gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-audio-1.5'); k.ai.say = kept; assert.ok([200, 502].includes(r2[0]));
  });
  test('壞的參數', async () => { for (const [t, o] of [['', {}], ['あ'.repeat(601), {}], ['。。。', {}], ['あ', { voice: 'nova' }], ['あ', { engine: 'x' }], ['あ', { model: 'gpt-6.2-sol' }], ['あ', { style: 'x'.repeat(2000) }], [5, {}]]) assert.equal(code(await speak(t, o)), 'bad_request', String(t).slice(0, 5) + JSON.stringify(o)); });
});

describe('聽寫、圖像、媒體', () => {
  const m4a = Buffer.concat([Buffer.from([0, 0, 0, 28]), Buffer.from('ftypM4A \0\0\0\0M4A mp42isom'), Buffer.alloc(60000)]), type = t => ({ headers: { 'Content-Type': t } });
  test('聽寫：去掉 codecs 參數，提示詞去掉會被拒的字元', async () => {
    const [st, v] = await k.api('POST', '/v1/transcribe?lang=ja&prompt=' + encodeURIComponent('夏目漱石<こころ>\nの一節') + '&keywords=' + encodeURIComponent('先生,鎌倉、<x>'), m4a, type('audio/mp4;codecs=mp4a.40.2')); assert.equal(st, 200, JSON.stringify(v)); assert.equal(v.text, '吾輩は猫である。名前はまだ無い。');
    const f = k.ai.log.at(-1).body; assert.deepEqual(f.model, ['gpt-transcribe']); assert.deepEqual(f['languages[]'], ['ja']); assert.deepEqual(f['keywords[]'], ['先生', '鎌倉', 'x']); assert.equal(f.prompt[0], '夏目漱石 こころ の一節'); assert.deepEqual(f.file, [{ name: 'audio.m4a', type: 'audio/mp4', size: m4a.length }]);
  });
  test('聽寫：類型、檔頭、大小', async () => { for (const [b, t] of [[Buffer.from('hello hello hello'), 'audio/mp4'], [m4a, 'text/plain'], [Buffer.alloc(0), 'audio/mp4']]) assert.equal(code(await k.api('POST', '/v1/transcribe', b, type(t))), 'bad_request'); assert.equal(code(await k.api('POST', '/v1/transcribe', Buffer.concat([m4a, Buffer.alloc(24 * 1024 * 1024)]), type('audio/mp4'))), 'too_large'); assert.equal(code(await k.api('POST', '/v1/transcribe?lang=../x', m4a, type('audio/mp4'))), 'bad_request'); });
  test('圖像：產生、用參考圖編輯、錯誤', async () => {
    const [st, v] = await k.api('POST', '/v1/image', { prompt: '山と家' }); assert.equal(st, 200, JSON.stringify(v)); const r = await k.raw('/v1/media/' + v.id); assert.equal(r.headers.get('content-type'), 'image/webp'); assert.equal(k.ai.log.at(-1).body.size, '1536x1024');
    k.ai.next({ path: '/v1/images/edits', status: 400, json: { error: { code: 'unknown_parameter', param: 'store', message: 'Unknown parameter store' } } }); const e = await k.api('POST', '/v1/image', { prompt: '夕方に', refs: [v.id], quality: 'low', size: '1024x1024' }); assert.equal(e[0], 200); const l = k.ai.log.at(-1); assert.equal(l.path, '/v1/images/edits'); assert.ok(!('store' in l.body)); assert.match(l.body.images[0].image_url, /^data:image\/webp;base64,/);
    assert.equal(code(await k.api('POST', '/v1/image', { prompt: 'MOCK:blocked' })), 'upstream_refused'); assert.equal(code(await k.api('POST', '/v1/image', { prompt: 'MOCK:verify' })), 'upstream_verify'); assert.equal(code(await k.api('POST', '/v1/image', { prompt: 'x', refs: ['0'.repeat(40)] })), 'not_found');
    { const b = await k.api('POST', '/v1/image', { prompt: '大', size: '3504x2336', quality: 'max' }); assert.equal(b[0], 200); assert.deepEqual([k.ai.log.at(-1).body.size, k.ai.log.at(-1).body.quality], ['3504x2336', 'max']); }
    for (const o of [{ size: '100x100' }, { size: '1025x1024' }, { size: '3840x3840' }, { quality: 'ultra' }, { model: 'dall-e-3' }, { refs: ['../x'] }, { prompt: '' }]) assert.equal(code(await k.api('POST', '/v1/image', { prompt: 'x', ...o })), 'bad_request', JSON.stringify(o));
  });
  test('圖像：中途斷線再試，不會重畫一張', async () => {
    k.ai.draw = 400; const n = () => k.ai.log.filter(l => l.path === '/v1/images/generations').length, n0 = n(), ac = new AbortController(), p = k.raw('/v1/image', { method: 'POST', body: { prompt: '鎖屏' }, signal: ac.signal }).catch(() => {}); await wait(100); ac.abort(); await p; const r = await k.api('POST', '/v1/image', { prompt: '鎖屏' }); assert.equal(r[0], 200); assert.equal(n(), n0 + 1); k.ai.draw = 10; await k.api('POST', '/v1/image', { prompt: '鎖屏' }); assert.equal(n(), n0 + 2, '正常交回之後再要求，就是想要另一張');
  });
  test('圖像：帶編號的要求，交出去之後再要也是同一張，換編號才會重畫', async () => {
    const n = () => k.ai.log.filter(l => l.path === '/v1/images/generations').length, n0 = n(), ask = tag => k.api('POST', '/v1/image', { prompt: '同一幅', tag }); const a = await ask('w-1'), b = await ask('w-1'); assert.equal(a[0], 200); assert.equal(a[1].id, b[1].id); assert.equal(n(), n0 + 1);
    await ask('w-2'); assert.equal(n(), n0 + 2); assert.equal(k.ai.log.at(-1).body.tag, undefined, '編號不送去 OpenAI'); assert.equal(code(await ask('x'.repeat(81))), 'bad_request'); assert.equal(code(await ask(5)), 'bad_request');
  });
  test('上傳相片：核對檔頭和大小', async () => {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]), [st, v] = await k.api('PUT', '/v1/media', jpg, type('image/jpeg')); assert.equal(st, 200); const g = await k.raw('/v1/media/' + v.id); assert.equal(g.headers.get('content-type'), 'image/jpeg'); assert.equal(g.headers.get('x-content-type-options'), 'nosniff'); assert.deepEqual(Buffer.from(await g.arrayBuffer()), jpg);
    for (const [b, t] of [[jpg, 'image/png'], [Buffer.from('<svg xmlns="x"></svg>'), 'image/svg+xml'], [Buffer.from('<html><script>1</script>'), 'image/jpeg']]) assert.equal(code(await k.api('PUT', '/v1/media', b, type(t))), 'bad_request'); assert.equal(code(await k.api('PUT', '/v1/media', Buffer.concat([jpg, Buffer.alloc(12 * 1024 * 1024)]), type('image/jpeg'))), 'too_large');
    assert.equal(code(await k.api('GET', '/v1/media/..%2f..%2fdb.json')), 'bad_request'); assert.equal((await k.raw('/v1/media/' + v.id, { token: '' })).status, 401); assert.equal((await k.api('DELETE', '/v1/media/' + v.id))[0], 200); assert.equal((await k.api('DELETE', '/v1/media/' + v.id))[0], 404);
  });
});

describe('學習資料', () => {
  const post = (...ops) => k.api('POST', '/v1/data', { ops }), get = after => k.api('GET', '/v1/data' + (after === undefined ? '' : '?after=' + after)).then(r => r[1]);
  test('寫入、合併、刪除、增量讀取', async () => {
    const [st, { rev }] = await post({ op: 'set', path: 'srs-3', data: { c: { 詞: [2, [1, 2]] } } }, { op: 'set', path: 'lists/own/「吾輩」|わがはい', data: { w: '吾輩' } }, { op: 'set', path: 'ai/karte', data: { a: { b: 1, l: [1, 2] } } }); assert.equal(st, 200);
    const [, { rev: r2 }] = await post({ op: 'merge', path: 'srs-3', data: { c: { 語: [1] } } }, { op: 'merge', path: 'ai/karte', data: { a: { c: 2, l: [3] } } }, { op: 'delete', path: 'lists/own/「吾輩」|わがはい' }); assert.equal(r2, rev + 1);
    const d = await get(rev); assert.equal(d.rev, r2); assert.deepEqual(d.docs['srs-3'], { rev: r2, data: { c: { 詞: [2, [1, 2]], 語: [1] } } }); assert.deepEqual(d.docs['ai/karte'].data, { a: { b: 1, c: 2, l: [3] } }); assert.deepEqual(d.gone, ['lists/own/「吾輩」|わがはい']);
    const all = await get(); assert.deepEqual(all.gone, []); assert.ok(!('lists/own/「吾輩」|わがはい' in all.docs)); assert.deepEqual(await get(r2), { rev: r2, docs: {}, gone: [] }); assert.deepEqual((await get(r2 + 99)).docs, all.docs, '版本號比伺服器還新，表示資料庫換過，給全部');
  });
  test('合併不存在或已刪除的文件：整批不做', async () => { const { rev } = await get(); for (const path of ['never', 'lists/own/「吾輩」|わがはい']) { const r = await post({ op: 'set', path: 'half', data: { a: 1 } }, { op: 'merge', path, data: { a: 1 } }); assert.equal(code(r), 'not_found'); } const d = await get(); assert.equal(d.rev, rev); assert.ok(!d.docs.half); assert.equal((await post({ op: 'set', path: 'seq', data: { a: 1 } }, { op: 'merge', path: 'seq', data: { b: 2 } }))[0], 200); assert.deepEqual((await get()).docs.seq.data, { a: 1, b: 2 }); });
  test('路徑、大小、項數', async () => {
    for (const path of ['', '../x', 'a/b/c', 'A', '/a', 'a/', 'lists/own/a/b', 'lists/own/', 'lists/own/a b', 'x'.repeat(41), 5]) assert.equal(code(await post({ op: 'set', path, data: {} })), 'bad_request', String(path)); for (const path of ['prefs', 'log-2026-12', 'ai/live-2026.12_x', 'lists/notes/' + '漢'.repeat(200)]) assert.equal((await post({ op: 'set', path, data: {} }))[0], 200, path);
    assert.equal(code(await post({ op: 'set', path: 'big', data: { t: '漢'.repeat(310000) } })), 'too_large'); assert.equal((await post({ op: 'set', path: 'big', data: { t: '漢'.repeat(300000) } }))[0], 200); for (const o of [{ op: 'x', path: 'a' }, { op: 'set', path: 'a' }, { op: 'set', path: 'a', data: [] }, null]) assert.equal(code(await post(o)), 'bad_request'); assert.equal(code(await post(...Array(51).fill({ op: 'delete', path: 'a' }))), 'bad_request'); assert.equal(code(await post()), 'bad_request');
  });
  test('帶 base 的寫入：別人改過而未見過的就不寫，列在 stale；同一批其餘照寫', async () => {
    const set = (path, v, base) => ({ op: 'set', path, data: { v }, base }), [, { rev: r1 }] = await post(set('lists/notes/a', '原稿'), set('lists/notes/b', '原稿')), [, { rev: r2 }] = await post(set('lists/notes/a', '新', r1)); assert.equal(r2, r1 + 1);
    const [st, v] = await post(set('lists/notes/a', '離線時寫的舊版', r1), set('lists/notes/b', '照寫', r1)); assert.equal(st, 200); assert.deepEqual(v, { rev: r2 + 1, stale: ['lists/notes/a'] }); let d = (await get()).docs; assert.equal(d['lists/notes/a'].data.v, '新'); assert.equal(d['lists/notes/b'].data.v, '照寫');
    assert.deepEqual((await post(set('lists/notes/a', 'x', 0), { op: 'merge', path: 'lists/notes/b', data: { w: 1 }, base: r1 }, { op: 'delete', path: 'lists/notes/b', base: r1 }))[1], { rev: r2 + 1, stale: ['lists/notes/a', 'lists/notes/b'] }, '全部過時就甚麼都不寫，版本號也不動');
    assert.equal((await post(set('lists/notes/a', '合併後', r2)))[1].stale, undefined); await post({ op: 'delete', path: 'lists/notes/b' }); assert.equal((await post(set('lists/notes/b', '刪了之後仍要改', r1)))[1].stale, undefined); assert.equal((await post(set('lists/notes/new', '新的', 0)))[1].stale, undefined); d = (await get()).docs; assert.equal(d['lists/notes/a'].data.v, '合併後'); assert.equal(d['lists/notes/b'].data.v, '刪了之後仍要改');
    for (const base of [-1, 1.5, '1', null]) assert.equal(code(await post(set('lists/notes/a', 'x', base))), 'bad_request', String(base));
    const race = await Promise.all(Array.from({ length: 8 }, (_, i) => post(set('lists/notes/race', i, 0)))); assert.equal(race.filter(r => !r[1].stale).length, 1, '同時寫，只有一個成功');
  });
  test('__proto__ 只當作普通鍵', async () => { await post({ op: 'set', path: 'p', data: { a: {} } }); assert.equal((await k.api('POST', '/v1/data', '{"ops":[{"op":"merge","path":"p","data":{"__proto__":{"bad":1},"a":{"__proto__":{"bad":1}}}}]}'))[0], 200); assert.equal({}.bad, undefined); assert.equal((await get()).docs.p.data.bad, undefined); });
  test('同時寫入不會互相覆蓋', async () => { await post({ op: 'set', path: 'race', data: {} }); const r = await Promise.all(Array.from({ length: 12 }, (_, i) => post({ op: 'merge', path: 'race', data: { ['k' + i]: i } }))); assert.equal(new Set(r.map(x => x[1].rev)).size, 12); assert.equal(Object.keys((await get()).docs.race.data).length, 12); });
  test('重新啟動後仍在', async () => { await k.restart(); assert.deepEqual((await get()).docs.seq.data, { a: 1, b: 2 }); });
});

describe('上限和日誌', () => {
  test('到了上限就不送出；同時送也不會大幅超出', async () => {
    await k.reauth(); const { usd } = await usage(); await k.api('PUT', '/v1/limit', { usd: Math.ceil(usd * 100) / 100 + 0.55 }); k.ai.think = 1500; const n = k.ai.log.length, all = await Promise.all(Array.from({ length: 10 }, () => sse(ask('MOCK:think')))); const ok = all.filter(([r]) => r.status === 200).length; assert.ok(ok >= 1 && ok <= 2, '每個預留約 0.25 美元，最多同時兩個：' + ok); assert.equal(k.ai.log.length, n + ok); assert.equal(all.find(([r]) => r.status !== 200)[1].error.code, 'budget');
    await k.api('PUT', '/v1/limit', { usd: 0 }); for (const r of [await k.api('POST', '/v1/speak', { text: '新しい文。' }), await k.api('POST', '/v1/image', { prompt: 'new' }), [0, (await sse(ask('x')))[1]]]) assert.equal(code(r), 'budget'); assert.equal((await k.api('PUT', '/v1/limit', { usd: 200 }))[1].cap, 200); for (const v of [-1, 'x', null, 1e9]) assert.equal(code(await k.api('PUT', '/v1/limit', { usd: v })), 'bad_request');
  });
  test('部署程式設的上限和網頁設的，以較新的為準', async () => { const now = Math.floor(Date.now() / 1000); await k.restart(undefined, { LIMIT_USD: '77', LIMIT_AT: String(now + 5) }); assert.equal((await usage()).cap, 77); await k.restart(undefined, { LIMIT_USD: '77', LIMIT_AT: String(now - 999) }); assert.equal((await usage()).cap, 200); });
  test('模型清單有快取', async () => { const n = k.ai.log.length, [, a] = await k.api('GET', '/v1/models'); assert.ok(a.includes('gpt-6.3-astra')); await k.api('GET', '/v1/models'); assert.equal(k.ai.log.length, n + 1); });
  test('日誌沒有內容、token、金鑰、IP', async () => { const s = JSON.stringify(k.logs); for (const x of [k.token, 'SECRETKEY', 'こんにちは', '吾輩', '127.0.0.1', '夏目', '山と家']) assert.ok(!s.includes(x), x); const l = k.logs.find(x => x.path === '/v1/respond' && x.status === 200); for (const f of ['t', 'ms', 'task', 'model', 'in', 'out', 'usd']) assert.ok(f in l, f); assert.ok(!k.logs.some(x => x.kind === 'crash'), JSON.stringify(k.logs.filter(x => x.kind === 'crash'))); });
});

test('優雅關機：等不完的串流會中止，但帳照記，預留照放開', async () => {
  const q = await boot(); await q.setup(); const r = await q.raw('/v1/respond', { method: 'POST', body: ask('MOCK:slow ' + 'あ'.repeat(200)) }), rd = r.body.getReader(); await rd.read(); await wait(200); const m = (await q.api('GET', '/v1/usage'))[1].month, at = Date.now(); await q.server.close(300); assert.ok(Date.now() - at < 2500);
  for (;;) { const x = await rd.read().catch(() => ({ done: true })); if (x.done) break; } await q.restart(); const u = await q.store.get('usage/' + m); assert.ok(u.usd > 0); assert.deepEqual(u.holds, {}); await q.close();
});
