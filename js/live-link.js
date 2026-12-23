import { api, beforeOut, CloudError, cloud } from './cloud.js';
import { models, modelFor } from './oai.js';
// 即時語音的連線：WebRTC、事件、工具往返、斷線重連、收費分鐘。不碰畫面，也不知道在上甚麼課。
// 聲音由瀏覽器直接和 OpenAI 來往，後端只代換 SDP、計時和記帳。不變的原則：咪和鏡頭一定關得掉，每一節一定有人報 /end。

const NOW = 'kokugo16.livenow', TALK = ['gpt-live-1.2', 'gpt-live-1.1'], VIDEO = /^gpt-live-(1\.[2-9]|[2-9])/;
const AGAIN = ['offline', 'timeout', 'upstream_busy', 'internal', 'login_required']; // 報不到結束：留着編號，之後再報
const BEAT = 45000, AWAY = 120000, wait = ms => new Promise(f => setTimeout(f, ms));
const ls = { get: () => { try { return JSON.parse(localStorage.getItem(NOW) || 'null'); } catch { return null; } }, set: v => { try { v ? localStorage.setItem(NOW, JSON.stringify(v)) : localStorage.removeItem(NOW); } catch { /* 私密瀏覽 */ } } };
const MIC = { NotAllowedError: 'mic_denied', SecurityError: 'mic_denied', NotFoundError: 'mic_missing' }, CAM = { NotAllowedError: 'cam_denied', SecurityError: 'cam_denied', NotFoundError: 'cam_missing' };
export const canLive = () => !!(self.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);

/** 上次未正常結束的一節（當機、強行關掉）：補報結束。另一個分頁正在用就不動它 */
export async function sweepOld() { const o = ls.get(); if (!o?.id || !cloud.in || Date.now() - o.at < 100000) return; try { await api(`/v1/live/${o.id}/end`, { body: {}, wait: 15000 }); } catch (e) { if (AGAIN.includes(e.code)) return; } if (ls.get()?.id === o.id) ls.set(null); }

let going = null; beforeOut.add(() => going && !going.over ? going.end('logout') : null); // 進行中的一節
let tail = Promise.resolve(); // 上一堂未收拾完就開新一堂：等它報了結束，否則後端會說「有另一節進行中」
let ear = null; // 全站共用一個 <audio>：放在 body，重畫頁面時不會斷聲；在手勢內播過一次之後可以由程式播放
function speaker() { if (!ear) { ear = document.createElement('audio'); ear.autoplay = true; ear.setAttribute('playsinline', ''); ear.hidden = true; document.body.append(ear); } ear.muted = false; return ear; }
const gathered = (pc, ms) => pc.iceGatheringState === 'complete' ? Promise.resolve() : new Promise(ok => { const f = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', f); ok(); } }, t = setTimeout(ok, ms); pc.addEventListener('icegatheringstatechange', f); });

/**
 * on.state(狀態)：mic 等權限 → calling 連線 → waiting 等老師 → on → lost 重連中 → closing → over
 * on.say(段, 新開的)：逐字稿多了字；on.think(有沒有)：後端正在思考；on.level(我, 老師)：音量 0–1；
 * on.left(秒)：額度或時限還剩多少；on.camera(串流或 null)；on.mic('ok'|'busy'|'gone'|'blocked')；on.away(離開或回來)；on.error(碼)
 * make({model, brain, past})：傳回 session 設定，可以是 async；tool(name, args)：執行工具，傳回字串或物件
 */
export class LiveLink {
  constructor({ make, tool, on = {} }) {
    Object.assign(this, { make, tool, state: 'idle', log: [], secs: 0, usd: 0, muted: false, left: null, model: '', again: false, id: '', gen: 0, gate: new AbortController(), film: 0, filmAt: 0, sent: 0, t0: 0, seen: new Set(), rounds: new Map() });
    this.on = new Proxy(on, { get: (o, k) => (...a) => { try { return o[k]?.(...a); } catch (e) { console.error(e); } } }); // 畫面出錯不可以令連線斷掉
  }
  turn(s) { if (this.state === 'over' || this.state === 'closing' && s !== 'over') return; this.state = s; this.on.state(s); }
  get live() { return this.state === 'on'; }
  /** 已經上了幾多毫秒 */
  get ms() { return this.t0 ? (this.t1 || Date.now()) - this.t0 : 0; }
  get video() { return Math.round((this.film + (this.filmAt ? Date.now() - this.filmAt : 0)) / 1000); }

  /** 要在按鈕的處理函數內直接呼叫（未 await 之前）：iOS 只在手勢內給咪和播聲。force：先結束另一節 */
  async start({ force } = {}) {
    if (this.state !== 'idle') return; going = this; this.turn('mic'); this.ear = speaker(); this.ear.play()?.catch(() => {});
    const ask = this.openMic(); this.watch();
    try {
      await ask; this.stop(); this.turn('calling'); await tail; this.stop();
      const o = ls.get(); if (force && o?.id) await api(`/v1/live/${o.id}/end`, { body: {}, wait: 15000 }).catch(() => {});
      await this.connect({ force });
    } catch (e) { const err = e instanceof CloudError ? e : new CloudError('live_failed', { message: e?.message }); if (this.over) return; await this.end('failed'); throw err; }
  }
  /** 已經叫停就不再繼續 */
  stop() { if (this.over) throw new CloudError('cancelled'); }
  async openMic() {
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); } catch (e) { throw new CloudError(MIC[e?.name] || 'mic_failed'); }
    if (this.over) { s.getTracks().forEach(t => t.stop()); throw new CloudError('cancelled'); }
    this.mic?.getTracks().forEach(t => { t.onended = t.onmute = t.onunmute = null; t.stop(); }); this.mic = s; const t = s.getAudioTracks()[0];
    // 來電、其他程式佔用：iOS 先 mute，完了 unmute；拔走裝置或系統收回權限就是 ended
    t.onmute = () => { if (this.live) this.on.mic('busy'); }; t.onunmute = () => { if (this.live) { this.on.mic('ok'); this.play(); } }; t.onended = () => { if (!this.over) this.on.mic('gone'); }; t.enabled = !this.muted && !this.hid;
  }
  /** 咪被系統收回之後重新接上。要在手勢內呼叫 */
  async remic() { await this.openMic(); const t = this.mic.getAudioTracks()[0]; await this.sender?.replaceTrack(t); this.on.mic('ok'); this.play(); }
  play() { if (!this.ear || this.over) return; this.ear.play()?.then(() => { if (this.shut) { this.shut = false; this.on.mic('ok'); } }, e => { if (e?.name === 'NotAllowedError' && !this.over) { this.shut = true; this.on.mic('blocked'); } }); }

  async connect({ past, force } = {}) {
    const g = ++this.gen, me = () => g === this.gen && !this.over, pc = this.pc = new RTCPeerConnection(); this.done = null; this.rounds.clear(); this.epoch = this.log.length;
    pc.ontrack = e => { if (!me()) return; this.ear.srcObject = e.streams?.[0] || new MediaStream([e.track]); this.play(); };
    this.sender = pc.addTrack(this.mic.getAudioTracks()[0], this.mic); this.cam = pc.addTransceiver('video', { direction: 'sendonly' }); // 預先協商，不會開鏡頭；開課後才可以隨時接上
    const dc = this.dc = pc.createDataChannel('oai-events'); let up, down; const ready = new Promise((ok, no) => { up = ok; down = no; }); ready.catch(() => {}); this.up = up;
    dc.onmessage = ({ data }) => { if (g !== this.gen) return; let e; try { e = JSON.parse(data); } catch { return; } this.hear(e); };
    const gone = ms => { clearTimeout(this.gone); this.gone = setTimeout(() => { if (me() && !this.done && pc.connectionState !== 'connected' || me() && dc.readyState === 'closed') { down(new CloudError('live_lost')); this.lost(); } }, ms); };
    dc.onclose = () => { if (me()) gone(1500); }; pc.onconnectionstatechange = () => { if (!me()) return; const s = pc.connectionState; if (s === 'connected') clearTimeout(this.gone); else if (s === 'failed') gone(0); else if (s === 'disconnected') gone(6000); };
    await pc.setLocalDescription(await pc.createOffer()); await gathered(pc, 10000); this.stop();
    const L = await Promise.race([models(), wait(4000).then(() => [])]), brain = modelFor('best'), list = L.length ? TALK.filter(m => L.includes(m)) : TALK; let r = null, plain = false, fail = new CloudError('upstream_model', { model: TALK[0] });
    for (let i = 0; i < list.length; i++) {
      const model = list[i], body = { sdp: pc.localDescription.sdp, session: await this.make({ model, brain, past, plain }) }, go = () => api('/v1/live', { body, signal: this.gate.signal });
      try { r = await go().catch(async e => { const old = e.id || (force && ls.get()?.id); if (e.code !== 'conflict' || !force || !old) throw e; await api(`/v1/live/${old}/end`, { body: {}, wait: 20000 }); return go(); }); this.model = model; break; }
      catch (e) { fail = e; if (e.code === 'bad_request' && /service_tier/.test(e.param || '') && !plain) { plain = true; i--; continue; } if (e.code !== 'upstream_model') break; } // 建立成功就收費，所以除了「沒有這個模型」和「用不到加速通道」之外不自動再試
    }
    if (!r) throw fail; this.id = r.id; this.now = 0; this.keep(); if (this.over) this.book(); this.stop(); // 剛接通就叫停：也要報結束
    await pc.setRemoteDescription({ type: 'answer', sdp: r.sdp }); this.stop(); this.turn('waiting');
    await Promise.race([ready, wait(20000).then(() => { throw new CloudError('timeout'); })]); this.stop();
    this.t0 ||= Date.now(); this.okAt = Date.now(); clearInterval(this.beatT); this.beatT = setInterval(() => this.beat(), BEAT); clearInterval(this.levelT); this.levelT = setInterval(() => this.level(), 400);
    if (this.muted || this.hid) this.input(false); this.turn('on'); this.play();
  }
  keep() { ls.set(this.id ? { id: this.id, at: Date.now() } : null); }

  // —— 收 ——
  hear(e) {
    const t = e.type;
    if (t === 'session.started') this.up(e.session);
    else if (t === 'session.input_transcript.delta') this.word(true, e); else if (t === 'session.output_transcript.delta') this.word(false, e);
    else if (t === 'response.event') this.inner(e); else if (t === 'session.delegation.created') this.on.think(true);
    else if (t === 'session.usage.updated') this.now = Math.max(this.now, +e.usage?.seconds || 0);
    else if (t === 'session.closed') this.closed(e); else if (t === 'error') this.on.error(String(e.error?.code || e.error?.type || 'error'));
  }
  /** 逐字稿只有增量，沒有「說完」事件，自己分段：中間有別人開過口，就要緊接着（半秒內，例如老師說「はい」時學生沒有停）才算同一段 */
  word(me, { delta, start_ms, end_ms }) {
    if (!delta) return; const L = this.log, last = L[L.length - 1]; let x = null; for (let i = L.length - 1; i >= this.epoch && i >= L.length - 3; i--) if (L[i].me === me && !L[i].shut) { x = L[i]; break; }
    const a = +start_ms || 0, b = +end_ms || a; if (x && a - x.e < (x === last ? (me ? 6000 : 4000) : 500)) { x.t += delta; x.e = Math.max(x.e, b); x.at = Date.now(); this.on.say(x, false); return; }
    x = { me, t: delta.replace(/^\s+/, ''), s: this.ms, e: b, at: Date.now() }; L.push(x); this.on.say(x, true);
  }
  /** 不是用聲音說的（打字、影相）也記入逐字稿，重連時一併交上 */
  jot(t, more) { const x = { me: true, t, s: this.ms, e: 0, at: Date.now(), shut: true, ...more }; this.log.push(x); this.on.say(x, true); return x; }
  /** 後端模型的一輪：收齊函式呼叫，全部送回結果，才叫它繼續一次 */
  inner({ delegation_id: d, event: x = {} }) {
    const t = x.type; let r = this.rounds.get(d);
    if (t === 'response.created' || !r || r.sent) { this.rounds.set(d, r = { calls: [], sent: false }); this.on.think(true); }
    if (t === 'response.output_item.done' && x.item?.type === 'function_call' && !this.seen.has(x.item.call_id)) { this.seen.add(x.item.call_id); r.calls.push(this.run(x.item)); clearTimeout(r.t); r.t = setTimeout(() => this.reply(r), 6000); }
    else if (t === 'response.completed' || t === 'response.incomplete') this.reply(r);
    else if (t === 'response.failed') { clearTimeout(r.t); r.sent = true; this.on.think(false); this.on.error(String(x.response?.error?.code || 'backend_failed')); this.cue('tell', '裏方の作業は失敗した。結果を待たず、先生の言葉だけで続ける。'); }
  }
  async run({ call_id, name, arguments: s }) {
    let v; try { v = await Promise.race([Promise.resolve(this.tool(name, JSON.parse(s || '{}'))), wait(9000).then(() => ({ error: '時間切れ' }))]); } catch (e) { v = { error: String(e?.message || e?.code || 'failed').slice(0, 200) }; }
    const output = (typeof v === 'string' ? v : JSON.stringify(v ?? null)).slice(0, 6000); return { call_id, output };
  }
  async reply(r) {
    if (r.sent) return; r.sent = true; clearTimeout(r.t); if (!r.calls.length) { this.on.think(false); return; } const g = this.gen, outs = await Promise.all(r.calls); if (g !== this.gen || this.over) return;
    for (const o of outs) this.send({ type: 'response.item.create', item: { type: 'function_call_output', ...o } }); this.send({ type: 'response.create' });
  }

  // —— 送 ——
  send(e) { if (this.dc?.readyState !== 'open') return false; try { this.dc.send(JSON.stringify({ event_id: `c${this.gen}_${++this.sent}`, ...e })); return true; } catch { return false; } }
  /** kind：guide 改變做法（可能打斷）；tell 靜靜告知；speak 要老師說出來。每次最多 500 tokens，由呼叫者分段 */
  cue(kind, content) { return this.send({ type: { guide: 'session.instructions.append', tell: 'session.thinking.append', speak: 'session.commentary.append' }[kind], delegation_id: null, content }); }
  input(on) { this.mic?.getAudioTracks().forEach(t => { t.enabled = on; }); this.send({ type: on ? 'session.input_audio.unmute' : 'session.input_audio.mute' }); }
  mute(v) { this.muted = v; if (!this.hid) this.input(!v); }
  /** 立即收聲：老師停了口才放開，不用等它聽懂 */
  quiet() { if (!this.ear) return; this.ear.muted = true; const t0 = Date.now(), n = setInterval(() => { const x = [...this.log].reverse().find(l => !l.me); if (this.over || Date.now() - t0 > 800 && Date.now() - (x?.at || 0) > 1000 || Date.now() - t0 > 8000) { clearInterval(n); this.ear.muted = false; } }, 200); }
  async level() {
    if (!this.pc?.getStats || document.hidden) return; let a = 0, b = 0; try { (await this.pc.getStats()).forEach(s => { if (s.kind !== 'audio') return; if (s.type === 'media-source') a = s.audioLevel || 0; if (s.type === 'inbound-rtp') b = s.audioLevel || 0; }); } catch { return; } this.on.level(Math.min(1, a * 3), Math.min(1, b * 3));
  }

  // —— 鏡頭 ——
  /** 鏡頭畫面可不可以直播給老師看；不可以的話，只能影低送靜態相 */
  get canShare() { return VIDEO.test(this.model) && this.cam?.currentDirection === 'sendonly'; }
  /** 開鏡頭要在手勢內呼叫 → 串流 */
  async camera(on) {
    if (!on) { const had = !!this.lens; if (this.filmAt) { this.film += Date.now() - this.filmAt; this.filmAt = 0; } this.lens?.getTracks().forEach(t => { t.onended = null; t.stop(); }); this.lens = null; if (had) { this.cam?.sender?.replaceTrack(null)?.catch?.(() => {}); this.on.camera(null); } return null; }
    if (this.lens) return this.lens; let s; try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); } catch (e) { throw new CloudError(CAM[e?.name] || 'cam_failed'); }
    if (this.over || this.hid || !this.live) { s.getTracks().forEach(t => t.stop()); throw new CloudError('cancelled'); } this.lens = s; const t = s.getVideoTracks()[0]; t.onended = () => this.camera(false);
    if (this.canShare) try { await this.cam.sender.replaceTrack(t); if (this.lens === s) this.filmAt = Date.now(); } catch { /* 直播接不上，仍可以影低 */ }
    if (this.lens !== s) throw new CloudError('cancelled'); this.on.camera(s); return s;
  }

  // —— 報到、離開畫面、斷線 ——
  async beat() {
    const id = this.id; if (!id || this.over || this.state !== 'on') return; this.keep();
    try { const { left } = await api(`/v1/live/${id}/beat`, { body: { video: this.video }, wait: 20000 }); if (id !== this.id || this.over) return; this.okAt = Date.now(); this.left = left; this.on.left(left); if (left <= 0) this.end(this.ms > 58 * 60000 ? 'time' : 'budget'); }
    catch (e) { if (id !== this.id || this.over) return; if (e.code === 'not_found') this.end('server'); else if (e.code === 'login_required') this.end('logout'); else if (Date.now() - this.okAt > 150000) this.end('unwatched'); } // 後端太久沒有回音，就沒有人看着時間和費用
  }
  /** 切到其他 app 或分頁：立刻靜音、關鏡頭；兩分鐘內回來就繼續，否則下課 */
  watch() {
    const hide = () => {
      if (this.over) return; const h = document.hidden; if (h === !!this.hid) return;
      if (h) { this.hid = Date.now(); this.camera(false); if (this.live) { this.input(false); this.on.away(true); } this.awayT = setTimeout(() => { if (this.hid) this.end('away'); }, AWAY); return; }
      const ms = Date.now() - this.hid; this.hid = 0; clearTimeout(this.awayT); if (ms > AWAY) { this.end('away'); return; } if (this.live) { if (!this.muted) this.input(true); this.play(); this.on.away(false); } // 系統會凍結計時器，所以回來時再算一次
    }, bye = () => this.bye(), again = () => { if (this.ear && this.live && !this.hid) setTimeout(() => { if (this.live && this.ear.paused) this.play(); }, 400); };
    document.addEventListener('visibilitychange', hide); addEventListener('pagehide', bye); this.ear.addEventListener('pause', again);
    this.off = () => { document.removeEventListener('visibilitychange', hide); removeEventListener('pagehide', bye); this.ear?.removeEventListener('pause', again); clearTimeout(this.awayT); };
  }
  /** 上游說結束了 */
  closed(e) {
    this.done = { reason: e.reason, seconds: +e.usage?.seconds || this.now }; this.now = this.done.seconds; this.shutDown?.(this.done); if (this.over) return;
    if (['connection_lost', 'remote_hangup'].includes(e.reason)) this.lost(); else this.end({ expired: 'time', content: 'content' }[e.reason] || (this.left !== null && this.left < 100 ? this.ms > 58 * 60000 ? 'time' : 'budget' : 'server')); // 後端叫停時，這個通知可能比報到的回覆先到
  }
  /** 斷線：不能接回同一節，要開新的一節並交上近段逐字稿。只自動重連一次 */
  async lost() {
    if (this.over || !['on', 'waiting'].includes(this.state)) return; if (this.again) { this.end('lost'); return; } this.again = true; const first = this.state === 'waiting' && !this.t0; if (first) return; // 未開始就斷：start() 會收到錯誤
    this.turn('lost'); this.camera(false); this.drop(); if (navigator.onLine === false) await Promise.race([new Promise(ok => addEventListener('online', ok, { once: true })), wait(60000)]);
    await this.book(); if (this.over) return;
    try { await this.connect({ past: this.log }); } catch (e) { if (!this.over) { this.fail = e; this.end('lost'); } }
  }
  /** 拆掉連線。不處理記帳 */
  drop() { this.gen++; clearInterval(this.beatT); clearInterval(this.levelT); clearTimeout(this.gone); for (const r of this.rounds.values()) clearTimeout(r.t); this.rounds.clear(); try { this.dc?.close(); } catch { /* 已關 */ } try { this.pc?.close(); } catch { /* 已關 */ } this.dc = this.pc = this.sender = this.cam = null; if (this.ear) this.ear.srcObject = null; }
  /** 報告結束並記帳。後端叫上游停，所以就算這邊的連線早已斷了也停得到。送不到就留着編號，下次打開再報（見 sweepOld） */
  async book(keepalive) {
    const id = this.id; if (!id) return; this.id = ''; const body = { video: this.video, ...(this.done ? { seconds: this.done.seconds } : {}) }; this.film = 0; if (this.filmAt) this.filmAt = Date.now();
    for (let n = 0; n < 3; n++) {
      try { const r = await api(`/v1/live/${id}/end`, { body, wait: 20000, keepalive }); this.secs += r.seconds || 0; this.usd += r.usd || 0; if (ls.get()?.id === id) ls.set(null); return; }
      catch (e) { if (e.code === 'login_required') { this.secs += this.now || 0; return; } if (!AGAIN.includes(e.code)) { this.secs += this.now || 0; if (ls.get()?.id === id) ls.set(null); return; } if (keepalive) return; if (n < 2) await wait(1500 * (n + 1)); }
    } this.secs += this.now || 0;
  }
  /** 立刻關咪、關鏡頭、收聲 */
  hush() { this.camera(false); this.mic?.getTracks().forEach(t => { t.onended = t.onmute = t.onunmute = null; t.stop(); }); this.mic = null; if (this.ear) { this.ear.pause(); this.ear.muted = true; } }
  /** 下課。why：user、done、time、budget、away、idle、leave、logout、lost、content、server、unwatched、failed。→ {why, seconds, usd} */
  end(why = 'user') {
    if (this.over) return this.over; this.t1 = Date.now(); this.state = 'closing'; this.why = why; let ok; this.over = tail = new Promise(f => { ok = f; }); this.gate.abort(); this.hush(); this.on.state('closing');
    (async () => {
      // 正常結束要等 session.closed，才知道實際秒數；最多等八秒，之後由後端追問
      if (!this.done && this.dc?.readyState === 'open') { const got = new Promise(f => { this.shutDown = f; }); if (this.send({ type: 'session.close' })) await Promise.race([got, wait(8000)]); }
      this.drop(); this.off?.(); await this.book(); this.state = 'over'; const r = { why, seconds: Math.round(this.secs), usd: this.usd }; this.on.state('over'); ok(r);
    })().catch(() => { this.state = 'over'; ok({ why, seconds: Math.round(this.secs), usd: this.usd }); });
    return this.over;
  }
  /** 頁面要關了，不能等：同時叫兩邊停 */
  bye() { if (this.state === 'over') return; const had = this.over; this.over ||= Promise.resolve({ why: 'leave', seconds: 0, usd: 0 }); this.t1 ||= Date.now(); this.gate.abort(); this.hush(); this.send({ type: 'session.close' }); this.book(true); if (!had) { this.state = 'over'; this.why = 'leave'; this.drop(); this.off?.(); } }
}
