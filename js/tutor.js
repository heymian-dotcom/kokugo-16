// 即頁練習。出題與回饋分開，學生作答後才向兩位老師各送一份，不互相提供答案。
import { $, html, raw, put } from './dom.js';
import { cloud, onCloud } from './cloud.js';
import { DATA } from './ai.js';
import { STUDENT, aiNote, errBox, fence, oops } from './ai-kit.js';
import { checked, obj, s } from './checked.js';
import { claudeReady } from './oai.js';
import { AHEAD, karteSummary, noteKarte, POINTS } from './karte-core.js';

const goals = [
  '讀解根據：從一個細節推斷語氣、視角、人物心情或論據的作用',
  '助詞與語感：比較本文的助詞、和語、句末或敬語與一個看似可換的說法',
  '日文改寫：要求學生換一個視角、語域或句式，保留指定的語意',
];
const question = obj({ taskJa:s('日文一題，指定答題範圍和一個明確條件，能用一至三句回答'), hint:s('繁中一步提示，不揭答案'), evidence:s('出題依據，逐字抄錄連續的本文片段') });
const feedback = obj({
  evidence:s('逐字抄錄連續的本文片段'), quote:s('學生答案中值得討論的連續原話，逐字抄錄，最多四十字'),
  comment:s('繁中兩三句，對照本文與學生原話。分開可成立的解讀和語言錯誤，指出一個可操作的改進'),
  revision:s('保留學生意思的自然日語示範答案'), next:s('針對這次的弱點追問一題。必須只看本文即可回答，學生答對則增加難度'),
  point:POINTS.items,
});
const names = { gpt:'GPT', claude:'Claude' };
function check(v, text, answer) {
  const errors = [];
  const has = (source, value) => typeof value === 'string' && value.trim() && source.includes(value);
  if (!has(text,v?.evidence)) errors.push('evidence 必須逐字出自本文');
  if (answer && (!has(answer,v?.quote) || v.point?.quote !== v.quote)) errors.push('quote 和 point.quote 都要相同，逐字出自學生答案');
  for (const k of answer ? ['comment','revision','next'] : ['taskJa','hint']) if (!v?.[k]?.trim()) errors.push(k + ' 不可空白');
  return errors;
}
export function openTutor({ text, goal, unit }) {
  if (!cloud.in || !text.trim() || $('#tutor')) return;
  const d = document.createElement('dialog');
  d.id = 'tutor'; d.setAttribute('aria-label','雙師練習'); document.body.append(d); globalThis.__k16Dialog?.(d);
  let mode = 0, dual = null, author = 'gpt', q, answer = '', reviews = {}, errors = {}, msg = '', personal = false, previous = '', ac;
  const off = onCloud(() => { if (!cloud.in) d.close(); });
  const close = () => d.close();
  addEventListener('hashchange',close);
  d.onclose = () => { ac?.abort(); off(); removeEventListener('hashchange',close); d.remove(); };
  const teachers = () => dual ? ['gpt','claude'] : ['gpt'];
  const button = (key,label,pri = false) => html`<button class="${pri ? 'pri' : ''}" data-do="${key}">${label}</button>`;
  function draw() {
    const pending = !!ac, started = Object.keys(reviews).length + Object.keys(errors).length;
    put(d, html`<div class="row sp"><h2>雙師練習</h2>${button('close','關閉')}</div>
    <p class="note">${dual === null ? '正在確認老師連線…' : dual ? 'GPT 和 Claude 各自評閱，互相看不到對方的答案。' : '目前只可使用 GPT。'} 關閉會結束這次練習。</p>
    <blockquote lang="ja">${text}</blockquote>
    ${!q ? html`<label for="aim">練習重點</label><select id="aim" ${raw(pending ? 'disabled' : '')}>${goals.map((g,i) => html`<option value="${i}" ${raw(mode === i ? 'selected' : '')}>${g.split('：')[0]}</option>`)}</select>
    <label><input type="checkbox" id="personal" ${raw(pending ? 'disabled' : '')} ${raw(personal ? 'checked' : '')}> 出題時參考我的學習病歷摘要</label>
    <p class="note">按出題才會將上面這段及學習目標送給出題老師。提交後會把選段、題目及作答（含上次作答）送給${dual ? '兩位老師' : 'GPT'}。按 API 用量收費，引文不符時會要求更正一次。</p>
    ${!pending && dual !== null ? html`<div class="row">${teachers().map(t => button('ask-'+t,names[t]+' 出題',t === 'gpt'))}</div>` : ''}`
    : html`<p class="note">${names[author]} · ${goals[mode].split('：')[0]}</p><h3 lang="ja">${q.taskJa}</h3>
    ${q.hint ? html`<details><summary>提示</summary>${q.hint}</details>` : ''}
    ${started || pending ? html`<p>我的回答</p><p lang="ja">${answer}</p>` : html`<label for="tutor-a">試用日文回答</label>
      <textarea id="tutor-a" rows="3" maxlength="600" lang="ja">${answer}</textarea>
      ${button('submit', dual ? '交給兩位老師' : '交給 GPT',true)}`}
    ${teachers().map(t => {
      const r = reviews[t];
      return r ? html`<section><h3>${names[t]} · ${t === 'gpt' ? '讀解與論證' : '語感與表達'}</h3>
        <p class="note">本文　<span lang="ja">${r.evidence}</span></p><p lang="ja">「${r.quote}」</p><p>${r.comment}</p>
        <details><summary>日文示範</summary><p lang="ja">${r.revision}</p></details>
        <p lang="ja">${r.next}</p>
        ${!pending ? html`<div class="row">${button('follow-'+t,'答這條追問')}${r.saved ? '已記入病歷' : button('save-'+t,'記入學習病歷')}</div>` : ''}</section>`
        : errors[t] ? errBox(names[t]+'　'+errors[t], pending ? '' : button('retry-'+t,'只重試 '+names[t])) : '';
    })}
    ${started && !pending ? html`<div class="row">${button('edit','修改答案')}${button('reset','再出一題')}</div>` : ''}`}
    ${pending ? html`<div class="row" role="status"><span class="think">${q ? '正在評閱' : '正在出題'}</span>${button('cancel','取消')}</div>` : ''}
    ${errBox(msg)}${aiNote('引文經逐字核對，解讀和改寫仍需自行判斷。')}`);
  }
  function stop() {
    ac?.abort(); ac = null;
    if (Object.keys(reviews).length) for (const t of teachers()) if (!reviews[t]) errors[t] ||= '已取消';
    draw();
  }
  async function request(t,signal) {
    const grading = !!q;
    const role = !grading ? '出一題。避免透露答案。' : t === 'gpt' ? '評閱學生作答，重點是推論、本文證據和是否符合題意，也檢查日語。' : '獨立評閱學生作答，重點是日語是否自然、助詞與語域，並檢查是否符合本文和題意。';
    const context = !grading && personal ? await karteSummary() : '';
    if (signal.aborted) return;
    const r = await checked({
      task:'reader-tutor', name: grading ? 'reader_review' : 'reader_question', model:'best', effort:'high',
      by:t === 'claude' ? t : '', only:true, signal, context, schema:grading ? feedback : question,
      system:`你是國語老師。${STUDENT}${DATA}${AHEAD}只依據這段日文，不補故事或猜出處。${role}
        學習重點：${goals[mode]}。若有課堂目標，只取適用於選段的技巧。引文不可改動標點或用省略號。
        評閱時 point.quote 必須和 quote 完全相同，point 只記一點有原話支持的進步或困難。追問要獨立成題，避免離開本文。`,
      input:[fence('本文',text),fence('課堂目標',goal),grading ? fence('題目',q.taskJa) + fence('學生答案',answer) + (previous ? fence('上次作答，供比較',previous) : '') : ''].join('\n'),
    }, v => check(v,text,grading ? answer : ''));
    if (signal.aborted) return;
    if (r.bad.length) throw new Error('quote');
    if (grading) reviews[t] = r.json;
    else { author = t; q = r.json; }
  }
  async function run(list) {
    const signal = (ac = new AbortController()).signal;
    msg = ''; draw();
    await Promise.all(list.map(async t => {
      try { await request(t,signal); } catch(e) {
        if (signal.aborted) return;
        const reason = e.message === 'quote' ? '引文或答案格式核對不到，已略去這份結果。' : oops(e);
        if (!q) msg = reason; else errors[t] = reason;
      }
      if (!signal.aborted) draw();
    }));
    if (!signal.aborted) { ac = null; draw(); }
  }
  d.oninput = e => {
    if (e.target.id === 'tutor-a') answer = e.target.value;
    if (e.target.id === 'aim') mode = +e.target.value;
    if (e.target.id === 'personal') personal = e.target.checked;
  };
  d.onclick = async e => {
    const btn = e.target.closest('[data-do]'); if (!btn) return;
    const [action,t] = btn.dataset.do.split('-');
    if (action === 'close') return close();
    if (action === 'cancel') return stop();
    if (ac || !cloud.in) return;
    msg = '';
    if (action === 'ask') return run([t]);
    if (action === 'submit') {
      if (!answer.trim()) { msg = '請先寫下你的答案。'; draw(); return; }
      return run(teachers());
    }
    if (action === 'retry') { delete errors[t]; return run([t]); }
    if (action === 'save') {
      const r = reviews[t]; btn.disabled = true;
      r.saved = !!await noteKarte({ kind:'tutor', unit, points:[r.point] });
      if (!r.saved) msg = '未能儲存病歷。';
    } else {
      if (action === 'reset') { q = null; previous = answer = ''; }
      if (action === 'follow') { q = { taskJa:reviews[t].next }; author = t; previous = answer; answer = ''; }
      errors = {}; reviews = {}; d.scrollTop = 0;
    }
    draw();
  };
  draw(); d.showModal();
  claudeReady().then(v => { if (d.open) { dual = v; draw(); } });
}
