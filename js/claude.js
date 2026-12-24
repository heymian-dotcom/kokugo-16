// 第二位老師 Claude（claude-opus-5-6，一律最高強度）：金鑰在後端，網頁只由 /v1/models 知道有沒有。oai.js 的 respond 帶 by:'claude' 就會用這裏的寫法。
// 這個檔案不碰畫面，也不自己連線。

export const CLAUDE = 'claude-opus-5-6';
/** 這些情形由 GPT 代替，不用使用者重做；沒有網絡、登入過期、到了自己設的上限、自己按了取消就不代替 */
const SWAP = new Set(['upstream_key', 'upstream_quota', 'upstream_region', 'upstream_model', 'upstream_busy', 'upstream_error', 'upstream_refused', 'refused', 'bad_json', 'incomplete', 'empty', 'bad_request', 'too_large', 'rate_limited', 'timeout', 'interrupted', 'not_found', 'too_many_steps']);
export const canSwap = e => SWAP.has(e?.code) && !e.away;
/** 送給 /v1/claude 的內容 */
export const claudeBody = ({ task, system, context, input, schema, tools, last, effort, max }) => ({ task, effort, max, input, ...(system ? { system } : {}), ...(context ? { context } : {}), ...(schema ? { schema } : {}), ...(tools ? { tools, ...(last ? { last: true } : {}) } : {}) });
/** 對話裏 Claude 的部分改成 GPT 也讀得懂：原文那一項拿走，其餘去掉記號 */
export const forGpt = input => typeof input === 'string' ? input : input.filter(x => x.type !== 'claude').map(x => { if (x.from !== 'claude') return x; const { from, ...o } = x; return o; });
/**
 * Claude 的結構化輸出不保證數量和大小，照原本的 schema 收窄：太多就截，太大就壓。
 * 傳回改好的資料；數量不足時 short 為真，由呼叫的一方當作格式不對。
 */
export function fit(v, s) {
  let short = false;
  const go = (v, s) => {
    if (!s || v == null) return v; if (Array.isArray(v)) { if (v.length < (s.minItems || 0)) short = true; return v.slice(0, s.maxItems ?? v.length).map(x => go(x, s.items)); }
    if (typeof v === 'number') return Math.min(s.maximum ?? v, Math.max(s.minimum ?? v, v)); if (typeof v === 'string') return s.maxLength ? [...v].slice(0, s.maxLength).join('') : v;
    if (typeof v === 'object' && s.properties) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x, s.properties[k])])); return v;
  }; const json = go(v, s); return { json, short };
}
const CONSOLE = 'https://platform.claude.com/', REGION = 'https://www.anthropic.com/supported-countries';
/** 錯誤碼 → [給使用者看的一句, 連結文字, 網址]。沒有列出的照用通用的說明 */
export const CLAUDE_MSG = {
  no_claude: ['後端還未接上 Claude。', '看怎樣接上', 'guide.html#claude'], upstream_key: ['Anthropic 金鑰無效、已撤銷，或者權限不夠。重新執行部署程式，選「加入或更換 Claude 金鑰」。', '看怎樣更換', 'guide.html#claude'],
  upstream_quota: ['Anthropic 帳戶的餘額用完，或到了你在那裏設定的上限。增值之後等幾分鐘再試。', '打開 Claude Console', CONSOLE], upstream_region: ['Anthropic 說後端所在的地區不受支援，不是你這部裝置的問題。', '看支援地區', REGION],
  upstream_model: ['你的 Anthropic 帳戶未能使用 Claude Opus 5.6。如果機構設定了不保留資料，要改成保留 30 天才可以用。', '打開 Claude Console', CONSOLE], upstream_busy: ['Claude 那邊太忙，過一會再試。'], upstream_error: ['Claude 那邊出了問題，稍後再試。'], refused: ['Claude 沒有回答這個內容，換個寫法試試。'], empty: ['Claude 沒有寫出內容，再試一次。'],
};
