import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const OPENAI = 'https://api.openai.com', ANTHROPIC = 'https://api.anthropic.com', CERTS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/** 由環境變數讀設定。缺了登入必需的東西就不啟動，免得帶着半套保護上線 */
export function loadConfig(env = process.env) {
  const need = k => { const v = (env[k] || '').trim(); if (!v) throw new Error(`missing environment variable ${k}`); return v; };
  const num = k => { const v = Number(env[k]); return Number.isFinite(v) && v > 0 ? v : 0; };
  const store = need('STORE'), dir = store.startsWith('file:') ? resolve(store.slice(5)) : '';
  if (store !== 'firestore' && !dir) throw new Error('STORE must be "firestore" or "file:<dir>"');
  const secret = need('SERVER_SECRET'); if (secret.length < 32) throw new Error('SERVER_SECRET is too short');
  const origin = need('ORIGIN').replace(/\/+$/, ''), rpId = need('RP_ID'), u = new URL(origin);
  if (u.origin !== origin) throw new Error('ORIGIN must be scheme://host only');
  if (u.hostname !== rpId && !u.hostname.endsWith('.' + rpId)) throw new Error('RP_ID does not match ORIGIN');
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('ORIGIN must be https');
  const origins = new Set([origin]), webHosts = new Set([u.host.toLowerCase()]);
  for (const raw of (env.EXTRA_ORIGINS || '').split(/[\s,]+/).map(s => s.trim().replace(/\/+$/, '')).filter(Boolean)) {
    const eu = new URL(raw);
    if (eu.origin !== raw) throw new Error('EXTRA_ORIGINS entries must be scheme://host only');
    if (eu.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(eu.hostname)) throw new Error('EXTRA_ORIGINS must be https');
    origins.add(raw); webHosts.add(eu.host.toLowerCase());
  }
  const webDir = (env.WEB_DIR || '').trim() ? resolve(env.WEB_DIR.trim()) : '';
  const base = (env.OPENAI_BASE || OPENAI).replace(/\/+$/, '');
  // 正式環境不准改上游網址，否則一個設錯的變數就會把金鑰送給別人
  if (base !== OPENAI && !dir) throw new Error('OPENAI_BASE is only allowed with STORE=file:');
  const base2 = (env.ANTHROPIC_BASE || ANTHROPIC).replace(/\/+$/, ''); if (base2 !== ANTHROPIC && !dir) throw new Error('ANTHROPIC_BASE is only allowed with STORE=file:');
  const hash = (env.SETUP_HASH || '').trim().toLowerCase();
  if (hash && !/^[0-9a-f]{64}$/.test(hash)) throw new Error('SETUP_HASH must be a SHA-256 in hex');
  const certs = env.GOOGLE_CERTS || CERTS; if (certs !== CERTS && !dir) throw new Error('GOOGLE_CERTS is only allowed with STORE=file:');
  return {
    key: (env.OPENAI_API_KEY || '').trim(), secret, origin, origins, webHosts, webDir, rpId, dir,
    firestore: env.FIRESTORE_DB || '(default)', bucket: (env.BUCKET || '').trim(), openai: base,
    claudeKey: (env.ANTHROPIC_API_KEY || '').trim(), anthropic: base2, // 可以沒有；沒有就只用 OpenAI
    google: google(env), certs,
    setupHash: hash, setupUntil: num('SETUP_UNTIL') * 1000, limitUsd: num('LIMIT_USD'), limitAt: num('LIMIT_AT') * 1000,
    port: num('PORT') || 8080, version: VERSION,
    proxied: !!env.K_SERVICE, // 在 Cloud Run 上，X-Forwarded-For 最後一項由 Google 加上，可以相信
  };
}

/** Google 登入。四項要齊才開；只有一部分就不啟動，免得以為開了。apiKey 是 Firebase 網頁設定，本來就是公開的，不是秘密 */
function google(env) {
  const [email, project, apiKey, authDomain] = ['OWNER_EMAIL', 'FIREBASE_PROJECT', 'FIREBASE_KEY', 'FIREBASE_DOMAIN'].map(k => (env[k] || '').trim());
  if (!email && !project && !apiKey && !authDomain) return null;
  if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) throw new Error('OWNER_EMAIL is missing or malformed');
  if (!/^[a-z][a-z0-9-]{4,29}$/.test(project) || !/^[\w-]{20,100}$/.test(apiKey) || !/^[a-z0-9-]+\.(firebaseapp\.com|web\.app)$/.test(authDomain)) throw new Error('the FIREBASE_ settings are missing or malformed');
  return { email: email.toLowerCase(), project, web: { apiKey, authDomain, projectId: project } };
}
