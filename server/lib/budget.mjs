import { fail } from './errors.mjs';
import { day, token } from './util.mjs';

const CAP = 200, money = x => Math.round(x * 1e6) / 1e6;
const fresh = () => ({ usd: 0, holds: {}, tasks: {}, models: {}, days: {}, settled: {} });
const add = (box, k, x) => { box[k] = money(Math.max(0, (Object.hasOwn(box, k) ? box[k] : 0) + x)); }; // 標籤可以是 constructor

/** 每月用量。先「預留」估計金額才送出請求，完結後換成實數；同時送出多個請求也不會一起衝過上限 */
export function createBudget({ store, cfg, now }) {
  const key = m => 'usage/' + m;
  const month = () => day(now()).slice(0, 7);
  /** 部署程式和網頁都可以設上限，以時間較新的為準 */
  const capOf = saved => (saved && saved.at >= cfg.limitAt ? saved.usd : cfg.limitUsd || saved?.usd || CAP);
  const held = (u, t) => { let s = 0; for (const [id, h] of Object.entries(u.holds)) h.until <= t ? delete u.holds[id] : s += h.usd; return s; };
  /** 在別人的交易裏記一筆；amount 可以是負數（把高估的改回來） */
  const book = (u, { usd = 0, task = 'other', model = '' }) => { if (!Number.isFinite(usd) || !usd) return; u.usd = money(Math.max(0, u.usd + usd)); add(u.tasks, task, usd); if (model) add(u.models, model, usd); add(u.days, day(now()), usd); };

  const api = {
    month, key, fresh, held, book, capOf,
    /** 預留；不夠就丟出 budget。ttl 之後自動作廢，免得後端中途死掉時永遠佔着額度 */
    async reserve(usd, ttl = 15 * 60000) {
      if (!Number.isFinite(usd) || usd < 0) fail('internal', 'invalid reserve amount');
      const id = token(9), m = month();
      await store.tx(async t => {
        const u = await t.get(key(m)) ?? fresh(), cap = capOf(await t.get('meta/limit')), at = now();
        if (u.usd + held(u, at) + usd > cap) fail('budget', 'monthly spending limit reached');
        u.holds[id] = { usd: money(usd), until: at + ttl }; t.set(key(m), u);
      });
      return { id, m, usd };
    },
    async settle(h, spent) {
      for (let i = 0; ; i++) try {
        return await store.tx(async t => {
          const at = now(), m = month(), u = await t.get(key(m)) ?? fresh(), old = h.m === m ? u : await t.get(key(h.m));
          u.settled ??= {}; for (const [k, until] of Object.entries(u.settled)) if (until <= at) delete u.settled[k];
          if (Object.hasOwn(u.settled, h.id)) return; // 重試前上一次交易已經成功，不重複入帳
          if (old) delete old.holds[h.id];
          book(u, spent); u.settled[h.id] = at + 3600000;
          t.set(key(m), u); if (old && old !== u) t.set(key(h.m), old);
        });
      } catch (e) { if (i >= 3) throw e; await new Promise(ok => setTimeout(ok, 200 * 4 ** i)); }
    },
    async view() {
      const m = month(), [u, saved] = await Promise.all([store.get(key(m)), store.get('meta/limit')]), { usd, tasks, models, days } = u ?? fresh();
      return { month: m, usd, cap: capOf(saved), tasks, models, days };
    },
    async setLimit(usd) { await store.tx(async t => { t.set('meta/limit', { usd, at: now() }); }); },
  };
  return api;
}
