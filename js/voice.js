import { store } from './store.js';
import { cloud } from './cloud.js';
import { toast } from './dom.js';
// 朗讀。兩種聲音：線上的（claude.ai 內是 Claude，自己的後端是 AI 老師；內部一律叫 claude），或裝置自帶的日文語音
let T = null, langs = null, cur = null, sys = [], denied = false, turn = 0;
const synth = globalThis.speechSynthesis, subs = new Set();
export const onVoice = f => { subs.add(f); return () => subs.delete(f); };
const emit = e => subs.forEach(f => f(e));
const loadSys = () => { try { sys = synth.getVoices().filter(v => /^ja/i.test(v.lang)); } catch { sys = []; } paint(); };
/** 登入、登出後會再叫一次 */
export async function initVoice(use) {
  const me = ++turn; if (cur?.by === 'claude') hush(); T = null; denied = false; langs = null;
  if (synth) { loadSys(); synth.addEventListener?.('voiceschanged', loadSys); }
  const t = await use('tts'); if (me !== turn) return; T = t;
  if (T) {
    langs = await T.languages?.().catch(() => null) ?? null;
    T.onState(({ reason }) => { if (reason === 'not_granted') { denied = true; T = null; paint(); } });
    T.onLine(({ line }) => { if (cur?.by === 'claude') { cur.line = cur.base + line; emit({ id: cur.id, line: cur.line }); } });
  }
  paint();
}
/** word：只讀一個詞。自動模式下，課文用 AI 老師的聲音，單詞用裝置的聲音（即時，不用等） */
export const voices = word => { const have = { system: sys.length > 0, claude: !!T && !denied && (!langs || langs.includes('ja')) }; return [store.prefs.voice, ...(cloud.in && !word ? ['claude', 'system'] : ['system', 'claude'])].filter((v, i, a) => have[v] && a.indexOf(v) === i); };
export const voiceInfo = () => ({ claude: !!T && !denied, by: cloud.in ? 'AI 老師' : 'Claude', system: sys.map(v => v.name) });
export function paint() { document.body?.classList.toggle('has-voice', voices().length > 0); emit({}); }
export const speaking = () => cur?.id ?? null;
export function hush() { const c = cur; cur = null; if (!c) return; if (c.by === 'claude') T?.stop?.().catch?.(() => {}); else { c.cancelWait?.(); synth?.cancel(); } emit({ id: null }); }

/** 自己的後端用不了時，改用裝置的聲音繼續，但要說明原因（例如到了用量上限） */
const complain = e => import('./oai.js').then(m => toast(m.aiMessage(e))).catch(() => {});

/** 朗讀一句或一組句子。lines：字串或字串陣列；onVoice 會收到 {id, line}。讀完才 resolve；被打斷則 reject */
export async function say(what, { id = 'x', from = 0, rate = store.prefs.rate, title, speaker, echo } = {}) {
  hush(); const lines = (Array.isArray(what) ? what : [what]).map(s => String(s).replace(/[〜～]/g, '').trim() || '、'); const me = cur = { id, line: from, speaker, echo, title: title || document.querySelector('#main h1')?.textContent };
  let err = { code: 'unavailable' };
  try {
    for (const by of voices(id === 'word')) {
      me.by = by;
      try { await ENGINE[by](lines, me, rate); return; }
      catch (e) {
        err = e; if (cur !== me) throw e;
        if (by === 'claude' && T?.all) { if (['stopped', 'cancelled'].includes(e?.code)) throw e; complain(e); continue; }
        if (!['unavailable', 'upstream_error', 'rate_limited', 'synthesis-failed', 'voice-unavailable', 'language-unavailable', 'network', 'not_granted'].includes(e?.code)) throw e;
      }
    }
    throw err;
  } finally { if (cur === me) { cur = null; emit({ id: null }); } }
}
const ENGINE = {
  async claude(lines, me, rate) {
    const step = T.all ? lines.length : 10;
    for (let i = me.line; i < lines.length; i += step) { // 一次交十句，長課文也能一直讀下去
      if (cur !== me) throw { code: 'stopped' }; me.base = i;
      await T.speak(lines.slice(i, i + step).map(text => ({ text: text.slice(0, 1900), language: 'ja', rate, gapBeforeMs: 180 })), { title: me.title, echo: me.echo });
    }
  },
  async system(lines, me, rate) {
    for (let i = me.line; i < lines.length; i++) {
      if (cur !== me) throw { code: 'stopped' }; me.line = i; emit({ id: me.id, line: i });
      const at = performance.now();
      await new Promise((ok, no) => { const u = me.u = new SpeechSynthesisUtterance(lines[i]); u.lang = 'ja-JP'; u.rate = rate; if (sys[0]) u.voice = sys.find(v => v.name === me.speaker) || sys.find(v => /premium|enhanced|高品質|拡張/i.test(v.name)) || sys[0]; u.onend = ok; u.onerror = e => no({ code: e.error }); synth.speak(u); });
      if (cur === me && me.echo?.()) {
        emit({ id: me.id, line:i, echo:true });
        await new Promise(ok => {
          const t = setTimeout(ok, Math.min(45000, performance.now() - at + 600));
          me.cancelWait = () => { clearTimeout(t); ok(); };
        });
        me.cancelWait = null;
        if (cur !== me) throw { code: 'stopped' };
      }
    }
  },
};
