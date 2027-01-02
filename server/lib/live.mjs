import { fail } from './errors.mjs';
import { TIER, liveRate, textCost } from './prices.mjs';
import { TEXT_MODEL, checkTools } from './respond.mjs';
import { isObj, token } from './util.mjs';

const KEY = 'live/now', MAX = 60 * 60000, QUIET = 3 * 60000, TASK = 'live';
const MODEL = /^gpt-live-\d+(\.\d+)?$/;
const only = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined && o[k] !== null) r[k] = o[k]; return r; };
const bad = (m, param) => fail('bad_request', m, { param });

/** 只留認得的欄位；型別由上游再核對。store 和 safety_identifier 由後端決定 */
export function cleanSession(s, safetyId) {
  if (!isObj(s)) bad('session is required', 'session');
  if (typeof s.model !== 'string' || !MODEL.test(s.model)) bad('this model is not allowed', 'session.model');
  const out = only(s, ['model', 'instructions', 'speech_eagerness', 'input', 'idle_timeout_s']);
  if (out.input && !(Array.isArray(out.input) && out.input.every(x => isObj(x) && (x.type ?? 'message') === 'message'))) bad('only messages are allowed', 'session.input'); // 不可以在這裏夾帶工具
  if (s.audio?.output?.voice) out.audio = { output: { voice: s.audio.output.voice } };
  if (isObj(s.wake_policy)) out.wake_policy = only(s.wake_policy, ['type', 'vad_threshold']);
  const ch = s.client?.data_channel; if (isObj(ch)) out.client = { data_channel: only(ch, ['allowed_client_events', 'allowed_server_events']) };
  const d = s.delegation;
  if (d !== undefined && d !== null) {
    if (d?.type === 'client') out.delegation = only(d, ['type', 'acknowledgement_delay_ms']);
    else if (d?.type === 'responses' && isObj(d.responses)) {
      if (typeof d.responses.model !== 'string' || !TEXT_MODEL.test(d.responses.model)) bad('this model is not allowed', 'session.delegation.responses.model');
      if (d.responses.service_tier !== undefined && d.responses.service_tier !== null && (typeof d.responses.service_tier !== 'string' || !Object.hasOwn(TIER, d.responses.service_tier))) bad('unsupported service_tier', 'session.delegation.responses.service_tier');
      checkTools(d.responses.tools);
      out.delegation = { ...only(d, ['type', 'acknowledgement_delay_ms']), responses: only(d.responses, ['model', 'include_input_audio', 'instructions', 'max_output_tokens', 'parallel_tool_calls', 'reasoning', 'service_tier', 'text', 'tool_choice', 'tools']) };
    } else bad('unsupported delegation', 'session.delegation');
  }
  return { ...out, safety_identifier: safetyId, store: false };
}

/**
 * 即時語音。瀏覽器和 OpenAI 直接傳聲音，後端只負責開始、計時、記帳和強制結束。
 * 一節的記錄放在資料庫：後端重新啟動也知道有一節未完，不會漏記或永遠佔着。
 */
export function createLive({ up, budget, store, now, log = () => {} }) {
  let ears = null; // 目前這節的旁聽連線：{ id, up, ws, seconds, calls, closed, ending }
  let idle = 0; // 資料庫確認沒有進行中的一節；這段時間內不用每個請求都查
  const running = d => d?.state === 'on' || d?.state === 'opening';
  const elapsed = (d, at) => Math.max(0, (at - d.start) / 1000);
  const total = d => { const [rate, extra] = liveRate(d.model); return rate * Math.max(15, d.seconds) + extra * Math.min(d.video, d.seconds) + Object.values(d.calls).reduce((a, b) => a + b, 0); }; // 每次成功建立最少收 15 秒
  const perSecond = d => { const [rate, extra] = liveRate(d.model); return rate + (d.video ? extra : 0) + (d.brain ? 0.0015 : 0); }; // 後端思考約每分鐘 $0.09，只用來估算還可以用多久

  /** 更新一節並把差額記入用量。以「總額減已記」計算，重做幾多次都不會重複收 */
  const touch = (id, change, late) => store.tx(async t => {
    const d = await t.get(KEY); if (!d || d.id !== id || (d.state !== 'on' && !(late && d.state === 'done' && d.why === 'silent'))) return null;
    const m = d.month || budget.month(), u = await t.get(budget.key(m)) ?? budget.fresh(), cap = budget.capOf(await t.get('meta/limit')), at = now();
    change(d, at); const usd = total(d) - d.billed; budget.book(u, { usd, task: TASK, model: d.model }); d.billed += usd;
    delete u.holds.live; const room = cap - u.usd - budget.held(u, at);
    if (d.state === 'on') u.holds.live = { usd: perSecond(d) * 120, until: at + QUIET + 60000 };
    d.left = d.state === 'on' ? Math.max(0, Math.floor(Math.min((d.ends - at) / 1000, room / perSecond(d)))) : 0;
    t.set(KEY, d); t.set(budget.key(m), u); return d;
  });
  const hear = d => { if (ears?.id !== d.id) return; d.seconds = Math.max(d.seconds, ears.seconds); Object.assign(d.calls, ears.calls); };
  /** final：上游說的實際秒數（可以沒有）。沒有就按經過時間 */
  async function finish(id, why, final, guess, video) {
    const d = await touch(id, (d, at) => {
      hear(d); d.seconds = Number.isFinite(final) ? final : Math.max(d.seconds, Math.min(guess ?? elapsed(d, at), MAX / 1000));
      if (Number.isFinite(video) && video > d.video) d.video = Math.min(video, d.seconds);
      d.state = 'done'; d.why = why;
    }, Number.isFinite(final)); // 當作沒有動靜而結束的，秒數只是估計；之後收到實際秒數可以改正一次
    if (ears?.id === id) { const w = ears.ws; ears = null; try { w?.close(1000); } catch { /* 已經關了 */ } }
    idle = now(); if (d) log({ kind: 'live_end', why, model: d.model, seconds: Math.round(d.seconds), usd: d.billed }); return d;
  }

  /** 旁聽：收用量和結束通知。它也會反射雙方的聲音，那些事件不解析、不保存 */
  function listen(d) {
    if (ears?.id === d.id && ears.ws && ears.ws.readyState <= 1) return ears;
    if (ears && ears.id !== d.id && ears.ws) { try { ears.ws.close(1000); } catch { /* 已經關了 */ } }
    const me = ears?.id === d.id ? ears : { id: d.id, up: d.up, ws: null, seconds: 0, calls: {}, brain: d.brain, closed: null, done: null, tries: 0, ending: false }; ears = me;
    me.closed ??= new Promise(ok => { me.done = ok; });
    const ws = me.ws = up.socket(`/v1/live/sessions/${encodeURIComponent(d.up)}/attach`);
    ws.onmessage = ({ data }) => {
      if (typeof data !== 'string' || /^.{0,60}session\.(input|output)_audio\./s.test(data.slice(0, 100))) return;
      let e; try { e = JSON.parse(data); } catch { return; }
      if (e.type === 'session.usage.updated' && Number.isFinite(e.usage?.seconds)) me.seconds = Math.max(me.seconds, e.usage.seconds);
      const r = e.type === 'response.event' ? e.event?.response : null;
      if (r?.id && r.usage) { const usd = textCost(TEXT_MODEL.test(r.model ?? '') ? r.model : me.brain, r); if (usd !== null) me.calls[r.id] = usd; } // 以回應 id 為鍵，重播的事件不會重複計
      if (e.type === 'session.closed') { me.done(e.usage?.seconds); if (!me.ending) finish(d.id, String(e.reason ?? 'closed').slice(0, 30), e.usage?.seconds).catch(() => {}); }
    };
    ws.onerror = () => {};
    // 剛建立時可能未接得上，中途也可能斷；仍是現在這節就隔三秒再接
    ws.onclose = () => { if (me.ws === ws) me.ws = null; if (ears === me && !me.ending && me.tries++ < 20) setTimeout(() => { if (ears === me && !me.ending) listen(d); }, 3000).unref(); };
    return me;
  }
  /** 叫上游結束，等它報實際秒數。最多等 8 秒，連不上就算了 */
  async function hangUp(d) {
    const me = listen(d), ws = me.ws; me.ending = true;
    const send = () => { try { ws.send(JSON.stringify({ type: 'session.close', event_id: 'server_close' })); } catch { /* 剛好斷了 */ } };
    ws.readyState === 1 ? send() : ws.addEventListener('open', send, { once: true }); let t;
    const lost = new Promise(ok => { t = setTimeout(ok, 8000); ws.addEventListener('close', () => setTimeout(ok, 50), { once: true }); });
    try { return await Promise.race([me.closed, lost]); } finally { clearTimeout(t); if (ears === me) ears = null; try { ws.close(1000); } catch { /* 已經關了 */ } }
  }
  /** 沒有動靜超過三分鐘，或者過了時限的一節，當作已經結束 */
  async function sweep() {
    if (idle && now() - idle < 5 * 60000) return;
    const d = await store.get(KEY); if (!running(d)) { idle = now(); return; }
    const at = now(); if (at - d.beat <= QUIET && at < d.ends + 60000) return;
    if (d.state === 'opening') { await store.tx(async t => { const x = await t.get(KEY); if (x?.id === d.id && x.state === 'opening') t.del(KEY); }); idle = now(); return; }
    // 先按最後一次報到記帳，再在背景嘗試叫停；瀏覽器已經不在，上游多數早已自己結束
    await finish(d.id, 'silent', undefined, (d.beat - d.start) / 1000 + 60); hangUp(d).catch(() => {});
  }
  // 有請求時才查不夠：瀏覽器當機後可能再沒有請求，所以實例活着時自己也每 30 秒看一次
  const timer = setInterval(() => { if (ears) { idle = 0; sweep().catch(() => {}); } }, 30000); timer.unref();

  return {
    sweep,
    async start(c) {
      const b = await c.json(512 * 1024); if (typeof b.sdp !== 'string' || !b.sdp.startsWith('v=0') || b.sdp.length > 200000) bad('sdp is required', 'sdp');
      const session = cleanSession(b.session, up.safetyId), id = token(12), brain = session.delegation?.responses?.model ?? '';
      Object.assign(c.note, { task: TASK, model: session.model });
      // 多實例下不能信本機的 idle 快取：開新課前一定先清一次過期的舊課
      idle = 0; await sweep();
      await store.tx(async t => {
        const old = await t.get(KEY); if (running(old)) fail('conflict', 'another live session is running', { id: old.id });
        const u = await t.get(budget.key(budget.month())) ?? budget.fresh(), cap = budget.capOf(await t.get('meta/limit')), at = now();
        if (u.usd + budget.held(u, at) + 0.3 > cap) fail('budget', 'monthly spending limit reached');
        t.set(KEY, { id, state: 'opening', start: at, beat: at, ends: at + MAX });
      });
      const drop = () => store.tx(async t => { if ((await t.get(KEY))?.id === id) t.del(KEY); });
      let r;
      // 每次成功建立都收費，所以絕不自動重試
      try { r = await up.call('/v1/live/sessions', { json: { session, transport: { type: 'webrtc', sdp: b.sdp } }, model: session.model, wait: 30000 }); if (!r?.session?.id || typeof r.transport?.sdp !== 'string') fail('upstream_error', 'OpenAI returned no session'); }
      catch (e) { await drop().catch(() => {}); throw e; }
      const at = now(), m = budget.month(); let d = { id, up: String(r.session.id), model: session.model, brain, month: m, state: 'on', start: at, beat: at, ends: at + MAX, seconds: 0, video: 0, calls: {}, billed: 0, left: 0 };
      try {
        d = await store.tx(async t => {
          const next = { ...d }, u = await t.get(budget.key(m)) ?? budget.fresh(), cap = budget.capOf(await t.get('meta/limit')), tNow = now();
          const usd = total(next) - next.billed; budget.book(u, { usd, task: TASK, model: next.model }); next.billed += usd;
          delete u.holds.live; const room = cap - u.usd - budget.held(u, tNow);
          u.holds.live = { usd: perSecond(next) * 120, until: tNow + QUIET + 60000 };
          next.left = Math.max(0, Math.floor(Math.min((next.ends - tNow) / 1000, room / perSecond(next))));
          t.set(KEY, next); t.set(budget.key(m), u); return next;
        });
      } catch (e) { await drop().catch(() => {}); hangUp(d).catch(() => {}); throw e; } // 記不低就不可以讓它繼續，否則沒有人會叫停
      listen(d);
      if (c.signal.aborted) { await finish(id, 'client_gone', await hangUp(d)); return {}; } // 對方已經走了，收不到 SDP，不要讓它空轉
      return { id, sdp: r.transport.sdp, ends: d.ends };
    },
    async beat(c) {
      const b = await c.json(4096), id = c.params.id, d = await touch(id, (d, at) => { hear(d); d.beat = at; d.seconds = Math.max(d.seconds, Math.min(elapsed(d, at), MAX / 1000)); if (Number.isFinite(b.video) && b.video > d.video) d.video = Math.min(b.video, d.seconds); });
      if (!d) { if ((await store.get(KEY))?.id === id) return { left: 0 }; fail('not_found', 'no such live session'); }
      if (d.left > 0) { listen(d); return { left: d.left }; }
      await finish(id, now() >= d.ends ? 'time' : 'budget', await hangUp(d)); return { left: 0 };
    },
    async end(c) {
      const b = await c.json(4096), id = c.params.id; let d = await store.get(KEY); if (d?.id !== id) fail('not_found', 'no such live session');
      if (d.state === 'on') {
        // 瀏覽器通常已經自己關了，收到過實際秒數；只在合理時採用
        const told = Number.isFinite(b.seconds) && b.seconds >= 0 && b.seconds <= elapsed(d, now()) + 5 ? b.seconds : undefined;
        if (Number.isFinite(b.video)) await touch(id, x => { if (b.video > x.video) x.video = b.video; });
        const real = await hangUp(d); d = await finish(id, 'ended', real ?? told, undefined, b.video) ?? await store.get(KEY);
      } else if (d.why === 'silent' && Number.isFinite(b.seconds) && b.seconds > 0 && b.seconds <= elapsed(d, now()) + 5) d = await finish(id, 'ended', b.seconds, undefined, b.video) ?? d;
      Object.assign(c.note, { task: TASK, model: d.model, usd: d.billed }); return { ok: true, seconds: Math.round(d.seconds ?? 0), usd: d.billed ?? 0 };
    },
    async close() { clearInterval(timer); try { ears?.ws?.close(1000); } catch { /* 已經關了 */ } ears = null; },
  };
}
