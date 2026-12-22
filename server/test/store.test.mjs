import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { dataKey, fileStore, fireStore } from '../lib/store.mjs';
import { fakeDb, fakeFirestore } from './fake-firestore.mjs';

const dir = await mkdtemp(join(tmpdir(), 'kokugo-store-')), fake = await fakeFirestore(); after(async () => { fake.close(); await rm(dir, { recursive: true, force: true }); });
// 兩種實作跑同一批要求
for (const [name, open] of [['file', () => fileStore(dir)], ['firestore', async () => fireStore('kokugo', await fakeDb(fake.port))]]) describe(name, async () => {
  const s = await open(); after(() => s.close());
  test('讀、寫、刪；陣列裏有陣列；拿到的是副本', async () => {
    assert.equal(await s.get('a/x'), null); await s.tx(async t => { t.set('a/x', { c: { 詞: [1, [2, [3]]] }, n: null }); t.set('a/y', { k: 1 }); }); const v = await s.get('a/x'); assert.deepEqual(v, { c: { 詞: [1, [2, [3]]] }, n: null }); v.c = 0; assert.deepEqual((await s.get('a/x')).c, { 詞: [1, [2, [3]]] });
    await s.tx(async t => { assert.deepEqual(await t.get('a/y'), { k: 1 }); t.del('a/y'); }); assert.equal(await s.get('a/y'), null);
  });
  test('中途出錯就全部不寫；寫了之後不准再讀', async () => { await assert.rejects(s.tx(async t => { t.set('a/z', { k: 1 }); throw Object.assign(new Error('no'), { code: 'conflict' }); }), { code: 'conflict' }); assert.equal(await s.get('a/z'), null); await assert.rejects(s.tx(async t => { t.set('a/z', { k: 1 }); await t.get('a/x'); }), /read after write/); });
  test('同時加一，不會少計', async () => { await s.tx(async t => { t.set('a/n', { n: 0 }); }); await Promise.all(Array.from({ length: 12 }, () => s.tx(async t => { const v = await t.get('a/n'); t.set('a/n', { n: v.n + 1 }); }))); assert.equal((await s.get('a/n')).n, 12); });
  test('按版本號找文件；接近上限的大文件', async () => {
    const big = '漢'.repeat(305000); await s.tx(async t => { t.set(dataKey('p'), { path: 'p', rev: 1, data: { a: 1 } }); t.set(dataKey('q'), { path: 'q', rev: 2, data: { t: big } }); t.set(dataKey('r'), { path: 'r', rev: 3, gone: true }); }); const at = async n => (await s.since(n)).map(d => d.path).sort();
    assert.deepEqual(await at(0), ['p', 'q', 'r']); assert.deepEqual(await at(1), ['q', 'r']); assert.deepEqual(await at(3), []); assert.equal((await s.since(1)).find(d => d.path === 'q').data.t.length, big.length);
  });
});
test('重新開啟檔案後仍在', async () => { const s = await fileStore(dir); assert.equal((await s.get('a/n')).n, 12); });
