import { respond } from './oai.js';
// 問一次有固定格式的問題，再由程式核對；對不上就把問題告訴模型，請它更正一次。
/**
 * opt：respond 的參數（要有 schema）；check(json)：傳回問題清單（字串陣列，可以是 async），空的就是通過；again：最多更正幾次。
 * → {json, bad, cites, history, by, swap}；bad 是更正之後仍然不對的地方，由功能自己決定丟掉還是標明。
 */
export async function checked(opt, check = () => [], again = 1) {
  let r = await respond(opt), bad = await check(r.json);
  for (; bad.length && again > 0; again--) {
    opt.onFix?.(bad); r = await respond({ ...opt, by: r.by === 'claude' ? 'claude' : '', onText: undefined, input: [...r.history, { role: 'user', content: `程式核對後發現以下問題。請更正，然後重新輸出整份 JSON，沒有問題的部分不要改：\n${bad.slice(0, 12).map((b, i) => `${i + 1}. ${b}`).join('\n')}` }] });
    bad = await check(r.json);
  } return { json: r.json, bad, cites: r.cites, history: r.history, by: r.by, swap: r.swap };
}
/** 寫 schema 用的短寫，全站共用。list 的第二項是最多幾個，或者 {minItems, maxItems, description} */
export const s = (description, more) => ({ type: 'string', ...(description ? { description } : {}), ...more }), int = (description, more) => ({ type: 'integer', description, ...more }), bool = description => ({ type: 'boolean', description }), one = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) }), list = (items, max, description) => ({ type: 'array', items, ...(max > 0 ? { maxItems: max } : max || {}), ...(description ? { description } : {}) }), obj = properties => ({ type: 'object', properties });
