import { createServer } from 'node:http';
import { createApp } from './app.mjs';
import { openMedia } from './media.mjs';
import { openStore } from './store.mjs';

export async function start(cfg, deps = {}) {
  const store = deps.store ?? await openStore(cfg), app = createApp(cfg, { store, media: deps.media ?? openMedia(cfg), ...deps });
  const server = createServer({ requestTimeout: 330000, headersTimeout: 20000, maxHeaderSize: 32768 }, (q, s) => { app.handle(q, s); });
  server.keepAliveTimeout = 620000; // 要比 Google 前端的閒置時間長，否則會偶然出現 503
  await new Promise((ok, no) => { server.once('error', no); server.listen(cfg.port, deps.host, ok); });
  let closing = null;
  return {
    port: server.address().port, app, store,
    close: wait => (closing ??= (async () => { const gone = new Promise(ok => server.close(ok)); server.closeIdleConnections(); await app.close(wait); server.closeAllConnections(); await gone; })()),
  };
}
