// 假的 Anthropic Messages API，形狀按 2026 年 12 月的文件，掛在假 OpenAI 的同一個埠。只供測試。
// 比真的更嚴：真的會回 400 的寫法，這裏一樣回 400。最後一則使用者文字裏寫 MOCK:<名稱> 可以觸發：
//   cquota ckey cmodel cregion cbusy cretain cbad（串流前的錯誤）  crefuse cschema（一次對不上）cschemas（一直對不上）climit cpause cslow cerror ctool csearch cthink
const NO = ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'multipleOf', 'nullable'];
const err = (status, type, message) => ({ status, json: { type: 'error', error: { type, message }, request_id: 'req_mock' } });
const ERR = {
  cquota: err(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), ckey: err(401, 'authentication_error', 'invalid x-api-key'), cmodel: err(404, 'not_found_error', 'model: claude-opus-5-6'),
  cregion: err(403, 'permission_error', 'Access from your country is not supported'), cbusy: err(529, 'overloaded_error', 'Overloaded'), cretain: err(400, 'invalid_request_error', 'This model requires 30-day data retention'), cbad: err(400, 'invalid_request_error', 'bad <user text>'),
};
function schemaBad(s, at = 'schema') {
  if (!s || typeof s !== 'object') return ''; if (Array.isArray(s)) return s.map(x => schemaBad(x, at)).find(Boolean) ?? ''; const k = NO.find(k => k in s); if (k) return `${at}: ${k} is not supported`;
  if (s.type === 'object' && s.additionalProperties !== false) return `${at}: additionalProperties must be false`;
  for (const [n, x] of Object.entries(s.properties ?? {})) { const e = schemaBad(x, `${at}.${n}`); if (e) return e; } return schemaBad(s.items, at + '[]') || schemaBad(s.anyOf, at);
}
export function mockClaude({ m, take, fake, put, wait }) {
  const given = new Set(), count = new Map(); let n = 0;
  return async function (req, res, b) {
    if (!req.headers['x-api-key'] && !req.headers.authorization) return put(res, 401, ERR.ckey.json); const bad = t => put(res, 400, err(400, 'invalid_request_error', t).json), beta = String(req.headers['anthropic-beta']);
    if (b.model !== 'claude-opus-5-6') return put(res, 404, ERR.cmodel.json); if (!b.stream) return bad('use streaming'); if (['temperature', 'top_p', 'top_k'].some(k => k in b)) return bad('sampling'); if (b.thinking?.type !== 'adaptive' || 'budget_tokens' in b.thinking) return bad('thinking');
    if (b.fallbacks !== undefined && !beta.includes('server-side-fallback-2026-07-01')) return bad('fallbacks needs a beta'); if (b.max_tokens > 128000) return bad('max_tokens'); if (b.tool_choice && !['auto', 'none'].includes(b.tool_choice.type)) return bad('tool_choice');
    const M = b.messages; if (M[0].role !== 'user' || (M.at(-1).role !== 'user' && !M.at(-1).content.some(p => p.type === 'server_tool_use'))) return bad('roles'); const open = new Set();
    for (const [i, x] of M.entries()) { if (i && M[i - 1].role === x.role) return bad('roles must alternate here'); for (const p of x.content) { if (p.type === 'text' && !p.text) return bad('empty text'); if (p.type === 'thinking' && !given.has(JSON.stringify(p))) return bad('thinking blocks cannot be modified'); if (p.type === 'tool_use') open.add(p.id); if (p.type === 'tool_result' && !open.delete(p.tool_use_id)) return bad('unexpected tool_result'); } }
    if (open.size) return bad('tool_use without tool_result'); const format = b.output_config?.format, e0 = schemaBad(format?.schema) || (b.tools ?? []).map(t => schemaBad(t.input_schema, t.name)).find(Boolean); if (e0) return bad(e0);
    const said = M.at(-1).content.map(p => p.type === 'text' ? p.text : p.type === 'tool_result' ? String(p.content) : '').join('\n'), what = /MOCK:(c[a-z]+)/.exec(said)?.[1] ?? ''; if (ERR[what]) return put(res, ERR[what].status, ERR[what].json, { 'x-should-retry': 'false' });
    const planned = take(q => q.status && q.path === '/v1/messages'); if (planned) return put(res, planned.status, planned.json ?? {}, { 'x-should-retry': 'false', ...planned.headers });
    const q = take(q => q.claude), fns = (b.tools ?? []).filter(t => t.input_schema), web = (b.tools ?? []).some(t => t.type?.startsWith('web_search')), hit = (count.get(said) ?? 0) + 1; count.set(said, hit);
    const send = (type, v = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`), input = Math.ceil(JSON.stringify(M).length / 3); let gone = false; m.active++; res.on('close', () => { m.active--; if (!res.writableFinished) { gone = true; m.aborted++; } });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'request-id': 'req_mock' }); const usage = { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
    send('message_start', { message: { id: 'msg_' + ++n, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage } }); let at = 0;
    const block = async (start, deltas) => { send('content_block_start', { index: at, content_block: start }); for (const d of deltas) { if (gone) return; send('content_block_delta', { index: at, delta: d }); if (d.type === 'text_delta') await wait(what === 'cslow' ? 120 : 1); } send('content_block_stop', { index: at++ }); };
    const sig = 'sig' + n; given.add(JSON.stringify({ type: 'thinking', thinking: '', signature: sig })); await block({ type: 'thinking', thinking: '', signature: '' }, [{ type: 'thinking_delta', thinking: '' }, { type: 'signature_delta', signature: sig }]); if (what === 'cthink') await wait(m.think ?? 400);
    if (what === 'cerror') { send('error', { error: { type: 'overloaded_error', message: 'Overloaded' } }); return res.end(); }
    let stop = 'end_turn', text = q?.claude.text ?? (q?.claude.json ? JSON.stringify(q.claude.json) : format ? JSON.stringify(fake(format.schema, said)) : `（Claude 測試回覆）我讀到的是「${said.replace(/\s+/g, ' ').slice(0, 30)}」。`);
    const call = b.tool_choice?.type !== 'none' && fns.length && !M.at(-1).content.some(p => p.type === 'tool_result') && (q?.claude.tool || what === 'ctool');
    if (web && ['csearch', 'cpause'].includes(what) && !M.at(-1).content.some(p => p.type === 'server_tool_use') && hit === 1) {
      await block({ type: 'server_tool_use', id: 'srvtoolu_' + n, name: 'web_search', input: {} }, [{ type: 'input_json_delta', partial_json: '{"query":"mock"}' }]); await block({ type: 'web_search_tool_result', tool_use_id: 'srvtoolu_' + n, content: [{ type: 'web_search_result', url: 'https://www.bunka.go.jp/', title: '文化庁', encrypted_content: 'x', page_age: null }] }, []);
    }
    if (call) { const t = fns.find(f => f.name === q?.claude.tool?.name) ?? fns[0], v = JSON.stringify(q?.claude.tool?.args ?? fake(t.input_schema, said)); await block({ type: 'tool_use', id: 'toolu_' + n, name: t.name, input: {} }, [{ type: 'input_json_delta', partial_json: v.slice(0, 5) }, { type: 'input_json_delta', partial_json: v.slice(5) }]); stop = 'tool_use'; }
    else if (what === 'crefuse') stop = 'refusal'; else if (what === 'cschemas' || (what === 'cschema' && hit === 1)) { stop = 'schema_enforcement_failed'; await block({ type: 'text', text: '' }, [{ type: 'text_delta', text: '{"a":' }]); }
    else if (what === 'cpause' && hit === 1 && web) stop = 'pause_turn';
    else {
      if (what === 'climit') { text = text.slice(0, 6); stop = 'max_tokens'; } const c = [...text], bits = []; for (let i = 0; i < c.length; i += 6) bits.push({ type: 'text_delta', text: c.slice(i, i + 6).join('') });
      if (web && what === 'csearch') bits.push({ type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://www.bunka.go.jp/', title: '文化庁', cited_text: 'x', encrypted_index: 'y' } }); await block({ type: 'text', text: '', ...(web && { citations: [] }) }, bits);
    }
    if (gone) return; const u = { ...usage, output_tokens: text.length + 60, ...(web && what === 'csearch' && { server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } }) };
    send('message_delta', { delta: { stop_reason: stop, stop_sequence: null, ...(stop === 'refusal' && { stop_details: { type: 'refusal', category: 'other' } }) }, usage: u }); send('message_stop'); res.end();
  };
}
