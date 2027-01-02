import { fail } from './errors.mjs';
import { dataKey } from './store.mjs';
import { isObj } from './util.mjs';

/** 例：prefs、srs-3、log-2026-12、ai/karte、lists/own/<id>。lists 之下的名稱可以是任何文字，因為生詞以詞本身做名 */
export const DATA_PATH = /^(?:lists\/[a-z]{1,12}\/[^/\s]{1,200}|[a-z0-9-]{1,40}(?:\/[A-Za-z0-9._-]{1,120})?)$/;
const MAX = 900 * 1024;

/** 遞迴合併物件，陣列和其他值整個取代。用沒有原型的物件，鍵名叫 __proto__ 也只是普通鍵 */
export function merge(a, b, deep = 0) {
  if (deep > 60) fail('bad_request', 'data is nested too deeply');
  const out = Object.assign(Object.create(null), a);
  for (const k of Object.keys(b)) out[k] = isObj(b[k]) && isObj(out[k]) ? merge(out[k], b[k], deep + 1) : b[k];
  return out;
}

export function dataRoutes(store) {
  return {
    async get(c) {
      const q = c.url.searchParams.get('after'), after = q === null ? 0 : Number(q);
      if (!Number.isInteger(after) || after < 0) fail('bad_request', 'after must be a whole number');
      // 先讀版本號再讀文件：中間有人寫入時，最多令對方下次多讀一次，不會漏
      const rev = (await store.get('meta/rev'))?.rev ?? 0, all = await store.since(after > rev ? 0 : after), docs = {}, gone = [];
      for (const d of all) if (!d.gone) Object.defineProperty(docs, d.path, { value: { rev: d.rev, data: d.data }, enumerable: true }); else if (after && after <= rev) gone.push(d.path);
      return { rev, docs, gone };
    },
    async post(c) {
      const { ops } = await c.json(9 * 1024 * 1024); // Firestore 一次交易最多 10MB
      if (!Array.isArray(ops) || !ops.length || ops.length > 50) fail('bad_request', 'ops must hold 1 to 50 items');
      for (const o of ops) {
        if (!isObj(o) || !['set', 'merge', 'delete'].includes(o.op)) fail('bad_request', 'unknown op');
        if (typeof o.path !== 'string' || !DATA_PATH.test(o.path)) fail('bad_request', 'malformed path');
        if (o.op !== 'delete' && !isObj(o.data)) fail('bad_request', 'data must be an object');
        if (o.base !== undefined && !(Number.isSafeInteger(o.base) && o.base >= 0)) fail('bad_request', 'base must be a whole number');
      }
      return store.tx(async t => {
        const now = new Map(), was = new Map(); for (const o of ops) now.set(o.path, null);
        const head = await t.get('meta/rev'); await Promise.all([...now.keys()].map(async p => { const d = await t.get(dataKey(p)); if (d && !d.gone) { was.set(p, d.rev); now.set(p, d.data); } }));
        // 離線很久的裝置，手上的可能是舊版：對方沒有見過現有這一版就不寫，交回去合併。已刪除的不算，改動比刪除重要
        const stale = new Set(ops.filter(o => o.base !== undefined && was.get(o.path) > o.base).map(o => o.path)); for (const p of stale) now.delete(p);
        if (!now.size) return { rev: head.rev, stale: [...stale] };
        const rev = (head?.rev ?? 0) + 1;
        for (const o of ops) {
          if (stale.has(o.path)) continue;
          if (o.op === 'merge' && !now.get(o.path)) fail('not_found', 'a document to merge into does not exist');
          now.set(o.path, o.op === 'delete' ? null : o.op === 'set' ? o.data : merge(now.get(o.path), o.data));
        }
        let total = 0;
        for (const [path, data] of now) {
          if (data) {
            const bytes = Buffer.byteLength(JSON.stringify(data));
            if (bytes > MAX) fail('too_large', 'a document is larger than 900 KB');
            total += bytes;
            if (total > 9 * 1024 * 1024) fail('too_large', 'batch data exceeds 9 MB');
          }
          t.set(dataKey(path), data ? { path, rev, data } : { path, rev, gone: true });
        }
        t.set('meta/rev', { rev }); return { rev, ...(stale.size && { stale: [...stale] }) };
      });
    },
  };
}
