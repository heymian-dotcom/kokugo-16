import { loadConfig } from './lib/config.mjs';
import { start } from './lib/server.mjs';

const say = o => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
let cfg; try { cfg = loadConfig(); } catch (e) { say({ kind: 'config', severity: 'ERROR', message: e.message }); process.exit(1); }
const s = await start(cfg);
say({ kind: 'start', port: s.port, version: cfg.version });
// Cloud Run 停止實例前給十秒；7 秒等待加 1.5 秒收尾留有餘裕
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { say({ kind: 'stop' }); s.close(7000).then(() => process.exit(0), () => process.exit(1)); });
process.on('unhandledRejection', e => say({ kind: 'crash', severity: 'ERROR', name: String(e?.name), code: String(e?.code ?? '') }));
