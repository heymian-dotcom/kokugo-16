import { store } from './store.js';
// 朗讀。兩種聲音：Claude 的聲音，或裝置自帶的日文語音
let T = null, langs = null, cur = null, sys = [], denied = false;
const synth = globalThis.speechSynthesis, subs = new Set();
export const onVoice = f => { subs.add(f); return () => subs.delete(f); };
const emit = e => subs.forEach(f => f(e));
const loadSys = () => { try { sys = synth.getVoices().filter(v => /^ja/i.test(v.lang)); } catch { sys = []; } paint(); };
export async function initVoice(use) {
  if (synth) { loadSys(); synth.addEventListener?.('voiceschanged', loadSys); }
  T = await use('tts');
  if (T) {
    langs = await T.languages?.().catch(() => null) ?? null;
    T.onState(({ reason }) => { if (reason === 'not_granted') { denied = true; T = null; paint(); } });
    T.onLine(({ line }) => { if (cur?.by === 'claude') { cur.line = cur.base + line; emit({ id: cur.id, line: cur.line }); } });
  }
  paint();
}
export const voices = () => { const have = { system: sys.length > 0, claude: !!T && !denied && (!langs || langs.includes('ja')) }; return [store.prefs.voice, 'system', 'claude'].filter((v, i, a) => have[v] && a.indexOf(v) === i); };
export const voiceInfo = () => ({ claude: !!T && !denied, system: sys.map(v => v.name) });
export function paint() { document.body?.classList.toggle('has-voice', voices().length > 0); emit({}); }
export const speaking = () => cur?.id ?? null;
export function hush() { const c = cur; cur = null; if (!c) return; if (c.by === 'claude') T?.stop?.().catch?.(() => {}); else synth?.cancel(); emit({ id: null }); }

/** 朗讀一句或一組句子。lines：字串或字串陣列；onVoice 會收到 {id, line}。讀完才 resolve；被打斷則 reject */
export async function say(what, { id = 'x', from = 0, rate = store.prefs.rate } = {}) {
  hush(); const lines = (Array.isArray(what) ? what : [what]).map(s => String(s).replace(/[〜～]/g, '').trim() || '、'); const me = cur = { id, line: from };
  let err = { code: 'unavailable' };
  try {
    for (const by of voices()) {
      me.by = by;
      try { await ENGINE[by](lines, me, rate); return; } catch (e) { err = e; if (cur !== me || !['unavailable', 'upstream_error', 'rate_limited', 'synthesis-failed', 'voice-unavailable', 'language-unavailable', 'network', 'not_granted'].includes(e?.code)) throw e; }
    }
    throw err;
  } finally { if (cur === me) { cur = null; emit({ id: null }); } }
}
const ENGINE = {
  async claude(lines, me, rate) {
    for (let i = me.line; i < lines.length; i += 10) { // 一次交十句，長課文也能一直讀下去
      if (cur !== me) throw { code: 'stopped' }; me.base = i;
      await T.speak(lines.slice(i, i + 10).map(text => ({ text: text.slice(0, 1900), language: 'ja', rate, gapBeforeMs: 180 })));
    }
  },
  async system(lines, me, rate) {
    for (let i = me.line; i < lines.length; i++) {
      if (cur !== me) throw { code: 'stopped' }; me.line = i; emit({ id: me.id, line: i });
      await new Promise((ok, no) => { const u = me.u = new SpeechSynthesisUtterance(lines[i]); u.lang = 'ja-JP'; u.rate = rate; if (sys[0]) u.voice = sys[0]; u.onend = ok; u.onerror = e => no({ code: e.error }); synth.speak(u); });
    }
  },
};
