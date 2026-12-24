import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const OPENAI = 'https://api.openai.com', ANTHROPIC = 'https://api.anthropic.com';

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
  const base = (env.OPENAI_BASE || OPENAI).replace(/\/+$/, '');
  // 正式環境不准改上游網址，否則一個設錯的變數就會把金鑰送給別人
  if (base !== OPENAI && !dir) throw new Error('OPENAI_BASE is only allowed with STORE=file:');
  const base2 = (env.ANTHROPIC_BASE || ANTHROPIC).replace(/\/+$/, ''); if (base2 !== ANTHROPIC && !dir) throw new Error('ANTHROPIC_BASE is only allowed with STORE=file:');
  const hash = (env.SETUP_HASH || '').trim().toLowerCase();
  if (hash && !/^[0-9a-f]{64}$/.test(hash)) throw new Error('SETUP_HASH must be a SHA-256 in hex');
  return {
    key: (env.OPENAI_API_KEY || '').trim(), secret, origin, rpId, dir,
    firestore: env.FIRESTORE_DB || '(default)', bucket: (env.BUCKET || '').trim(), openai: base,
    claudeKey: (env.ANTHROPIC_API_KEY || '').trim(), anthropic: base2, // 可以沒有；沒有就只用 OpenAI
    setupHash: hash, setupUntil: num('SETUP_UNTIL') * 1000, limitUsd: num('LIMIT_USD'), limitAt: num('LIMIT_AT') * 1000,
    port: num('PORT') || 8080, version: VERSION,
    proxied: !!env.K_SERVICE, // 在 Cloud Run 上，X-Forwarded-For 最後一項由 Google 加上，可以相信
  };
}
