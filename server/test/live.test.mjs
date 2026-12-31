import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { boot, wait } from './kit.mjs';

const code = r => r[1]?.error?.code, MIN = 60000, SDP = 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=ice-ufrag:x\r\na=sendrecv\r\n';
const SESSION = { model: 'gpt-live-1.2', instructions: '先生です。', audio: { output: { voice: 'harema' } }, speech_eagerness: 'low', delegation: { type: 'responses', acknowledgement_delay_ms: 800, responses: { model: 'gpt-6.3-astra', include_input_audio: true, instructions: 'x', tools: [{ type: 'function', name: 'show_board', parameters: { type: 'object', properties: {} } }] } }, client: { data_channel: { allowed_client_events: ['session.close'] } } };
let k; const start = (session = SESSION, sdp = SDP) => k.api('POST', '/v1/live', { sdp, session }), beat = (id, b = {}) => k.api('POST', `/v1/live/${id}/beat`, b), end = (id, b = {}) => k.api('POST', `/v1/live/${id}/end`, b);
const jst = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit' });
/** 用量。測試把時鐘撥前一小時，在月底最後一小時會跨到下個月，費用分記兩個月，所以要加回撥之前那個月 */
const usage = async () => { const u = (await k.api('GET', '/v1/usage'))[1], m = jst.format(new Date()); return m === u.month ? u : { ...u, usd: u.usd + ((await k.store.get('usage/' + m))?.usd || 0) }; }, up = () => [...k.ai.live].at(-1), attached = async () => { for (let i = 0; i < 80 && !up()[1].ears.size; i++) await wait(10); return up(); }, near = (a, b, d = 0.003) => assert.ok(Math.abs(a - b) < d, `${a} ≉ ${b}`);
beforeEach(async () => { await k?.close(); k = await boot(); await k.setup(); }); after(() => k?.close());

describe('即時語音', () => {
  test('代換 SDP；只送白名單欄位；同時只准一節；正常結束按上游秒數記帳', async () => {
    const [st, v] = await start({ ...SESSION, store: true, triggers: [], safety_identifier: 'me', evil: 1 }); assert.equal(st, 200, JSON.stringify(v)); assert.match(v.sdp, /^v=0/); assert.ok(Math.abs(v.ends - Date.now() - 60 * MIN) < 3000);
    const sent = k.ai.log.find(l => l.path === '/v1/live/sessions').body; assert.equal(sent.transport.sdp, SDP); assert.equal(sent.session.store, false); assert.match(sent.session.safety_identifier, /^[0-9a-f]{40}$/); assert.ok(!('evil' in sent.session) && !('triggers' in sent.session)); assert.deepEqual(sent.session.delegation, SESSION.delegation); assert.deepEqual(sent.session.client, SESSION.client);
    const again = await start(); assert.equal(code(again), 'conflict'); assert.equal(again[1].error.id, v.id); const [, s] = await attached(); s.seconds = 300; const e = await end(v.id); assert.equal(e[0], 200); assert.equal(e[1].seconds, 300); near(e[1].usd, 0.25); near((await usage()).tasks.live, 0.25); assert.equal(s.open, false);
    assert.equal((await end(v.id))[1].seconds, 300, '再按一次不會重複記帳'); near((await usage()).usd, 0.25); assert.deepEqual((await beat(v.id))[1], { left: 0 }); assert.deepEqual((await k.store.get('usage/' + (await usage()).month)).holds, {}); assert.equal((await start())[0], 200);
  });
  test('session.input 只收訊息，不可夾帶工具', async () => { for (const input of [[{ type: 'additional_tools', role: 'developer', tools: [{ type: 'mcp', server_url: 'http://x' }] }], [{ role: 'user', content: [] }, null], 'x']) assert.equal(code(await start({ ...SESSION, input })), 'bad_request', JSON.stringify(input)); assert.equal((await start({ ...SESSION, input: [{ role: 'user', content: [{ type: 'input_text', text: 'x' }] }] }))[0], 200); });
  test('報到：計時、後端思考和鏡頭的費用、不重複計', async () => {
    const [, v] = await start(), [id] = await attached(); k.clock.t = 2 * MIN; let r = await beat(v.id); assert.ok(r[1].left > 3400 && r[1].left <= 58 * 60 + 1); near((await usage()).usd, 0.1);
    const done = { type: 'response.event', event_id: 'e1', delegation_id: 'd', event: { type: 'response.completed', response: { id: 'resp_a', model: 'gpt-6.3-astra', service_tier: 'default', usage: { input_tokens: 10000, output_tokens: 500 } } } }; k.ai.emit(id, done); k.ai.emit(id, done); k.ai.emit(id, { type: 'session.output_audio.delta', delta: 'AAAA' }); k.ai.emit(id, { type: 'session.usage.updated', usage: { seconds: 130 } }); await wait(60);
    k.clock.t = 3 * MIN; await beat(v.id, { video: 60 }); near((await usage()).usd, 0.15 + 0.1 + 0.02); await beat(v.id, { video: 60 }); near((await usage()).usd, 0.27); up()[1].seconds = 170; await end(v.id); near((await usage()).usd, 170 / 60 * 0.05 + 0.12, 0.001);
  });
  test('到時由伺服器結束', async () => { const [, v] = await start(), [, s] = await attached(); for (let m = 2; m < 60; m += 2) { k.clock.t = m * MIN; assert.ok((await beat(v.id))[1].left > 0); } k.clock.t = 60 * MIN + 1000; s.seconds = 3600; assert.deepEqual((await beat(v.id))[1], { left: 0 }); assert.equal(s.open, false); near((await usage()).usd, 3); });
  test('超出每月上限就結束', async () => { const [, v] = await start(), [, s] = await attached(); k.clock.t = MIN; assert.ok((await beat(v.id))[1].left > 0); await k.api('PUT', '/v1/limit', { usd: 0.3 }); k.clock.t = 2 * MIN; const { left } = (await beat(v.id))[1]; assert.ok(left > 0 && left < 180, String(left)); await k.api('PUT', '/v1/limit', { usd: 0.05 }); assert.equal((await beat(v.id))[1].left, 0); assert.equal(s.open, false); assert.equal(code(await start()), 'budget'); });
  test('三分鐘沒有報到，下次任何請求時當作結束並記帳，同時叫停上游', async () => { const [, v] = await start(), [, s] = await attached(); k.clock.t = 2 * MIN; await beat(v.id); k.clock.t = 4 * MIN; await usage(); assert.equal(s.open, true); k.clock.t = 30 * MIN; near((await usage()).usd, 0.15, 0.02); for (let i = 0; i < 50 && s.open; i++) await wait(10); assert.equal(s.open, false); assert.equal((await start())[0], 200, '可以再開新一節'); });
  test('後端重新啟動之後，仍可以繼續報到和結束', async () => { const [, v] = await start(); await attached(); await k.restart(); k.clock.t = 4 * MIN - 90000; assert.ok((await beat(v.id))[1].left > 0); up()[1].seconds = 150; const e = await end(v.id); assert.equal(e[1].seconds, 150); });
  test('瀏覽器自己關了：旁聽收到通知就記帳；收不到就用瀏覽器報的秒數', async () => {
    let [, v] = await start(), [id, s] = await attached(); s.seconds = 90; k.ai.endLive(id, 'remote_hangup'); await wait(80); near((await usage()).usd, 0.075); assert.equal((await start())[0], 200, '不用等三分鐘');
    [id, s] = await attached(); await k.api('POST', `/v1/live/${(await start())[1].error.id}/end`, {}); [, v] = await start(); [id, s] = await attached(); s.open = false; for (const e of s.ears) e.kill(); await wait(30); k.clock.t = 5 * MIN; const e = await end(v.id, { seconds: 200 }); assert.equal(e[1].seconds, 200); near((await usage()).usd, 0.075 + 0.0125 + 200 / 60 * 0.05, 0.002);
  });
  test('開不成就放開位置，不收費', async () => { k.ai.next({ path: '/v1/live/sessions', status: 403, json: { error: { message: 'Country, region, or territory not supported' } } }); assert.equal(code(await start()), 'upstream_region'); assert.equal((await usage()).usd, 0); assert.equal((await start())[0], 200); });
  test('兩個同時開，只有一個成功', async () => { const r = await Promise.all([start(), start(), start()]); assert.deepEqual(r.map(x => x[0]).sort(), [200, 409, 409]); assert.equal(k.ai.live.size, 1); });
  test('壞的設定', async () => {
    for (const s of [undefined, { ...SESSION, model: 'gpt-realtime-2.1' }, { ...SESSION, delegation: { type: 'decisions', decisions: {} } }, { ...SESSION, delegation: { type: 'responses', responses: { model: 'gpt-4o' } } }, { ...SESSION, delegation: { type: 'responses', responses: { model: 'gpt-6.3-astra', tools: [{ type: 'mcp' }] } } }]) assert.equal(code(await k.api('POST', '/v1/live', { sdp: SDP, session: s })), 'bad_request');
    assert.equal(code(await start(SESSION, 'hello')), 'bad_request'); assert.equal(code(await beat('nope')), 'not_found'); assert.equal(code(await end('nope')), 'not_found'); assert.equal(k.ai.live.size, 0);
  });
});
