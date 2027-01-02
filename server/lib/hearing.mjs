import { fail } from './errors.mjs';
import { sniff } from './media.mjs';
import { hearingCost } from './prices.mjs';

const MODEL = 'gpt-transcribe';
const EXT = { 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/flac': 'flac' };
/** 提示詞裏有 < > 或換行會令整個請求被拒，所以先去掉 */
const clean = (s, max) => [...String(s ?? '').replace(/[<>\r\n\p{Cc}]+/gu, ' ').trim()].slice(0, max).join('');

export function createHearing({ up, budget }) {
  return async function transcribe(c) {
    const claim = (c.req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!/^(audio\/[\w.+-]+|video\/(mp4|webm))$/.test(claim)) fail('bad_request', 'the body must be audio');
    const q = c.url.searchParams, lang = q.get('lang') || 'ja'; if (!/^[a-z]{2,3}(-[a-z]{2,4})?$/.test(lang)) fail('bad_request', 'malformed lang');
    const b = await c.raw(24 * 1024 * 1024), type = sniff(b); if (!EXT[type]) fail('bad_request', 'unsupported or damaged audio');
    const form = new FormData(); form.set('model', MODEL); form.set('response_format', 'json'); form.append('languages[]', lang);
    const prompt = clean(q.get('prompt'), 1200); if (prompt) form.set('prompt', prompt);
    for (const k of (q.get('keywords') || '').split(/[,、，]/).map(s => clean(s, 60)).filter(Boolean).slice(0, 100)) form.append('keywords[]', k);
    form.set('file', new Blob([b], { type }), 'audio.' + EXT[type]);
    const pack = new Response(form), body = Buffer.from(await pack.arrayBuffer()), note = { task: 'transcribe', model: MODEL };
    Object.assign(c.note, note); const guess = b.length / (type === 'audio/wav' ? 32000 : 6000), hold = await budget.reserve(hearingCost(guess));
    let usd = 0;
    try {
      const r = await up.call('/v1/audio/transcriptions', { body, headers: { 'Content-Type': pack.headers.get('content-type') }, signal: c.signal, model: MODEL, wait: 280000 });
      const u = r.usage ?? {}; usd = hearingCost(Number.isFinite(u.seconds) ? u.seconds : Number.isFinite(u.input_tokens) ? u.input_tokens / 10 : guess); // 兩種 usage 形狀都接受，聲音每秒 10 個 token
      if (typeof r.text !== 'string') fail('upstream_error', 'OpenAI returned no transcript');
      return { text: r.text };
    } finally { c.note.usd = usd; await budget.settle(hold, { usd, ...note }).catch(() => { c.note.booked = false; }); }
  };
}
