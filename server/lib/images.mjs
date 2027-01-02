import { Fail, fail } from './errors.mjs';
import { MEDIA_ID, sniff } from './media.mjs';
import { imageCost, imageGuess } from './prices.mjs';
import { sha } from './util.mjs';

const MODEL = /^gpt-image-\d+(\.\d+)?(-(sunburst|flare|mini))?$/, QUALITY = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
function sizeOk(s) {
  if (s === 'auto') return true; const m = /^(\d{3,4})x(\d{3,4})$/.exec(s); if (!m) return false;
  const w = +m[1], h = +m[2]; return !(w % 16) && !(h % 16) && Math.max(w, h) <= 3840 && w / h <= 3 && h / w <= 3 && w * h >= 655360 && w * h <= 8294400;
}

export function createImages({ up, budget, media, now }) {
  const jobs = new Map();
  /**
   * 畫一張要一兩分鐘，手機很容易中途鎖屏斷線。已經付了錢，所以繼續畫完；三十分鐘內用同樣要求再試就直接交回，不用重畫。
   * 帶 tag（這一張的編號）的，交出去之後也留三十分鐘：手機收不到回應而後端以為已經送到，也可以再取。想要另一張就換一個 tag。
   */
  return async function image(c) {
    if (!media) fail('not_found', 'media storage is not configured');
    const b = await c.json(256 * 1024), { prompt, size = '1536x1024', quality = 'high', model = 'gpt-image-2.6-sunburst', refs = [], tag = '' } = b;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 30000) fail('bad_request', 'prompt is required', { param: 'prompt' });
    if (typeof size !== 'string' || !sizeOk(size)) fail('bad_request', 'unsupported size', { param: 'size' });
    if (!QUALITY.includes(quality)) fail('bad_request', 'unsupported quality', { param: 'quality' });
    if (typeof model !== 'string' || !MODEL.test(model)) fail('bad_request', 'this model is not allowed', { param: 'model' });
    if (!Array.isArray(refs) || refs.length > 16 || refs.some(r => typeof r !== 'string' || !MEDIA_ID.test(r))) fail('bad_request', 'malformed refs', { param: 'refs' });
    if (typeof tag !== 'string' || tag.length > 80) fail('bad_request', 'malformed tag', { param: 'tag' });
    Object.assign(c.note, { task: 'image', model });
    const key = sha(JSON.stringify([prompt, size, quality, model, refs, tag])), t = now(); for (const [k, j] of jobs) if (j.done && j.done + 1800000 < t) jobs.delete(k);
    let job = jobs.get(key);
    if (!job) { job = { done: 0 }; jobs.set(key, job); job.p = draw({ prompt, size, quality, model, refs }, c.note).then(id => { job.done = now(); return id; }, e => { jobs.delete(key); throw e; }); job.p.catch(() => {}); }
    const id = await job.p; if (!tag && !c.signal.aborted) jobs.delete(key);
    return { id };
  };
  async function draw({ prompt, size, quality, model, refs }, note) {
    const images = []; let bytes = 0;
    for (const id of refs) { const m = await media.get(id); if (!m || !m.type.startsWith('image/')) fail('not_found', 'a reference image does not exist'); bytes += m.bytes.length; if (bytes > 40e6) fail('too_large', 'the reference images are too large'); images.push({ image_url: `data:${m.type};base64,${m.bytes.toString('base64')}` }); }
    const body = { model, prompt, size, quality, n: 1, output_format: 'webp', output_compression: 96, safety_identifier: up.safetyId };
    const hold = await budget.reserve(imageGuess(quality, refs.length, size), 40 * 60000); let usd = 0;
    try {
      const go = extra => up.call(images.length ? '/v1/images/edits' : '/v1/images/generations', { json: { ...body, ...(images.length ? { images } : { background: 'opaque', moderation: 'auto' }), ...extra }, wait: 900000, model });
      let r; if (!images.length) r = await go();
      // 有些機構會預設保存編輯紀錄，所以明說不要；沒有開通這功能的可能不認得 store，就拿走再試
      else try { r = await go({ store: false }); } catch (e) { if (!(e instanceof Fail) || e.code !== 'bad_request' || (e.extra.param && e.extra.param !== 'store')) throw e; r = await go(); }
      usd = r.usage ? imageCost(model, r.usage) : imageGuess(quality, refs.length, size);
      const out = Buffer.from(String(r.data?.[0]?.b64_json ?? ''), 'base64'), type = sniff(out);
      if (!type.startsWith('image/')) fail('upstream_error', 'OpenAI returned no image');
      return await media.put(out, type);
    } finally { note.usd = usd; await budget.settle(hold, { usd, task: 'image', model }).catch(() => { note.booked = false; }); }
  }
}
