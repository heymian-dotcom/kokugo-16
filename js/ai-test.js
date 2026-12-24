import { $, html, raw, toast } from './dom.js';
import { api, cloud, CloudError, deviceName, getDoc, setDoc } from './cloud.js';
import { MODELS, respond, models, claudeReady, voiceOf, fetchMedia, mediaURL, dropMedia, transcribe, image, dataURL, toWav, Recorder, aiMessage } from './oai.js';
import { play, stop as hushPlayer } from './player.js';
import { TOOLS, runTool, flat } from './works.js';
import { diff, same } from './jp.js';
import { obj, s, int } from './checked.js';
import { LiveLink, canLive } from './live-link.js';
import { CLAUDE_MSG } from './claude.js';
// 自我測試：用真的 OpenAI 和 Claude 逐項試。每項有逾時、失敗的原因和處理方法；報告不含秘密和內容。
// 會開咪、開鏡頭的三項不自動跑，要各自按下按鈕。

/** 朗讀測試的句子：讀音和高低音都容易錯。hard：[寫法, 讀音, 高低] */
const LINES = [
  { ja: '人気のない境内で、老人が一人、古い帳面に何かを綴っていた。', hard: [['人気', 'ひとけ', '不是「にんき」'], ['境内', 'けいだい', '不是「きょうない」'], ['一人', 'ひとり', ''], ['綴って', 'つづって', '']] },
  { ja: '橋の端で箸を落とし、慌てて拾おうとしたが、流れに攫われた。', hard: [['橋', 'はし', '低高，後面的「の」降下'], ['端', 'はし', '低高，後面的「で」不降'], ['箸', 'はし', '高低'], ['攫われた', 'さらわれた', '']] },
  { ja: '生憎の雨だが、今日中に仕上げると言った以上、後には引けない。', hard: [['生憎', 'あいにく', ''], ['今日中', 'きょうじゅう', '不是「きょうちゅう」'], ['後', 'あと', '不是「うしろ」']] },
];
const NEED = [['gpt-6.3-astra', '全部文字功能、聽聲、睇相'], ['gpt-6.2-sol', '後備'], ['gpt-6.1-terra', '後備'], ['gpt-live-1.2', '即時語音課'], ['gpt-realtime-2.1', '朗讀'], ['gpt-audio-1.5', '朗讀的後備'], ['gpt-transcribe', '聽寫'], ['gpt-image-2.6-sunburst', '圖像']];
class Wrong extends Error {} // 接通了，但結果不對
const near = (a, b) => same(diff(flat(a).replace(/[。、]/g, ''), flat(b).replace(/[。、]/g, '')));
const BACK = { main: 'gpt-6.2-sol', fast: 'gpt-6.1-terra' }; // 平時全部用 best；這兩個是它用不到時的後備
const ask = (role, input, opt = {}) => respond({ task: 'selftest', model: BACK[role] && opt.back ? BACK[role] : MODELS[role][0], effort: 'low', input, max: 4000, ...opt }); // 指明模型，不用後備，才知道哪一個有問題
const text = role => async signal => { const r = await ask(role, '「今日」の読みを、ひらがなだけで答えてください。', { signal, back: true }); if (!/きょう/.test(r.text)) throw new Wrong('接通了，但答案不對'); return { model: r.model }; };
const speakAll = engine => async signal => { const L = []; for (const l of LINES) L.push(await voiceOf(l.ja, { engine, fresh: true, signal })); clips[engine] = L.map(v => v.id); return { note: `${L.length} 句，共 ${Math.round(L.reduce((a, v) => a + (v.ms || 0), 0) / 1000)} 秒`, model: { realtime: 'gpt-realtime-2.1', audio: 'gpt-audio-1.5' }[engine] }; };
const clip = () => { const id = (clips.realtime || clips.audio)?.[0]; if (!id) throw new Wrong('要先有朗讀的聲音，請先測試「朗讀」'); return fetchMedia(id); };
/** Claude 是可選的：未接上不算失敗 */
const C = { by: 'claude', only: true }, claude = f => async signal => await claudeReady() ? f(signal) : { note: '未接上，其他功能不受影響。做法見教程的「加入第二位老師 Claude」' };
/** usd：估計費用；wait：逾時秒數 */
const TESTS = [
  { k: 'back', n: '後端和登入', d: '你的 Cloud Run、資料庫、媒體儲存', usd: 0, wait: 30, run: async signal => { const a = await api('/v1/status', { signal }), b = await api('/v1/me', { signal }); ver = a.version || ''; if (!b.media) throw new CloudError('no_media'); return { note: `版本 ${ver}` }; } },
  { k: 'models', n: '模型清單', d: '帳戶可以用哪些模型', usd: 0, wait: 30, run: async signal => { const L = await api('/v1/models', { signal }), no = NEED.filter(([m]) => !L.includes(m)); if (no.length) throw Object.assign(new CloudError('missing', { model: no.map(x => x[0]).join('、') }), { note: `缺少：${no.map(([m, d]) => `${m}（${d}）`).join('、')}` }); return { note: `需要的 ${NEED.length} 個齊全` }; } },
  { k: 'best', n: '文字：所有功能用的模型', d: MODELS.best[0], usd: 0.012, wait: 60, run: text('best') }, { k: 'main', n: '文字：第一後備', d: BACK.main, usd: 0.003, wait: 60, run: text('main') }, { k: 'fast', n: '文字：第二後備', d: BACK.fast, usd: 0.002, wait: 60, run: text('fast') },
  { k: 'json', n: '固定格式', d: '批改、出題都要用', usd: 0.004, wait: 60, run: async signal => { const r = await ask('main', '「拭う」の読みと意味を書いてください。', { signal, name: 'word', schema: obj({ reading: s('平假名'), zh: s('中文意思'), moras: int('拍數') }) }); if (!r.json?.reading || !Number.isInteger(r.json.moras)) throw new Wrong('格式不齊'); if (!/ぬぐう/.test(r.json.reading)) throw new Wrong('格式對，但讀音不對'); return { model: r.model }; } },
  { k: 'stream', n: '逐字出現', d: '回答邊寫邊顯示', usd: 0.006, wait: 60, run: async signal => { const t = Date.now(); let n = 0, first = 0; const r = await ask('main', '雪国の冬の朝を、三文の日本語で描写してください。', { signal, onText: () => { n++; first ||= Date.now() - t; } }); if (n < 3) throw new Wrong('回答不是逐步送來，可能有代理伺服器或防毒軟件攔住'); return { note: `首字 ${(first / 1000).toFixed(1)} 秒`, model: r.model }; } },
  { k: 'tool', n: '查本站字典', d: '老師查字典、搜尋作品的工具', usd: 0.006, wait: 90, run: async signal => { let used = 0; const r = await ask('main', '「便宜」という語を辞書で引いて、読みを答えてください。', { signal, system: '読みは必ず lookup で確かめてから答える。', tools: [TOOLS.lookup], onTool: (n, a) => { used++; return runTool(n, a); } }); if (!used) throw new Wrong('模型沒有使用工具'); return { note: `查了 ${used} 次`, model: r.model }; } },
  { k: 'web', n: '網上搜尋', d: '近年事實、先行研究', usd: 0.05, wait: 120, run: async signal => { const r = await ask('main', '文化庁の「国語に関する世論調査」の最新の年度を調べ、一文で答えてください。', { signal, tools: [TOOLS.web] }); if (!r.cites.length) throw new Wrong('有回答，但沒有附上來源'); return { note: `${r.cites.length} 個來源`, model: r.model }; } },
  { k: 'realtime', n: '朗讀（主要）', d: '聽一聽讀音對不對', usd: 0.04, wait: 120, run: speakAll('realtime') }, { k: 'audio', n: '朗讀（後備）', d: '主要那個失敗時用', usd: 0.04, wait: 120, run: speakAll('audio') },
  { k: 'hear', n: '聽寫', d: '錄音轉文字；用剛才的朗讀來試', usd: 0.001, wait: 60, run: async signal => { const t = await transcribe(await clip(), { signal }), v = near(t, LINES[0].ja); if (v < 0.6) throw new Wrong('聽到的字和原句差太遠'); return { note: `和原句 ${Math.round(v * 100)}% 相同`, model: 'gpt-transcribe' }; } },
  { k: 'ear', n: '聽聲', d: '老師直接聽你的朗讀，判斷讀音', usd: 0.02, wait: 120, run: async signal => { const b = await clip(), go = async x => ask('ear', [{ role: 'user', content: [{ type: 'input_audio', audio_url: await dataURL(x) }, { type: 'input_text', text: '聞こえた文をそのまま書き、「人気」が実際にどう発音されていたかを、ひらがなで書いてください。推測ではなく、聞こえた音で答えること。' }] }], { signal, name: 'ear', schema: obj({ sentence: s(), ninki: s('平假名') }) }); let r; try { r = await go(b); } catch (e) { if (!['bad_audio', 'bad_request'].includes(e.code)) throw e; r = await go(await toWav(b)); } if (near(r.json.sentence, LINES[0].ja) < 0.5) throw new Wrong('聽到的內容和原句差太遠'); heard = r.json.ninki; return { note: '聽得到內容', model: r.model }; } },
  { k: 'eye', n: '睇相', d: '影相批改、影書頁', usd: 0.006, wait: 90, run: async signal => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 640; c.height = 300; g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 300); g.fillStyle = '#111'; g.font = '92px serif'; g.fillText('図書館前', 60, 180); const b = await new Promise(f => c.toBlob(f, 'image/jpeg', 0.9)), r = await ask('best', [{ role: 'user', content: [{ type: 'input_image', image_url: await dataURL(b), detail: 'high' }, { type: 'input_text', text: '画像の文字だけを書いてください。' }] }], { signal }); if (!/図書館/.test(r.text)) throw new Wrong('認不出圖中的字'); return { model: r.model }; } },
  { k: 'image', n: '畫圖', d: '繪日記和插圖', usd: 0.04, wait: 180, run: async signal => { if (pic) dropMedia(pic).catch(() => {}); pic = await image({ prompt: '雨上がりの校庭と水たまり。水彩。文字は入れない。', quality: 'low', size: '1024x1024', signal }); picURL = await mediaURL(pic); return { model: 'gpt-image-2.6-sunburst' }; } },
  { k: 'claude', n: '第二位老師 Claude', d: '批改、審題、対談、問老師', usd: 0.03, wait: 240, run: claude(async signal => { const r = await ask('best', '「生憎」という語を lookup で引いて、読みと意味を書いてください。', { signal, ...C, name: 'word', schema: obj({ reading: s('平假名'), zh: s('中文意思') }), tools: [TOOLS.lookup], onTool: runTool }); if (!/あいにく/.test(r.json?.reading)) throw new Wrong('接通了，但答案不對'); return { model: r.model }; }) },
  { k: 'ceye', n: 'Claude 睇相', d: '影相認字的第二次核對', usd: 0.03, wait: 240, run: claude(async signal => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 640; c.height = 300; g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 300); g.fillStyle = '#111'; g.font = '92px serif'; g.fillText('音楽室前', 60, 180); const b = await new Promise(f => c.toBlob(f, 'image/jpeg', 0.9)), r = await ask('best', [{ role: 'user', content: [{ type: 'input_image', image_url: await dataURL(b) }, { type: 'input_text', text: '写っている文字だけを書いてください。' }] }], { signal, ...C }); if (!r.text.includes('音楽室')) throw new Wrong('讀到的字不對'); return { model: r.model }; }) },
];
const HANDS = [
  { k: 'mic', n: '錄音', d: '錄五秒，看看轉成甚麼字', usd: 0.001, wait: 60, tap: '錄五秒' }, { k: 'live', n: '即時語音課', d: '接通老師，十秒後自動掛線', usd: 0.03, wait: 60, tap: '試十秒' }, { k: 'cam', n: '語音課加鏡頭', d: '開鏡頭給老師看，十秒後自動關', usd: 0.04, wait: 70, tap: '試十秒' },
];
const ALL = [...TESTS, ...HANDS], byKey = Object.fromEntries(ALL.map(t => [t.k, t])), cost = L => L.reduce((a, t) => a + t.usd, 0);
/** 結果：{ok:true|false, code, note, model, ms, param, up, at} */
let R = {}, clips = {}, heard = '', pic = '', picURL = '', ver = '', now = '', ac = null, all = false, spent = null, judged = {}, link = null, rec = null, said = '', at = 0, box = '';
const redraw = () => page.draw?.();

// —— 失敗的原因和處理方法 ——
const a = (u, t) => html`<a href="${u}" target="_blank" rel="noopener">${t}</a>`, SET = 'https://platform.openai.com/settings/organization/';
const FIX = {
  upstream_verify: ['OpenAI 要先核實你的機構身分，才開放這項功能。', () => html`到 OpenAI 後台 ${a(SET + 'general', '機構設定')}，按 Verify Organization，用身分證明文件完成核實。通過後可能要等一會才生效，再按「再試」。`],
  upstream_model: ['你的 OpenAI 帳戶或專案沒有使用這個模型的權限。', () => html`到 ${a(SET + 'limits', '模型和限額')} 看帳戶有沒有這個模型；如果專案設定了只准用部分模型，要在專案設定加上它。新帳戶有時要先增值才開放。`],
  missing: ['清單上沒有這些模型。對應的功能會改用後備模型，或者用不到。', () => html`到 ${a(SET + 'limits', '模型和限額')} 查看；專案有沒有限制可用的模型，也要看一看。其他項目若然成功，可以先用着。`],
  upstream_quota: ['OpenAI 帳戶餘額用完，或者到了你在 OpenAI 設定的上限。', () => html`到 ${a(SET + 'billing/overview', '帳單')} 增值，並在 ${a(SET + 'limits', '限額')} 看看每月上限。增值後等幾分鐘再試。`],
  upstream_region: ['OpenAI 說後端所在的地區不受支援。', () => html`後端設在東京，正常應該支援。先看 ${a('https://developers.openai.com/api/docs/supported-countries', '支援地區')}；如果日本仍在清單上，請聯絡 OpenAI，或者用部署程式改到另一個地區。`],
  upstream_key: ['OpenAI 金鑰無效、已撤銷，或者權限不夠。', () => html`到 ${a(SET + 'api-keys', '金鑰')} 開一條新的（權限選 All，或者最少包括 Responses、Audio、Images、Realtime），再執行部署程式，選「更換 OpenAI 金鑰」。`],
  budget: ['本月用量已到你自己設定的上限。', () => html`到<a href="#security">登入與安全</a>調高每月上限。`],
  upstream_busy: ['OpenAI 太忙，或者短時間內問得太多。', () => '等一兩分鐘再試。經常出現的話，帳戶的速率限額可能太低，用多一點之後會自動提高。'], rate_limited: ['短時間內問得太多。', () => '等一分鐘再試。'],
  upstream_refused: ['OpenAI 拒絕了測試內容。', () => '這是測試句子，正常不會被拒。再試一次；仍然這樣就把報告交給寫程式的人。'],
  upstream_error: ['OpenAI 那邊出錯。', () => html`等幾分鐘再試，也可以看 ${a('https://status.openai.com/', 'OpenAI 狀態頁')}。`], bad_request: ['OpenAI 不接受這個要求的格式，可能接口改了。', () => '不是你的設定問題。請複製報告，交給寫程式的人。'],
  offline: ['連不上你的後端。', () => '檢查這部裝置的網絡。其他網站正常的話，到 Google Cloud 看看 Cloud Run 服務是否仍在運行、帳單是否正常。'], timeout: ['等了太久沒有結果。', () => '可能是網絡慢，或者 OpenAI 當時很忙。再試一次。'], interrupted: ['連線中途斷了。', () => '檢查網絡後再試。公司網絡有時會切斷長時間的連線，可以改用流動數據。'],
  no_media: ['後端沒有設定媒體儲存，聲音、圖像、相片都存不到。', () => '重新執行一次部署程式，它會補建儲存空間。'], login_required: ['登入已過期。', () => html`<a href="#login">重新登入</a>後再試。`],
  mic_denied: ['瀏覽器沒有使用咪高峰的權限。', () => 'iPhone：在網址列的選單打開「網站設定」，咪高峰選「允許」。電腦：按網址旁邊的圖示，允許咪高峰。'], mic_missing: ['這部裝置找不到咪高峰。', () => '接上耳機或咪高峰再試。'], mic_failed: ['咪高峰開不到。', () => '關掉正在通話或錄音的程式再試。'], bad_audio: ['錄音沒有內容，或者格式解不開。', () => '錄音時說一兩句話再試；仍然這樣就把報告交給寫程式的人。'],
  cam_denied: ['瀏覽器沒有使用鏡頭的權限。', () => 'iPhone：在網址列的選單打開「網站設定」，相機選「允許」。電腦：按網址旁邊的圖示，允許鏡頭。'], cam_missing: ['這部裝置找不到鏡頭。', () => '用有鏡頭的裝置再試；沒有鏡頭不影響其他功能。'], cam_failed: ['鏡頭開不到。', () => '關掉正在用鏡頭的程式再試。'],
  conflict: ['有另一節語音課正在進行。', () => '結束另一個分頁或裝置的語音課；如果是剛剛意外關掉的，等三分鐘。'], live_failed: ['語音連線建立不到。', () => '公司、學校或酒店的網絡可能擋住了即時語音。改用流動數據再試。'], live_lost: ['語音連線中途斷了。', () => '換一個穩定的網絡，或者改用流動數據再試。'], no_live: ['這個瀏覽器不支援即時語音。', () => '更新瀏覽器，或者用 Safari、Chrome。'],
  wrong: ['', () => '再試一次。連續幾次都這樣，就複製報告交給寫程式的人。'],
};
const fixOf = r => r.by === 'claude' && CLAUDE_MSG[r.code] ? [CLAUDE_MSG[r.code][0], () => CLAUDE_MSG[r.code][2] ? a(CLAUDE_MSG[r.code][2], CLAUDE_MSG[r.code][1]) : '等一兩分鐘再試。'] : FIX[r.code] || [aiMessage({ code: r.code }), () => '再試一次；仍然這樣就複製報告，交給寫程式的人。'];

// —— 執行 ——
/** 執行一項；結果寫入 R */
async function one(t, run = t.run) {
  now = t.k; const c = ac ||= new AbortController(), mine = new AbortController(), off = () => mine.abort(); let late = false; c.signal.addEventListener('abort', off, { once: true }); if (c.signal.aborted) off(); redraw(); const t0 = Date.now(), timer = setTimeout(() => { late = true; off(); }, t.wait * 1000);
  try { const v = await Promise.race([run(mine.signal), new Promise((_, no) => mine.signal.addEventListener('abort', () => no(new CloudError('cancelled')), { once: true }))]); R[t.k] = { ok: true, ms: Date.now() - t0, at: Date.now(), ...v }; }
  catch (e) { if (!late && c.signal.aborted) { delete R[t.k]; return false; } R[t.k] = { ok: false, code: late || e?.code === 'timeout' ? ['live', 'cam'].includes(t.k) ? 'live_failed' : 'timeout' : e instanceof Wrong ? 'wrong' : e?.code || 'internal', note: e instanceof Wrong ? e.message : e?.note || '', ...(e?.by === 'claude' ? { by: 'claude' } : {}), model: e?.model, param: e?.param, up: e?.upstream, ms: Date.now() - t0, at: Date.now() }; if (!(e instanceof CloudError || e instanceof Wrong)) console.error(e); }
  finally { clearTimeout(timer); c.signal.removeEventListener('abort', off); now = ''; } return true;
}
const keep = () => { at = Date.now(); setDoc('ai/selftest', { at, ver, dev: deviceName(), R, judged, spent }).catch(() => {}); };
const used = () => api('/v1/usage', { wait: 20000 }).then(v => v.usd, () => null);
async function runAll() {
  if (ac) return; ac = new AbortController(); all = true; R = {}; clips = {}; judged = {}; heard = ''; spent = null; box = ''; redraw(); const u0 = await used(); models();
  for (const t of TESTS) { if (!await one(t)) break; if (t.k === 'back' && !R.back.ok && ['offline', 'login_required'].includes(R.back.code)) break; redraw(); }
  const u1 = await used(); if (u0 != null && u1 != null) spent = Math.max(0, u1 - u0); ac = null; all = false; keep(); redraw();
}
async function again(k) { if (ac) return; ac = new AbortController(); const t = byKey[k]; delete R[k]; if (await one(t)) keep(); ac = null; redraw(); }
function halt() { ac?.abort(); link?.end('user'); rec?.cancel(); link = rec = null; }

// —— 要咪或鏡頭的三項。要在按鈕的處理函數內直接開咪，所以第一步不可以等 ——
const pause = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); no(new CloudError('cancelled')); }, { once: true }); });
function hand(k) {
  if (ac) return; hushPlayer(); ac = new AbortController(); said = ''; const t = byKey[k]; delete R[k]; let go;
  if (k === 'mic') { const r = rec = new Recorder({ max: 8, onTick: ({ level }) => { const m = $('#at-v'); if (m) m.value = level; } }), open = Recorder.ok ? r.start() : Promise.reject(new CloudError('mic_missing')); open.catch(() => {}); go = async signal => { try { await open; redraw(); await pause(5000, signal); const { blob, type } = await r.stop(); rec = null; redraw(); said = await transcribe(blob, { signal }); if (!said.trim()) throw new CloudError('bad_audio'); return { note: type }; } finally { r.cancel(); rec = null; } }; }
  else go = talk(k === 'cam');
  one(t, go).then(ok => { if (ok) keep(); ac = null; redraw(); });
}
/** 接通老師十秒。cam：再開鏡頭，數一數送出了幾多格畫面 */
function talk(cam) {
  if (!canLive()) return async () => { throw new CloudError('no_live'); };
  const order = cam ? 'これは接続テスト。最初に「見えていますか」と一度だけ言う。カメラの映像が届いたら、見える物の名前を日本語で一つだけ言う。質問はしない。' : 'これは接続テスト。日本語で「聞こえていますか。こちらは先生です。」と一度だけ言い、相手が話したら、聞こえた言葉を短くくり返す。質問や授業はしない。';
  const L = link = new LiveLink({ make: ({ model }) => ({ model, instructions: order, audio: { output: { voice: 'harema' } }, speech_eagerness: 'high', input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '今すぐ、声に出して始める。' }] }], delegation: { type: 'client' }, client: { data_channel: { allowed_client_events: ['session.close', 'session.input_audio.mute', 'session.input_audio.unmute'] } } }), tool: () => ({}), on: { say: () => { said = L.log.map(x => `${x.me ? '你' : '老師'}：${x.t}`).join('\n'); const e = $('#at-said'); if (e) e.textContent = said; }, camera: v => { const e = $('#at-cam'); if (e) { e.srcObject = v; e.play?.().catch(() => {}); } } } }), open = L.start(); open.catch(() => {});
  return async signal => {
    const off = () => L.end('user'); signal.addEventListener('abort', off, { once: true });
    try {
      await open; redraw(); let frames = 0; if (cam) await L.camera(true); await pause(10000, signal); if (L.why && !['user'].includes(L.why)) throw L.fail || new CloudError('live_lost');
      if (cam) { (await L.pc?.getStats())?.forEach(x => { if (x.type === 'outbound-rtp' && x.kind === 'video') frames += x.framesSent || 0; }); }
      const model = L.model, share = L.canShare, r = await L.end('user'); link = null; if (!said) throw new Wrong('接通了，但十秒內沒有聽到老師說話'); if (cam && share && !frames) throw new Wrong('鏡頭開到，但畫面送不出去');
      return { model, note: `${r.seconds} 秒${cam ? share ? `，送出 ${frames} 格畫面` : '，這個模型不收直播畫面，上課時改用「影低」' : ''}` };
    } finally { signal.removeEventListener('abort', off); await L.end('user'); if (link === L) link = null; }
  };
}

// —— 報告 ——
const MARKS = { good: '讀得對', bad: '有讀錯' };
function report() {
  const L = [`國語十六年　AI 自我測試　${new Date(at || Date.now()).toLocaleString('sv-SE')}`, `後端 ${ver || '不明'}　裝置 ${deviceName()}`]; for (const t of ALL) { const r = R[t.k]; L.push(`[${r ? r.ok ? '成功' : '失敗' : '未測'}] ${t.n}${r ? `　${[r.model, r.ok ? '' : r.code, r.up && `上游 ${r.up}`, r.param && `欄位 ${r.param}`, r.ms && (r.ms / 1000).toFixed(1) + ' 秒', r.note].filter(Boolean).join('　')}` : ''}`); }
  for (const [k, v] of Object.entries(judged)) L.push(`人耳判斷　${byKey[k].n}：${MARKS[v]}`); if (spent != null) L.push(`這次約用了 US$${spent.toFixed(3)}`); return L.join('\n');
}
const row = t => {
  const r = R[t.k], on = now === t.k, F = r && !r.ok ? fixOf(r) : null, hands = HANDS.includes(t);
  return html`<li class="at"><div class="row sp"><div class="grow"><b>${t.n}</b><span class="note">${on ? '測試中' : r?.ok ? [r.model, r.note, r.ms > 0 ? `${(r.ms / 1000).toFixed(1)} 秒` : ''].filter(Boolean).join('　') : t.d}</span></div>${on ? hands ? html`<button data-act="aitest.stop">取消</button>` : html`<span class="think" role="status">等待</span>` : html`${r ? html`<b class="mk" aria-label="${r.ok ? '成功' : '失敗'}">${r.ok ? '○' : '×'}</b>` : ''}${hands ? html`<button data-act="aitest.hand" data-arg="${t.k}" ${raw(ac ? 'disabled' : '')}>${r ? '再試' : t.tap}</button>` : r ? html`<button class="quiet" data-act="aitest.again" data-arg="${t.k}" ${raw(ac ? 'disabled' : '')}>再試</button>` : ''}`}</div>
    ${F ? html`<div class="ans"><p><b>${r.code === 'wrong' ? r.note : F[0]}</b>${r.code === 'missing' ? html`<br>${r.note}` : ''}</p><p>${F[1]()}</p>${r.code === 'wrong' || r.code === 'missing' ? '' : html`<p class="note">代號 ${r.code}${r.up ? `／${r.up}` : ''}${r.param ? `／${r.param}` : ''}${r.model ? `　${r.model}` : ''}</p>`}</div>` : ''}
    ${r?.ok && clips[t.k] ? voices(t.k) : ''}${t.k === 'ear' && r?.ok && heard ? html`<p class="note">老師聽到「人気」讀作「<span lang="ja">${heard}</span>」。這一句應該讀「<span lang="ja">ひとけ</span>」。</p>` : ''}${t.k === 'image' && r?.ok && picURL ? html`<img src="${picURL}" alt="測試用的 AI 圖像：雨後的操場" width="180" height="180" style="margin:6px 0">` : ''}
    ${t.k === 'mic' && on ? html`<p class="rec">${rec ? html`<i></i>錄音中，說一兩句日文<meter id="at-v" min="0" max="1" aria-label="音量"></meter>` : '正在轉成文字'}</p>` : ''}${t.k === 'cam' && on ? html`<video id="at-cam" muted playsinline autoplay width="180" style="max-width:100%;background:#000"></video>` : ''}${hands && ['live', 'cam'].includes(t.k) && on ? html`<p class="said" id="at-said" lang="ja">${said}</p><p class="rec"><i></i>咪高峰${t.k === 'cam' ? '和鏡頭' : ''}開着，十秒後自動關</p>` : ''}${hands && !on && lastHand === t.k && said ? html`<p class="said dim" lang="ja">${said}</p>` : ''}</li>`;
};
let lastHand = '', ask1 = ''; // ask1：由其他頁的錯誤說明按過來，先看這一種怎樣處理（#aitest-<錯誤碼>）
const voices = k => html`<div class="yaku"><p class="note">AI 語音。逐句聽，對照下面難讀的字，再判斷。這裏特意不換成假名，看模型自己讀不讀得對。</p>${LINES.map((l, i) => html`<div style="margin:8px 0"><button data-act="aitest.play" data-arg="${k}:${i}" aria-label="播放第 ${i + 1} 句">播放</button> <span lang="ja" style="font-size:18px">${l.ja}</span><p class="note">${l.hard.map(([w, r, n], j) => html`${j ? '　' : ''}<span lang="ja">${w} ${r}</span>${n ? `（${n}）` : ''}`)}</p></div>`)}<div class="row">${Object.entries(MARKS).map(([v, t]) => html`<button data-act="aitest.judge" data-arg="${k}:${v}" aria-pressed="${judged[k] === v}">${judged[k] === v ? '✓ ' : ''}${t}</button>`)}</div>${judged[k] === 'bad' ? html`<p class="note">課文朗讀會先把難讀的詞換成假名才送出，所以比這裏準。兩個都有錯而差得遠，就在報告註明是哪一句。</p>` : ''}</div>`;
const page = {
  async enter(arg) { box = ''; ask1 = Object.hasOwn(FIX, arg) ? arg : ''; if (ac || Object.keys(R).length) return; const d = await getDoc('ai/selftest').catch(() => null); if (d?.R) { R = d.R; judged = d.judged || {}; spent = d.spent ?? null; at = d.at; ver = d.ver || ''; } },
  render() {
    const n = TESTS.filter(t => R[t.k]).length, bad = ALL.filter(t => R[t.k] && !R[t.k].ok).length, some = Object.keys(R).length;
    return html`<div class="band"><div class="in" style="max-width:820px"><h1>AI 自我測試</h1>${ask1 ? html`<div class="ans" style="margin:12px 0"><p><b>${FIX[ask1][0]}</b></p><p>${FIX[ask1][1]()}</p></div>` : ''}<p style="margin-top:8px">用你的 OpenAI 帳戶（和 Claude，如果已經接上）逐項試一次，失敗會說明原因和怎樣處理。首 ${TESTS.length} 項自動進行，約兩至四分鐘，估計用 <b>US$${cost(TESTS).toFixed(2)}</b>。最後三項要開咪或鏡頭，由你逐項按，合共約 US$${cost(HANDS).toFixed(2)}。</p>
      <div class="row" style="margin:14px 0">${ac && all ? html`<button data-act="aitest.stop">取消</button><span role="status">正在測試第 ${Math.min(n + 1, TESTS.length)}／${TESTS.length} 項</span>` : html`<button class="pri" data-act="aitest.all" ${raw(ac ? 'disabled' : '')}>${some ? '全部重新測試' : '開始測試'}</button>`}${some && !ac ? html`<button data-act="aitest.copy">複製報告</button>` : ''}</div>
      ${some && !ac ? html`<p role="status"><b>${bad ? `${bad} 項失敗` : '測過的項目全部成功'}</b>　${at ? new Date(at).toLocaleString('zh-HK') : ''}${spent != null ? `　約用了 US$${spent.toFixed(3)}` : ''}</p>` : ''}${box ? html`<label for="at-r">報告</label><textarea id="at-r" rows="10" readonly>${box}</textarea>` : ''}
      <ul class="rows">${TESTS.map(row)}</ul><h2 style="margin-top:28px">要開咪或鏡頭</h2><ul class="rows">${HANDS.map(row)}</ul><p class="note">報告只有項目名稱、模型、時間和錯誤代號，沒有金鑰、登入憑證，也沒有你說過的話。</p></div></div>`;
  },
  mount() { const e = $('#at-cam'); if (e && link?.lens) { e.srcObject = link.lens; e.play?.().catch(() => {}); } },
  leave() { halt(); hushPlayer(); for (const id of [pic, ...Object.values(clips).flat()]) if (id && cloud.in) dropMedia(id).catch(() => {}); clips = {}; pic = picURL = ''; if (!cloud.in) { R = {}; judged = {}; said = heard = ''; } },
  acts: {
    all: runAll, stop: halt, again: k => again(k), hand: k => { lastHand = k; hand(k); }, play: x => { const [k, i] = x.split(':'); play([{ media: clips[k][+i] }], { id: 'aitest', title: '自我測試' }).catch(e => { if (e?.code !== 'stopped') toast(aiMessage(e)); }); },
    judge: x => { const [k, v] = x.split(':'); judged[k] = v; keep(); redraw(); },
    copy: async () => { const t = report(); try { await navigator.clipboard.writeText(t); toast('報告已複製'); } catch { box = t; redraw(); $('#at-r')?.select(); } },
  },
};
export default page;
