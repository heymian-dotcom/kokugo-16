import { createAuth } from './auth.mjs';
import { createBudget } from './budget.mjs';
import { CLAUDE, createClaude } from './claude.mjs';
import { dataRoutes } from './data.mjs';
import { Fail, fail } from './errors.mjs';
import { createHearing } from './hearing.mjs';
import { clientIp, limiter, readBody, readJson, router, sendJson } from './http.mjs';
import { createImages } from './images.mjs';
import { createLive } from './live.mjs';
import { mediaRoutes } from './media.mjs';
import { createUpstream } from './openai.mjs';
import { createRespond } from './respond.mjs';
import { createSpeak } from './speak.mjs';
import { createStatic } from './static.mjs';

const MIN = 60000;
/** 全部依賴由外面傳入，測試可以換掉時鐘、資料庫和日誌 */
export function createApp(cfg, { store, media, now = Date.now, log = o => console.log(JSON.stringify(o)), pingMs }) {
  const up = createUpstream(cfg), budget = createBudget({ store, cfg, now }), auth = createAuth({ cfg, store, now });
  const say = o => log({ t: new Date(now()).toISOString(), ...o });
  const live = createLive({ up, budget, store, now, log: say }), files = mediaRoutes(media), data = dataRoutes(store);
  const speak = createSpeak({ up, budget, media, store, now, log: say }), image = createImages({ up, budget, media, now });
  const web = cfg.webDir ? createStatic(cfg.webDir, cfg.version) : null;
  const origins = cfg.origins ?? new Set([cfg.origin]);
  const webHosts = cfg.webHosts ?? new Set([new URL(cfg.origin).host.toLowerCase()]);
  const hit = limiter(now), busy = new Set(); let models = { until: 0, ids: null };
  const usage = () => budget.view();
  const lobby = []; // 未登入而內容未收齊的請求
  /** 登入類的 body 很小，瀏覽器一次過送完。慢慢送的會佔住連線名額，滿了就請等得最久的先走，擁有者仍然進得來 */
  async function small(req) { lobby.push(req); if (lobby.length > 20) lobby.shift().destroy(); try { return await readJson(req, 64 * 1024, 10000); } finally { const i = lobby.indexOf(req); if (i >= 0) lobby.splice(i, 1); } }

  // 公開的端點；其餘全部要登入。陌生人的請求在這裏做的事，不可以比回覆「太頻密」更費力
  const open = {
    'GET /v1/status': async () => ({ ok: true, ...await auth.ready(), version: cfg.version }),
    'POST /v1/setup/options': async c => auth.setupOptions(await c.json()),
    'POST /v1/setup/finish': async c => auth.setupFinish(await c.json()),
    'POST /v1/login/options': async () => auth.loginOptions(),
    'POST /v1/login/finish': async c => auth.loginFinish(await c.json()),
    'POST /v1/google/login': async c => auth.googleLogin(await c.json()),
  };
  const mine = {
    'POST /v1/reauth/options': async c => { await c.json(); return auth.reauthOptions(c.me); },
    'POST /v1/reauth/finish': async c => auth.reauthFinish(c.me, await c.json()),
    'POST /v1/google/reauth': async c => auth.googleReauth(c.me, await c.json()),
    'POST /v1/logout': async c => auth.logout(c.me, (await c.json()).all === true),
    'GET /v1/me': async c => ({ ...await auth.who(c.me), usage: await usage(), media: !!media }),
    'POST /v1/passkeys/options': async c => { await c.json(); return auth.passkeyOptions(c.me); },
    'POST /v1/passkeys/finish': async c => auth.passkeyFinish(c.me, await c.json()),
    'DELETE /v1/passkeys/:id': c => auth.passkeyDelete(c.me, c.params.id),
    'DELETE /v1/sessions/:id': c => auth.sessionDelete(c.me, c.params.id),
    'POST /v1/password': async c => auth.password(c.me, await c.json()),
    'GET /v1/models': async c => {
      if (!models.ids || models.until < now()) { const r = await up.call('/v1/models', { method: 'GET', wait: 20000, signal: c.signal }); models = { ids: (r.data ?? []).map(m => m?.id).filter(x => typeof x === 'string').sort(), until: now() + 60 * MIN }; }
      return cfg.claudeKey ? [...models.ids, CLAUDE] : models.ids; // 網頁由這一項知道有沒有第二位老師
    },
    'POST /v1/respond': createRespond({ up, budget, pingMs }),
    'POST /v1/claude': createClaude({ cfg, budget, pingMs }),
    'POST /v1/speak': speak,
    'POST /v1/transcribe': createHearing({ up, budget }),
    'POST /v1/image': image,
    'POST /v1/live': live.start, 'POST /v1/live/:id/beat': live.beat, 'POST /v1/live/:id/end': live.end,
    'GET /v1/media/:id': files.get, 'PUT /v1/media': files.put, 'DELETE /v1/media/:id': files.del,
    'GET /v1/data': data.get, 'POST /v1/data': data.post,
    'GET /v1/usage': usage,
    'PUT /v1/limit': async c => {
      const { usd } = await c.json(); if (!Number.isFinite(usd) || usd < 0 || usd > 10000) fail('bad_request', 'usd must be a number from 0 to 10000', { param: 'usd' });
      if (usd > (await usage()).cap) { auth.needFresh(c.me); await auth.note(c.me, 'limit_raised'); } await budget.setLimit(Math.round(usd * 100) / 100); return usage();
    },
  };
  const find = router({ ...open, ...mine });

  async function handle(req, res) {
    const at = Date.now(), url = URL.parse(req.url, 'http://x'), abort = new AbortController(), note = {}; let name = '(unknown)';
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    res.on('error', () => {});
    const job = { abort, req }; busy.add(job);
    try {
      if (url && web && !url.pathname.startsWith('/v1/') && (req.method === 'GET' || req.method === 'HEAD')) {
        name = await web(req, res, url.pathname);
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Vary', 'Origin');
      if (!url) fail('bad_request', 'malformed path');
      const origin = req.headers.origin;
      const host = String(req.headers.host || '').trim().toLowerCase();
      const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      // 同源部署時，瀏覽器的同源 GET 不會送 Origin，只放行核對過 Host 且非跨站（Sec-Fetch-Site 為空或 same-origin）的 GET/HEAD
      const sameOriginGet = !!web && origin === undefined && (req.method === 'GET' || req.method === 'HEAD') && webHosts.has(host) && (!sfs || sfs === 'same-origin');
      if (origin !== undefined && origins.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
      // 瀏覽器跨網域一定會送 Origin。沒有 Origin 的只准查狀態，給部署程式檢查用
      else if (!sameOriginGet && (origin !== undefined || url.pathname !== '/v1/status')) fail('forbidden', 'this origin is not allowed');
      const r = find(req.method, url.pathname); name = r.name;
      if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Max-Age', '7200'); res.writeHead(204); res.end(); return; }
      if (!r.h) fail('not_found', r.known ? 'method not supported here' : 'no such endpoint');
      const ip = clientIp(req, cfg.proxied), key = `${req.method} ${name}`, public_ = Object.hasOwn(open, key);
      // 只按 IP，不設全局上限：全局的名額很容易被人用大量 IP 佔滿，擁有者就登入不到。loose：本機的瀏覽器測試會反覆登入
      if (public_) { const st = name === '/v1/status', n = cfg.loose ? 100 : 1; hit((st ? 's ' : 'a ') + ip, (st ? 120 : 40) * n, st ? MIN : 10 * MIN); }
      const c = { req, res, url, params: r.params, note, signal: abort.signal, json: public_ ? () => small(req) : (max = 64 * 1024) => readJson(req, max), raw: max => readBody(req, max) };
      if (!public_) {
        // 先擋已超限的失敗 IP 再讀資料庫，避免過期 token 反覆刷 Firestore；先核對登入才讀 body
        hit.check('t ' + ip, 60);
        try { c.me = await auth.session(req.headers.authorization); } catch (e) { if (e.code === 'login_required') hit('t ' + ip, 60, MIN); throw e; }
        await live.sweep();
      }
      const out = await r.h(c); if (out !== undefined && !res.headersSent) await sendJson(req, res, 200, out);
    } catch (e) {
      if (e.gone || abort.signal.aborted) { note.err = 'aborted'; if (!res.headersSent && !res.destroyed) res.destroy(); }
      else {
        const f = e instanceof Fail ? e : new Fail('internal', 'internal error'); note.err = f.code; if (f.extra.upstream) note.up = f.extra.upstream; if (f.extra.param) note.param = f.extra.param;
        // 訊息可能夾帶內容，所以只記錯誤種類和程式位置
        if (f !== e) say({ kind: 'crash', severity: 'ERROR', name: String(e?.name).slice(0, 40), code: String(e?.code ?? '').slice(0, 40), at: String(e?.stack ?? '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 4).map(l => l.trim().replace(/\(?(file:\/\/)?\/\S*\/(?=[^/]+$)/, '')) });
        if (!res.headersSent) { if (f.extra.retry) res.setHeader('Retry-After', String(f.extra.retry)); await sendJson(req, res, f.status, f.body()).catch(() => res.destroy()); } else if (!res.writableEnded) res.destroy();
      }
    } finally {
      busy.delete(job); if (typeof note.usd === 'number') note.usd = Math.round(note.usd * 1e6) / 1e6;
      if (req.method !== 'OPTIONS') say({ m: req.method, path: name, status: res.headersSent ? res.statusCode : 0, ms: Date.now() - at, ...note });
    }
  }
  return {
    handle, store,
    /** 優雅關機：等進行中的請求；到時仍未完就中止，讓它們記好帳 */
    async close(wait = 8000) {
      const end = Date.now() + wait; while (busy.size && Date.now() < end) await new Promise(ok => setTimeout(ok, 50));
      for (const j of busy) j.abort.abort(); const last = Date.now() + 1500; while (busy.size && Date.now() < last) await new Promise(ok => setTimeout(ok, 25));
      await live.close(); await store.close?.();
    },
  };
}
