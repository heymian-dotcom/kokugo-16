// 價目（美元，標準價），2026-12-22 按 OpenAI 價目頁核對。只作估算和封頂用，實際以帳單為準。
// 每百萬 token：[輸入, 快取讀, 寫入 30 分鐘, 寫入 12 小時, 輸出]；l 是輸入超過 272,000 token 時整個請求的價
const TEXT = {
  'gpt-6.3-astra': { s: [8, 0.4, 10, 20, 40], l: [16, 0.8, 20, 40, 60] },
  'gpt-6.2-sol': { s: [2, 0.1, 2.5, 5, 10], l: [4, 0.2, 5, 10, 15] },
  'gpt-6.1-terra': { s: [1, 0.05, 1.25, 2.5, 5], l: [2, 0.1, 2.5, 5, 7.5] },
  'gpt-6-luna': { s: [0.1, 0.01, 0.125, 0.25, 0.5], l: [0.2, 0.02, 0.25, 0.5, 0.75] },
};
// 聲音模型每百萬 token：文字入、文字快取、文字出、聲音入、聲音快取、聲音出
const VOICE = {
  'gpt-realtime-2.1': [4, 0.4, 24, 32, 0.4, 64], 'gpt-realtime-2.1-mini': [0.6, 0.06, 2.4, 10, 0.3, 20],
  'gpt-audio-1.5': [2.5, 2.5, 10, 32, 32, 64], 'gpt-audio-mini': [0.6, 0.6, 2.4, 10, 10, 20],
};
const LIVE = { 'gpt-live-1.2': [0.05, 0.02], 'gpt-live-1.1': [0.05, 0] }; // 每分鐘：聲音、開鏡頭時另加
const IMAGE = { 'gpt-image-2.6-sunburst': [5, 8, 30], 'gpt-image-2.6-flare': [5, 8, 30] }; // 文字入、圖入、圖出
const HEARING = 0.0045; // gpt-transcribe 每分鐘
export const TIER = { default: 1, auto: 1, fast: 2, priority: 2, flex: 0.5, ultrafast: 6 };
const SEARCH = 0.01;

const top = rows => rows.reduce((a, r) => a.map((x, i) => Math.max(x, r[i])));
const TOP = { s: top(Object.values(TEXT).map(v => v.s)), l: top(Object.values(TEXT).map(v => v.l)) };
/** 不認得的模型按最貴一種計，寧可高估 */
const pick = (table, model, or) => (typeof model === 'string' && Object.hasOwn(table, model) ? table[model] : or);
const n = x => (Number.isFinite(x) && x > 0 ? x : 0);

/** r 是 Responses 的 response 物件；沒有 usage 時回傳 null */
export function textCost(model, r) {
  const u = r?.usage; if (!u || !Number.isFinite(u.input_tokens)) return null;
  const d = u.input_tokens_details ?? {}, c = n(d.cached_tokens), w = n(d.cache_write_tokens), w12 = Math.min(w, n(d.cache_write_tokens_details?.ttl_12h_tokens));
  const p = pick(TEXT, model, TOP), [pi, pc, p30, p12, po] = u.input_tokens > 272000 ? p.l : p.s;
  const tok = n(u.input_tokens - c - w) * pi + c * pc + (w - w12) * p30 + w12 * p12 + n(u.output_tokens) * po;
  const mult = r.service_tier === undefined || r.service_tier === null ? 1 : (typeof r.service_tier === 'string' && Object.hasOwn(TIER, r.service_tier) ? TIER[r.service_tier] : 2);
  return tok / 1e6 * mult + n(r.tool_usage?.web_search?.num_requests) * SEARCH;
}
/** 送出前的估算 */
export const textGuess = (model, input, output, tier) => textCost(model, { usage: { input_tokens: input, output_tokens: output }, service_tier: tier === 'auto' ? 'default' : tier ?? 'default' });

export function voiceCost(model, u) {
  const [ti, tc, to, ai, ac, ao] = pick(VOICE, model, top(Object.values(VOICE)));
  const i = u?.input_token_details ?? u?.prompt_tokens_details ?? {}, o = u?.output_token_details ?? u?.completion_tokens_details ?? {};
  const inAll = n(u?.input_tokens ?? u?.prompt_tokens), outAll = n(u?.output_tokens ?? u?.completion_tokens);
  const inA = n(i.audio_tokens), inT = n(i.text_tokens ?? inAll - inA), outA = n(o.audio_tokens), outT = n(o.text_tokens ?? outAll - outA);
  const c = i.cached_tokens_details ?? {}, ca = Math.min(inA, n(c.audio_tokens)), ct = Math.min(inT, n(c.text_tokens ?? i.cached_tokens));
  return ((inT - ct) * ti + ct * tc + outT * to + (inA - ca) * ai + ca * ac + outA * ao) / 1e6;
}
/** 日文朗讀約每字 0.2 秒，每秒 20 個聲音 token；另預留 1,500 個思考 token */
export const voiceGuess = (model, chars) => voiceCost(model, { input_tokens: chars * 1.2 + 300, output_tokens: 0, output_token_details: { audio_tokens: chars * 5 + 60, text_tokens: chars * 1.5 + 1500 } });

export const imageCost = (model, u) => { const [t, i, o] = pick(IMAGE, model, top(Object.values(IMAGE))), d = u?.input_tokens_details ?? {}; const img = n(d.image_tokens); return (n(d.text_tokens ?? n(u?.input_tokens) - img) * t + img * i + n(u?.output_tokens) * o) / 1e6; };
/** 價錢大致跟像素走；size 是 WxH，auto 當作標準大小 */
export const imageGuess = (quality, refs, size = '') => { const [w, h] = size.split('x').map(Number), big = w * h > 0 ? Math.max(1, w * h / 1572864) : 1; return ({ low: 0.03, medium: 0.05, high: 0.07, xhigh: 0.12 }[quality] ?? 0.25) * big + refs * 0.03; };
export const hearingCost = seconds => n(seconds) / 60 * HEARING;
/** 每秒：聲音、鏡頭附加 */
export const liveRate = model => pick(LIVE, model, top(Object.values(LIVE))).map(x => x / 60);

// Claude 每百萬 token：[輸入, 快取讀, 寫入 5 分鐘, 寫入 1 小時, 輸出]。2026-12 的標準價；後三個只在安全檢查改由它們回答時出現
const CLAUDE = { 'claude-opus-5-6': [4, 0.2, 5, 8, 20], 'claude-opus-5-5': [4, 0.2, 5, 8, 20], 'claude-opus-5': [5, 0.5, 6.25, 10, 25], 'claude-opus-4-8': [5, 0.5, 6.25, 10, 25] };
function claudeTok(model, u) { const [i, r, w5, w1, o] = pick(CLAUDE, model, top(Object.values(CLAUDE))), w = n(u.cache_creation_input_tokens), h = Math.min(w, n(u.cache_creation?.ephemeral_1h_input_tokens)); return (n(u.input_tokens) * i + n(u.cache_read_input_tokens) * r + (w - h) * w5 + h * w1 + n(u.output_tokens) * o) / 1e6; }
/** m 是 Messages 的 message。換過模型的話，每一次嘗試分開計 */
export function claudeCost(m) { const u = m?.usage ?? {}, each = (u.iterations ?? []).filter(x => Number.isFinite(x?.input_tokens)); return (each.length ? each.reduce((a, x) => a + claudeTok(x.model ?? m.model, x), 0) : claudeTok(m?.model, u)) + n(u.server_tool_use?.web_search_requests) * SEARCH; }
export const claudeGuess = (model, input, output) => claudeTok(model, { input_tokens: input, output_tokens: output });
