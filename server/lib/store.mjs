import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gate, sha } from './util.mjs';

// 資料庫只當作「鍵 → JSON」用，所有規則寫在上層，兩種實作才會行為一致。
//   get(key)            → 物件或 null
//   tx(async t => …)    → t.get / t.set / t.del，全部成功或全部不做；先讀後寫；函數可能重跑，不可以有副作用
//   since(rev)          → data 集合裏 rev 較新的文件
// 鍵是「集合/名稱」。內容以 JSON 文字存放：Firestore 不接受陣列裏的陣列，逐欄索引又會令上千張卡的文件寫不進去。

class Tx {
  constructor(read) { this.read = read; this.w = new Map(); }
  async get(k) { if (this.w.size) throw new Error('read after write in a transaction'); return this.read(k); }
  set(k, v) { this.w.set(k, structuredClone(v)); }
  del(k) { this.w.set(k, null); }
}

/** 單機測試用：全部放在一個 JSON 檔，寫入時先寫暫存檔再改名 */
export async function fileStore(dir, { twice = false } = {}) {
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'db.json'); let all = new Map(), tail = Promise.resolve();
  try { all = new Map(Object.entries(JSON.parse(await readFile(file, 'utf8')))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const read = k => { const s = all.get(k); return s === undefined ? null : JSON.parse(s); };
  const line = f => { const p = tail.then(f); tail = p.catch(() => {}); return p; };
  return {
    get: async k => read(k),
    tx: f => line(async () => {
      // twice：模擬 Firestore 因衝突而重跑，測試用來抓出有副作用的交易
      if (twice) try { await f(new Tx(async k => read(k))); } catch { /* 第一次的結果不要 */ }
      const t = new Tx(async k => read(k)), out = await f(t);
      if (t.w.size) {
        const next = new Map(all); for (const [k, v] of t.w) v === null ? next.delete(k) : next.set(k, JSON.stringify(v));
        await writeFile(file + '.tmp', JSON.stringify(Object.fromEntries(next)), { mode: 0o600 }); await rename(file + '.tmp', file); all = next;
      }
      return out;
    }),
    since: async rev => [...all.keys()].filter(k => k.startsWith('data/')).map(read).filter(d => d.rev > rev),
    close: () => tail,
  };
}

/** 正式環境。db 可以由測試傳入 */
export async function fireStore(databaseId, db) {
  if (!db) { const { Firestore } = await import('@google-cloud/firestore'); db = new Firestore({ databaseId, preferRest: true }); } // REST 令冷啟動快得多
  const ref = k => { const i = k.indexOf('/'); return db.collection(k.slice(0, i)).doc(k.slice(i + 1)); };
  // 全部交易都會碰到用量或登入那一份文件。同一個實例內排隊做，免得互相衝突後各等一兩秒重試；不同實例之間由 Firestore 處理
  const line = gate(1);
  const open = s => (s.exists ? JSON.parse(s.data().j) : null);
  return {
    get: async k => open(await ref(k).get()),
    tx: f => line(() => db.runTransaction(async x => {
      const t = new Tx(async k => open(await x.get(ref(k)))), out = await f(t);
      for (const [k, v] of t.w) v === null ? x.delete(ref(k)) : x.set(ref(k), k.startsWith('data/') ? { rev: v.rev, j: JSON.stringify(v) } : { j: JSON.stringify(v) });
      return out;
    }, { maxAttempts: 12 })),
    since: async rev => (await db.collection('data').where('rev', '>', rev).get()).docs.map(open),
    close: async () => { await db.terminate?.(); },
  };
}
export const openStore = cfg => (cfg.dir ? fileStore(cfg.dir) : fireStore(cfg.firestore));
/** 路徑可以有斜線和二百個漢字，超出 Firestore 文件名的限制，所以用雜湊做名 */
export const dataKey = path => 'data/' + sha(path);
