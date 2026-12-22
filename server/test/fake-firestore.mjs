import { createServer } from 'node:http';
/*
 * 假的 Firestore REST 伺服器，只有後端用到的五個方法。用來令真的 @google-cloud/firestore 走完整條路：
 * 編碼、交易、衝突重試、查詢。交易按讀過的版本核對（樂觀鎖），有衝突就回 ABORTED。
 */
export async function fakeFirestore() {
  const docs = new Map(), open = new Map(), log = []; let clock = 1, ids = 0; const at = n => new Date(1766394000000 + n).toISOString();
  const s = createServer(async (req, res) => {
    const box = []; for await (const c of req) box.push(c); const b = JSON.parse(Buffer.concat(box).toString() || '{}'), m = req.url.split('?')[0].split(':').pop(); log.push({ m, url: decodeURIComponent(req.url.split('?')[0]) });
    const out = v => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(v)); }, no = (code, status) => { res.statusCode = code; out({ error: { code, message: status, status } }); };
    const begin = () => { const id = Buffer.from('tx' + ++ids).toString('base64'); open.set(id, new Map()); return id; };
    if (m === 'beginTransaction') return out({ transaction: begin() }); if (m === 'rollback') { open.delete(b.transaction); return out({}); }
    if (m === 'batchGet') {
      const list = []; let tx = b.transaction; if (b.newTransaction) { tx = begin(); list.push({ transaction: tx }); }
      for (const n of b.documents) { const d = docs.get(n); if (tx) open.get(tx).set(n, d?.v ?? 0); list.push(d ? { found: { name: n, fields: d.fields, createTime: at(d.v), updateTime: at(d.v) }, readTime: at(clock) } : { missing: n, readTime: at(clock) }); }
      await new Promise(ok => setTimeout(ok, 2)); return out(list);
    }
    if (m === 'commit') {
      if (b.transaction) { const seen = open.get(b.transaction); open.delete(b.transaction); if (!seen) return no(400, 'INVALID_ARGUMENT'); for (const [n, v] of seen) if ((docs.get(n)?.v ?? 0) !== v) return no(409, 'ABORTED'); }
      clock++; for (const w of b.writes ?? []) if (w.delete) docs.delete(w.delete); else { const size = JSON.stringify(w.update.fields).length; if (size > 4e6) return no(400, 'INVALID_ARGUMENT'); docs.set(w.update.name, { v: clock, fields: w.update.fields }); }
      return out({ writeResults: (b.writes ?? []).map(() => ({ updateTime: at(clock) })), commitTime: at(clock) });
    }
    if (m === 'runQuery') { const q = b.structuredQuery, f = q.where.fieldFilter, n = Number(f.value.integerValue ?? f.value.doubleValue); if (f.op !== 'GREATER_THAN' && f.op !== 3) return no(400, 'INVALID_ARGUMENT'); const got = [...docs].filter(([k, d]) => k.includes(`/documents/${q.from[0].collectionId}/`) && Number(d.fields[f.field.fieldPath]?.integerValue) > n); return out(got.length ? got.map(([k, d]) => ({ document: { name: k, fields: d.fields, createTime: at(d.v), updateTime: at(d.v) }, readTime: at(clock) })) : [{ readTime: at(clock) }]); }
    no(404, 'NOT_FOUND');
  });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok)); return { port: s.address().port, docs, log, close: () => { s.closeAllConnections(); s.close(); } };
}
/** 真的 SDK 接到假伺服器；憑證是臨時產生的，不會連到外面 */
export async function fakeDb(port) {
  const { Firestore } = await import('@google-cloud/firestore'), { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  return new Firestore({ projectId: 'demo', databaseId: 'kokugo', preferRest: true, host: '127.0.0.1', port, ssl: false, credentials: { client_email: 'test@demo.iam.gserviceaccount.com', private_key: privateKey } });
}
