import assert from 'node:assert/strict';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { loadConfig } from '../lib/config.mjs';
import { boot, ORIGIN } from './kit.mjs';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CLOUD_ORIGIN = 'https://kokugo.cloud.run';

function rawHttp(baseUrl, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const u = new URL(path, baseUrl);
    const req = request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    req.on('error', no);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe('EXTRA_ORIGINS 與 WEB_DIR 設定', () => {
  const base = { SERVER_SECRET: 's'.repeat(43), ORIGIN: 'https://heymian-dotcom.github.io', RP_ID: 'heymian-dotcom.github.io', STORE: 'firestore' };
  test('接受空白或逗號分隔的 HTTPS 來源，並拒絕無效值', () => {
    const c1 = loadConfig({ ...base, EXTRA_ORIGINS: 'https://kokugo.cloud.run https://kokugo-ai-280226917634.asia-northeast1.run.app/', WEB_DIR: REPO });
    assert.ok(c1.origins.has('https://heymian-dotcom.github.io'));
    assert.ok(c1.origins.has('https://kokugo.cloud.run'));
    assert.ok(c1.origins.has('https://kokugo-ai-280226917634.asia-northeast1.run.app'));
    assert.ok(c1.webHosts.has('kokugo.cloud.run'));
    assert.equal(c1.webDir, REPO);

    const c2 = loadConfig({ ...base, EXTRA_ORIGINS: 'https://a.cloud.run,https://b.cloud.run' });
    assert.equal(c2.origins.size, 3);

    for (const bad of ['http://kokugo.cloud.run', 'https://kokugo.cloud.run/path', 'not-a-url']) {
      assert.throws(() => loadConfig({ ...base, EXTRA_ORIGINS: bad }), bad);
    }
  });
});

describe('靜態網頁託管與同源 API 保護', () => {
  let k;
  before(async () => {
    k = await boot({ env: { WEB_DIR: REPO, EXTRA_ORIGINS: CLOUD_ORIGIN } });
    await k.setup();
  });
  after(() => k.close());

  test('正常提供公開網頁、壓縮、ETag 304、.gz 不重複壓縮及安全版號端點', async () => {
    const root = await rawHttp(k.url, '/', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(root.status, 200);
    assert.match(root.headers['content-type'], /^text\/html/);
    assert.equal(root.headers['cache-control'], 'no-cache');
    assert.equal(root.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(root.headers['x-frame-options'], 'DENY');
    assert.equal(root.headers['content-encoding'], 'gzip');
    assert.match(gunzipSync(root.buf).toString('utf8'), /kokugo-release/);

    const cached = await rawHttp(k.url, '/', { headers: { 'If-None-Match': root.headers.etag } });
    assert.equal(cached.status, 304);
    assert.equal(cached.buf.length, 0);

    const head = await rawHttp(k.url, '/signin.html', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.buf.length, 0);

    const redir = await rawHttp(k.url, '/kokugo-16/');
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.location, '/');

    const st = await rawHttp(k.url, '/v1/status');
    const pkg = await rawHttp(k.url, '/server/package.json');
    assert.equal(pkg.status, 200);
    assert.deepEqual(JSON.parse(pkg.buf.toString('utf8')), { version: JSON.parse(st.buf.toString('utf8')).version });

    const asset = await rawHttp(k.url, '/js/cloud-config.js', { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(asset.status, 200);
    assert.match(asset.headers['content-type'], /^text\/javascript/);
    assert.equal(asset.headers['cache-control'], 'public, max-age=3600');
    assert.equal(asset.headers['content-encoding'], undefined);
  });

  test('絕不暴露伺服器原始碼、工具、隱藏檔或路徑遍歷', async () => {
    for (const p of ['/server/main.mjs', '/server/lib/config.mjs', '/server/setup.py', '/tools/check.py', '/Dockerfile', '/.git/HEAD', '/css/../server/main.mjs', '/%2e%2e/server/main.mjs']) {
      const r = await rawHttp(k.url, p);
      assert.equal(r.status, 404, p);
    }
    const bad = await rawHttp(k.url, '/%zz');
    assert.equal(bad.status, 400);
  });

  test('多來源 CORS 與同源 GET 規則嚴格生效', async () => {
    const okPrimary = await rawHttp(k.url, '/v1/me', { headers: { Origin: ORIGIN, Authorization: 'Bearer ' + k.token } });
    assert.equal(okPrimary.status, 200);
    assert.equal(okPrimary.headers['access-control-allow-origin'], ORIGIN);

    const okCloud = await rawHttp(k.url, '/v1/me', { headers: { Origin: CLOUD_ORIGIN, Authorization: 'Bearer ' + k.token } });
    assert.equal(okCloud.status, 200);
    assert.equal(okCloud.headers['access-control-allow-origin'], CLOUD_ORIGIN);

    const evil = await rawHttp(k.url, '/v1/me', { headers: { Origin: 'https://evil.example', Authorization: 'Bearer ' + k.token } });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers['access-control-allow-origin'], undefined);

    // 同源 GET（不帶 Origin）：符合 Host 且 Sec-Fetch-Site 為 same-origin 或缺失（iOS 16.0-16.3）才放行
    const sameGet = await rawHttp(k.url, '/v1/me', { headers: { Host: 'kokugo.cloud.run', 'Sec-Fetch-Site': 'same-origin', Authorization: 'Bearer ' + k.token } });
    assert.equal(sameGet.status, 200);
    assert.equal(sameGet.headers['access-control-allow-origin'], undefined);

    const ios16Get = await rawHttp(k.url, '/v1/me', { headers: { Host: 'kokugo.cloud.run', Authorization: 'Bearer ' + k.token } });
    assert.equal(ios16Get.status, 200);

    const crossSiteGet = await rawHttp(k.url, '/v1/me', { headers: { Host: 'kokugo.cloud.run', 'Sec-Fetch-Site': 'cross-site', Authorization: 'Bearer ' + k.token } });
    assert.equal(crossSiteGet.status, 403);

    const directNavGet = await rawHttp(k.url, '/v1/me', { headers: { Host: 'kokugo.cloud.run', 'Sec-Fetch-Site': 'none', Authorization: 'Bearer ' + k.token } });
    assert.equal(directNavGet.status, 403);

    const wrongHostGet = await rawHttp(k.url, '/v1/me', { headers: { Host: 'evil.example', 'Sec-Fetch-Site': 'same-origin', Authorization: 'Bearer ' + k.token } });
    assert.equal(wrongHostGet.status, 403);

    // 狀態變更請求（POST）就算同 Host 也一定要帶合法 Origin
    const noOriginPost = await rawHttp(k.url, '/v1/login/options', { method: 'POST', headers: { Host: 'kokugo.cloud.run', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(noOriginPost.status, 403);
  });
});
