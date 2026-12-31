// 本機開發和瀏覽器測試：假 OpenAI ＋ 後端 ＋ 網頁，三樣一次啟動。不會連到外面，也不收費。
//   node dev.mjs            資料放在暫存目錄，重開後仍在
//   node dev.mjs --fresh    清空資料，由設定登入開始
//   node dev.mjs --reset    保留資料，重新發設定碼
// 環境變數：PORT（後端 8787）、WEB_PORT（網頁 8124）、MOCK_PORT（假 OpenAI 8788）、DEV_DIR、SETUP_CODE（固定設定碼，給自動測試用）、GOOGLE=1（用 Google 登入，假 Google 在 GOOGLE_PORT，預設 8789）、CLAUDE=1（連第二位老師也開着，同樣是假的）
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { start } from './lib/server.mjs';
import { fileStore } from './lib/store.mjs';
import { createGoogleMock, googleEnv } from './test/mock-google.mjs';
import { createMock } from './test/mock-openai.mjs';

const num = (k, or) => Number(process.env[k]) || or, API = num('PORT', 8787), WEB = num('WEB_PORT', 8124), MOCK = num('MOCK_PORT', 8788);
const root = resolve(fileURLToPath(new URL('..', import.meta.url))), dir = resolve(process.env.DEV_DIR || join(tmpdir(), 'kokugo16-dev-' + API)), site = `http://localhost:${WEB}`;
if (process.argv.includes('--fresh')) await rm(dir, { recursive: true, force: true });

const store = await fileStore(dir), owner = await store.get('auth/state'), invite = !owner || process.argv.includes('--reset'), code = process.env.SETUP_CODE || randomBytes(32).toString('base64url');
const google = process.env.GOOGLE ? await createGoogleMock({ port: num('GOOGLE_PORT', 8789) }) : null;
const cfg = loadConfig({
  STORE: 'file:' + dir, ORIGIN: site, RP_ID: 'localhost', OPENAI_API_KEY: 'sk-mock', SERVER_SECRET: 'local-development-only-local-development-only', OPENAI_BASE: `http://127.0.0.1:${MOCK}`, ...(process.env.CLAUDE && { ANTHROPIC_API_KEY: 'sk-ant-mock', ANTHROPIC_BASE: `http://127.0.0.1:${MOCK}` }), PORT: String(API), ...(google && googleEnv(google.url)),
  ...(invite && { SETUP_HASH: createHash('sha256').update(code).digest('hex'), SETUP_UNTIL: String(Math.floor(Date.now() / 1000) + 3600) }),
});
const mock = await createMock({ port: MOCK, pace: 12 }), back = await start({ ...cfg, loose: true }, { store, host: '127.0.0.1' });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.gz': 'application/gzip', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
/** 正式網址有 /kokugo-16/ 這一層，本機也用同一層，寫錯絕對路徑時才會發現 */
const page = site + '/kokugo-16/';
/** 正式的 CSP 只准連到 Cloud Run；本機要加上本地後端。埠號經 k16-dev 告訴 js/cloud-config.js */
const loosen = html => html.replace(/<head>/i, m => `${m}\n<meta name="k16-dev" content="${API}">`).replace(/(connect-src)([^;"]*)/g, (_, k, v) => `${k}${v.replace(/\s*'none'/, '').trimEnd()} http://localhost:${API} http://127.0.0.1:${API}`);
const web = createServer(async (req, res) => {
  const end = (n, t) => { res.writeHead(n, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(t); };
  try {
    let p = decodeURIComponent(new URL(req.url, site).pathname).replace(/^\/kokugo-16(?=\/)/, ''); if (p.endsWith('/')) p += 'index.html'; const file = join(root, p);
    if (!file.startsWith(root + sep) || /(^|[\\/])(\.|node_modules)/.test(p) || p.startsWith('/server/')) return end(404, 'not found'); const s = await stat(file); if (!s.isFile()) return end(404, 'not found');
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store');
    if (/(^|\/)(index|signin)\.html$/.test(p)) return res.end(loosen(await readFile(file, 'utf8')));
    res.setHeader('Content-Length', s.size); req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res);
  } catch { end(404, 'not found'); }
});
await new Promise((ok, no) => { web.once('error', no); web.listen(WEB, '127.0.0.1', ok); });

console.log(`網頁    ${page}\n後端    http://localhost:${API}\n假 OpenAI ${mock.url}\n資料    ${dir}`);
if (google) console.log('登入    用假的 Google 帳戶，已經有擁有者'); else console.log(invite ? `設定登入 ${page}#setup-${code}` : '已經有擁有者；要重新設定就加 --reset，要清空就加 --fresh');
const stop = async () => { web.close(); web.closeAllConnections(); await back.close(1000); await mock.close(); await google?.close(); process.exit(0); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
