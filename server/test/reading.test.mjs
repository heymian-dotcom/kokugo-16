import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
// 課文旁邊的老師提問（js/reader.js 的 asksIn）和總覽頁（js/stages.js）：每一條都要找到課文裏唯一的一句，連結都要存在。

const nil = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === 'then' ? undefined : nil, set: () => true, apply: () => nil, has: () => true });
const ROOT = new URL('../../', import.meta.url), set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }), J = async p => JSON.parse(await readFile(new URL(p, ROOT), 'utf8'));
set('window', globalThis); set('self', globalThis); set('top', globalThis); set('addEventListener', () => {}); set('dispatchEvent', () => {}); set('matchMedia', () => ({ matches: false, addEventListener() {} })); set('location', { hash: '', hostname: 'localhost', href: 'http://localhost/' }); set('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); set('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
set('document', { addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() {}, add() {}, remove() {} } }, documentElement: {}, hidden: false, createElement: () => nil });
set('fetch', async u => ({ ok: true, status: 200, json: () => J(String(u)) }));
const { openBook, book, unitFull } = await import('../../js/live.js'); await openBook();
const { asksIn, body } = await import('../../js/reader.js'), S = await import('../../js/stages.js');
const full = book.units.filter(u => u.mode === 'full'), parts = t => Promise.all(t.parts.map((_, i) => J(`data/texts/${t.id}-${i}.json`)));

test('每一條有位置的発問，都在全篇剛好一句後面', async () => {
  let n = 0; for (const u of full) { const qs = (await unitFull(u.id)).qs, hits = new Map(); for (const d of await parts(book.text[u.text])) for (const L of asksIn(d, qs).values()) for (const q of L) hits.set(q, (hits.get(q) || 0) + 1); for (const q of qs) { assert.equal(hits.get(q) || 0, q.at ? 1 : 0, `${u.id}：${q.q}`); n++; } }
  assert.ok(n > 250, n);
});
test('記號不帶文字，課文的句子編號不變', async () => {
  const u = await unitFull('e4-gon'), d = (await parts(book.text.gon))[0], opt = { id: 'gon', g: 4, y: 'e4' }, bare = String(body(d, opt)), marked = String(body(d, { ...opt, asks: u.qs })), M = /<button class="hatsu"[^>]*><\/button>/g;
  assert.ok(marked.match(M).length >= 4); assert.equal(marked.replace(M, ''), bare);
});
test('總覽頁的連結都有這一課，十六篇齊全', () => {
  const h = String(S.stageOverview()) + String(S.readRoute()), ids = [...h.matchAll(/#u-([\w-]+)/g)].map(x => x[1]); assert.ok(ids.length >= 32); for (const i of ids) assert.ok(book.unit[i], i); assert.equal(String(S.readRoute()).match(/<li>/g).length, 16);
});
test.after(() => { setTimeout(() => process.exit(process.exitCode), 200); }); // cloud.js 的輪詢計時器會令程序一直開着
