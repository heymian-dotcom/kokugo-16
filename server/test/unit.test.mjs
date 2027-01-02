import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createBudget } from '../lib/budget.mjs';
import { loadConfig } from '../lib/config.mjs';
import { clientIp, limiter } from '../lib/http.mjs';
import { compare } from '../lib/heard.mjs';
import { cloudMedia, mediaId, sniff } from '../lib/media.mjs';
import { textCost, voiceCost } from '../lib/prices.mjs';
import { cleanRespond } from '../lib/respond.mjs';
import { fileStore } from '../lib/store.mjs';
import { day } from '../lib/util.mjs';

describe('逐字稿比對', () => {
  const same = [['吾輩は猫である。名前はまだ無い。', '吾輩は猫である。名前はまだない。'], ['吾輩は猫である。名前はまだ無い。', 'わがはいはねこである。なまえはまだない。'], ['猫', 'ねこ'], ['湖', 'みずうみ'], ['行なう', '行う'], ['1920年、3時', '千九百二十年三時'], ['二〇二六年', '2026年'], ['3,000円', '三千円'], ['50%', '五十パーセント'], ['コーヒーを飲む', '珈琲を飲む'], ['思ふことを云ふ', '思うことを言う'], ['人々は様々だ', '人人は様様だ'], ['會ふ', '会う'], ['今日は何曜日ですか？', 'きょうはなんようびですか'], ['「どこへ行くの？」と母が聞いた。', 'どこへ行くの、と母がきいた。'], ['這個詞的意思是很難過。', '这个词的意思是很难过。'], ['ｶﾀｶﾅとＡＢＣ', 'カタカナとabc']];
  const unlike = [['今日は何曜日ですか', '今日は火曜日です'], ['猫', 'ねこです'], ['はい', 'はい、そうです'], ['名前は？', '名前はまだありません'], ['これは何ですか？', 'これは本です'], ['吾輩は猫である。名前はまだ無い。', '吾輩は猫である。'], ['吾輩は猫である。', 'はい、読みます。吾輩は猫である。'], ['吾輩は猫である。', '吾輩は猫である。いかがでしたか？'], ['どこですか', '東京です'], ['そうですか', 'そうです'], ['おはようございます', 'おはようございます。今日も頑張りましょう'], ['一足す一はいくつ？', '二です'], ['読んでください', 'わかりました'], ['母は何と言ったか、本文から抜き出しなさい。', '母は「早く帰りなさい」と言った。'], ['這個詞的意思是很難過。', '這個詞的意思是很難過，明白嗎？'], ['猫', ''], ['雨が降る。', 'It is raining.']];
  test('寫法不同但讀音相同', () => { for (const [a, b] of same) assert.ok(compare(a, b).ok, `${a} / ${b} ${JSON.stringify(compare(a, b))}`); });
  test('加料、回答、漏讀', () => { for (const [a, b] of unlike) assert.ok(!compare(a, b).ok, `${a} / ${b} ${JSON.stringify(compare(a, b))}`); });
  test('長文裏漏一句、加一句，也抓得到', () => {
    const L = '山路を登りながら、こう考えた。智に働けば角が立つ。情に棹させば流される。意地を通せば窮屈だ。とかくに人の世は住みにくい。住みにくさが高じると、安い所へ引き越したくなる。どこへ越しても住みにくいと悟った時、詩が生れて、画が出来る。人の世を作ったものは神でもなければ鬼でもない。'.repeat(4);
    assert.ok(compare(L, L.replace(/無い/g, 'ない')).ok); for (const [a, b] of [['情に棹させば流される。', ''], ['意地を通せば窮屈だ。', '意地を通せば窮屈だ。なるほど。'], ['とかくに', 'それでは、とかくに']]) assert.ok(!compare(L, L.replace(a, b)).ok, a); assert.ok(!compare(L, L.slice(0, -20)).ok);
  });
});

describe('價目', () => {
  test('快取、長輸入、fast、網上搜尋與 service_tier 防護', () => {
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`); near(textCost('gpt-6.2-sol', { usage: { input_tokens: 12000, input_tokens_details: { cached_tokens: 4000, cache_write_tokens: 7000, cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 } }, output_tokens: 1186 }, service_tier: 'default' }), (1000 * 2 + 4000 * 0.1 + 3000 * 2.5 + 4000 * 5 + 1186 * 10) / 1e6);
    near(textCost('gpt-6.3-astra', { usage: { input_tokens: 300000, output_tokens: 1000 }, service_tier: 'priority', tool_usage: { web_search: { num_requests: 3 } } }), (300000 * 16 + 1000 * 60) / 1e6 * 2 + 0.03); near(textCost('gpt-9', { usage: { input_tokens: 1000, output_tokens: 1000 }, service_tier: 'default' }), 0.048); assert.equal(textCost('gpt-6.2-sol', { usage: null }), null);
    near(textCost('gpt-6.2-sol', { usage: { input_tokens: 1000, output_tokens: 1000 } }), 0.012);
    near(textCost('gpt-6.2-sol', { usage: { input_tokens: 1000, output_tokens: 1000 }, service_tier: 'toString' }), 0.024);
    assert.throws(() => cleanRespond({ model: 'gpt-6.2-sol', input: 'hi', service_tier: 'toString' }), { code: 'bad_request' });
    near(voiceCost('gpt-realtime-2.1', { input_tokens: 132, output_tokens: 121, input_token_details: { text_tokens: 119, audio_tokens: 13, cached_tokens: 64 }, output_token_details: { text_tokens: 30, audio_tokens: 91 } }), (55 * 4 + 64 * 0.4 + 13 * 32 + 30 * 24 + 91 * 64) / 1e6); near(voiceCost('gpt-audio-1.5', { prompt_tokens: 100, completion_tokens: 300, completion_tokens_details: { audio_tokens: 200 } }), (250 + 1000 + 12800) / 1e6);
  });
  test('月份按東京時間，跨月時預留由舊月份放開，重試入帳不重複', async () => {
    assert.equal(day(Date.parse('2026-11-30T14:59:59Z')), '2026-11-30'); assert.equal(day(Date.parse('2026-11-30T15:00:00Z')), '2026-12-01'); const dir = await mkdtemp(join(tmpdir(), 'kokugo-unit-')), store = await fileStore(dir, { twice: true }); let t = Date.parse('2026-11-30T14:59:00Z'); const b = createBudget({ store, cfg: { limitUsd: 1, limitAt: 0 }, now: () => t });
    const h = await b.reserve(0.6); await assert.rejects(b.reserve(0.6), { code: 'budget' }); t += 120000; await b.settle(h, { usd: 0.2, task: 'constructor', model: 'm' }); await b.settle(h, { usd: 0.2, task: 'constructor', model: 'm' }); assert.deepEqual((await store.get('usage/2026-11')).holds, {}); const v = await b.view(); assert.equal(v.month, '2026-12'); assert.equal(v.usd, 0.2); assert.equal(v.tasks.constructor, 0.2); assert.deepEqual(v.days, { '2026-12-01': 0.2 });
    await assert.rejects(b.reserve(NaN), { code: 'internal' });
    await b.reserve(0.7, 1000); await assert.rejects(b.reserve(0.7), { code: 'budget' }); t += 2000; await b.reserve(0.7); await rm(dir, { recursive: true }); // 過期的預留自動作廢
  });
});

describe('設定', () => {
  const ok = { SERVER_SECRET: 's'.repeat(43), ORIGIN: 'https://a.github.io', RP_ID: 'a.github.io', STORE: 'firestore' };
  test('正式環境不可改上游網址；缺項目或不安全的設定不啟動', () => {
    assert.equal(loadConfig(ok).openai, 'https://api.openai.com'); for (const e of [{ OPENAI_BASE: 'https://evil.example' }, { SERVER_SECRET: 'short' }, { SERVER_SECRET: '' }, { ORIGIN: 'http://a.github.io' }, { ORIGIN: 'https://a.github.io/x' }, { RP_ID: 'b.github.io' }, { STORE: 'memory' }, { SETUP_HASH: 'zz' }]) assert.throws(() => loadConfig({ ...ok, ...e }), JSON.stringify(e)); assert.equal(loadConfig({ ...ok, STORE: 'file:/tmp/x', OPENAI_BASE: 'http://127.0.0.1:1/' }).openai, 'http://127.0.0.1:1');
  });
  test('只相信 Google 加上的最後一個 IP，並正確展開 IPv6 :: 與預先限流', () => {
    const q = (h, a = '10.0.0.1') => ({ headers: h ? { 'x-forwarded-for': h } : {}, socket: { remoteAddress: a } });
    assert.equal(clientIp(q('6.6.6.6, 1.2.3.4'), true), '1.2.3.4'); assert.equal(clientIp(q('6.6.6.6'), false), '10.0.0.1'); assert.equal(clientIp(q('', '::ffff:9.9.9.9'), true), '9.9.9.9'); assert.equal(clientIp(q('2001:db8:1:2:3:4:5:6'), true), '2001:db8:1:2');
    assert.equal(clientIp(q('2001:0db8::1'), true), '2001:db8:0:0'); assert.equal(clientIp(q('2001:db8:0:0::99'), true), '2001:db8:0:0');
    let now = 1000; const hit = limiter(() => now);
    hit('k', 2, 10000); hit('k', 2, 10000); assert.throws(() => hit.check('k', 2), { code: 'rate_limited' });
    now += 11000; assert.doesNotThrow(() => hit.check('k', 2));
  });
});

describe('Cloud Storage', () => {
  test('用 metadata 的憑證；401 會換新；404 是沒有；暫時的錯誤會再試', async () => {
    const box = new Map(), seen = []; let tokens = 0, plan = []; const s = createServer(async (q, r) => {
      const u = new URL(q.url, 'http://x'), b = []; for await (const c of q) b.push(c); seen.push(q.method + ' ' + q.url); if (u.pathname.startsWith('/computeMetadata')) { assert.equal(q.headers['metadata-flavor'], 'Google'); return r.end(JSON.stringify({ access_token: 'tok' + ++tokens, expires_in: 3600 })); }
      assert.equal(q.headers.authorization, 'Bearer tok' + tokens); const p = plan.shift(); if (p) { r.statusCode = p; return r.end('{}'); } const name = u.searchParams.get('name') ?? decodeURIComponent(u.pathname.split('/o/')[1] ?? '');
      if (q.method === 'POST') { box.set(name, { type: q.headers['content-type'], b: Buffer.concat(b) }); return r.end('{}'); } const o = box.get(name); if (!o) { r.statusCode = 404; return r.end('{}'); } if (q.method === 'DELETE') { box.delete(name); r.statusCode = 204; return r.end(); } if (u.searchParams.get('alt') === 'media') { r.setHeader('Content-Type', o.type); return r.end(o.b); } r.end('{"name":"x"}');
    }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${s.address().port}`, m = cloudMedia('b-1', { api: url, meta: url }), data = Buffer.from('ID3 hello world!!');
    const id = await m.put(data, 'audio/mpeg'); assert.equal(id, mediaId(data)); assert.deepEqual([...box.keys()], ['m/' + id]); assert.deepEqual(await m.get(id), { type: 'audio/mpeg', bytes: data }); assert.equal(await m.has(id), true); assert.equal(tokens, 1); plan = [401]; assert.equal(await m.has(id), true); assert.equal(tokens, 2); plan = [503, 500]; assert.equal((await m.get(id)).bytes.length, data.length); plan = [503, 503, 503]; await assert.rejects(m.get(id), /storage/);
    assert.equal(await m.del(id), true); assert.equal(await m.del(id), false); assert.equal(await m.get(id), null); assert.equal(await m.has(id), false); assert.ok(seen.some(x => x.includes('/upload/storage/v1/b/b-1/o?uploadType=media&name=m%2F'))); s.closeAllConnections(); s.close();
  });
  test('檔頭', () => { const b = (...x) => Buffer.concat([Buffer.from(x), Buffer.alloc(16)]); assert.equal(sniff(b(0xff, 0xf1, 0x50)), '', 'AAC 不收'); assert.equal(sniff(b(0xff, 0xfb, 0x90)), 'audio/mpeg'); assert.equal(sniff(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0')), ''); assert.equal(sniff(Buffer.from('GIF89a..............')), ''); assert.equal(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp'); });
});
