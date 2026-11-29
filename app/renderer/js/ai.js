// Local AI: the "AI models" dialog (which translator / chat model, how well this PC runs each one, downloads) and the
// "ask AI" panel — a chat about the language with Qwen3.5 running on this PC (chat.rs), answers streamed word by word;
// it can also look into the learner's lessons / cards (agent.js) and keeps past conversations (history view).
// Free, offline, no limit. On 8 GB cards the translator and the chat model take turns on the card (Rust swaps them).
import { api, native, T, esc, $, toast, bus, htmlBox, confirmBox, remember, lang as uiLang } from './core.js';
import { icon } from './icons.js';
import { S, save, loadSrc, saveSrc, uid } from './store.js';
import { speak } from './words.js';
import { current } from './reader.js';
import { TOOLS, RULES, openLessonLine, runTool } from './agent.js';
const speakZh = () => speak('你好，欢迎来到中文课。今天我们一起学习吧。', 'zh');
/** Settings › เสียงจีน picked a voice that is not downloaded yet: ask, download (progress in a toast), then use it */
export async function voiceDownload(m, onChange) {
  const ok = await confirmBox(T`โหลดเสียง ${uiLang === 'en' ? m.en : m.th}?`, T`ไฟล์ ${Math.round(m.size / 1e6)} MB โหลดครั้งเดียวจากหน้าโมเดลของ sherpa-onnx (ฟรี) แล้วใช้ในเครื่องได้ตลอด`, T`โหลด`);
  if (!ok) return;
  const r = await api.invoke('ai:download', { id: m.id });
  if (r && r.reason === 'disk') return toast(T`ที่ในดิสก์ไม่พอ`, { kind: 'err' });
  if (r && r.have) { S.set.voiceZh = m.id; save(); onChange && onChange(); return speakZh(); }
  toast(T`กำลังโหลดเสียง… เสร็จแล้วจะเปลี่ยนให้เอง`);
  onChange && onChange();
  const off = api.on('ai:dl', (d) => { if (d.id !== m.id) return; off(); S.set.voiceZh = m.id; save(); toast(T`โหลดเสียงเสร็จแล้ว — ใช้เสียงนี้แล้ว`, { kind: 'ok' }); onChange && onChange(); speakZh(); });
}

const gb = (b) => (b < 1e9 ? Math.round(b / 1e6) + ' MB' : (b / 1e9).toFixed(1).replace(/\.0$/, '') + ' GB');
// graphics memory / RAM the way Windows shows them (8 GB card, 16 GB RAM)
const hwGb = (b) => Math.round(b / 1073741824) + ' GB';
const nm = (m) => (uiLang === 'en' ? m.en : m.th);
const FIT = {
  gpu: () => [T`การ์ดจอไหวสบาย`, 'ok'],
  part: () => [T`ไหว แต่ช้าลง (แบ่งไปใช้ CPU บางส่วน)`, 'mid'],
  cpu: () => [T`การ์ดจอไม่พอ — ใช้ CPU อย่างเดียว ช้ามาก`, 'bad'],
  no: () => [T`เครื่องนี้หน่วยความจำไม่พอ`, 'bad'],
};

/* ------------------------------------------------------------ the models dialog */
export async function aiModels() {
  if (!native) return toast(T`ใช้ได้ในโปรแกรมเท่านั้น`);
  let info = await api.invoke('ai:info');
  let timer = 0, closeFn = null;
  const body = () => {
    const card = (m) => {
      const [fit, cls] = m.kind === 'voice' ? [T`ใช้ CPU · เครื่องไหนก็ไหว`, 'ok'] : FIT[m.fit]();
      if (m.kind === 'voice') m = { ...m, chosen: S.set.voiceZh === m.id, rec: false };
      const st = m.dl.st, f = Math.round((m.dl.f || 0) * 100);
      const acts = st === 'have'
        ? `${m.chosen ? `<span class="badge ok">${icon('check')}${T`กำลังใช้`}</span>` : `<button class="pill-btn small primary" data-use="${m.id}" data-kind="${m.kind}">${T`ใช้ตัวนี้`}</button>`}<button class="icon-btn" data-del="${m.id}" title="${T`ลบไฟล์นี้ออกจากเครื่อง (โหลดใหม่ได้)`}">${icon('trash')}</button>`
        : st === 'downloading' ? `<button class="pill-btn small" data-pause="${m.id}">${icon('pause')}<span>${T`หยุดชั่วคราว`} ${f}%</span></button>`
        : `<button class="pill-btn small ${m.rec ? 'primary' : ''}" data-dl="${m.id}">${icon('download')}<span>${st === 'partial' || st === 'dlfail' ? T`โหลดต่อ (${f}%)` : T`โหลด ${gb(m.size)}`}</span></button>${st === 'partial' || st === 'dlfail' ? `<button class="icon-btn" data-del="${m.id}" title="${T`ลบที่โหลดไว้ครึ่งหนึ่ง`}">${icon('trash')}</button>` : ''}`;
      const err = st === 'dlfail' ? `<div class="aim-err">${m.dl.error === 'disk' ? T`ที่ในดิสก์ไม่พอ` : T`โหลดไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วกดโหลดต่อ`}</div>` : '';
      const speed = m.kind === 'voice' ? T`ฟังตัวอย่างได้หลังโหลด` : m.kind === 'tr' ? (m.slow <= 1 ? T`เร็วที่สุด` : T`ช้ากว่าตัวเร็ว ~${m.slow}×`) : (m.slow <= 1.2 ? T`ตอบไว` : T`ตอบช้ากว่าตัวเบา ~${Math.round((m.slow / 1.1) * 10) / 10}×`);
      return `<div class="aim${m.chosen ? ' on' : ''}">
        <div class="aim-top"><b>${esc(nm(m))}</b>${m.rec ? `<span class="badge cool">${T`แนะนำสำหรับเครื่องนี้`}</span>` : ''}</div>
        <div class="aim-meta"><span class="fit fit-${cls}">${esc(fit)}</span><span class="muted">${gb(m.size)} · ${esc(speed)}</span></div>
        ${st === 'downloading' ? `<div class="progress"><i style="width:${f}%"></i></div>` : ''}${err}
        <div class="aim-acts">${acts}</div></div>`;
    };
    const sec = (kind, title, note) => `<h4 class="aim-h">${title}</h4><p class="muted aim-note">${note}</p>${info.list.filter((m) => m.kind === kind).map(card).join('')}`;
    const vram = info.vram ? hwGb(info.vram) : T`ไม่ทราบ`;
    return `<h3>${icon('sparkle')} ${T`โมเดล AI ในเครื่อง`}</h3>
      <div class="aim-pc"><div>${icon('gpu')}<span>${esc(info.gpu || T`ไม่พบการ์ดจอ`)}</span><b>${vram}</b></div><div>${icon('layers')}<span>RAM</span><b>${hwGb(info.ram)}</b></div><div>${icon('download')}<span>${T`ที่ว่างในดิสก์`}</span><b>${gb(info.free)}</b></div></div>
      <p class="aim-rec">${recText(info)}</p>
      ${sec('tr', T`ตัวแปลภาษา`, T`แปลประโยคใต้ซับ / บทความ (TranslateGemma) — ตัวใหญ่แม่นกว่าแต่ช้ากว่า`)}
      ${sec('chat', T`AI ตอบคำถาม`, T`ปุ่ม "ถาม AI" — อธิบายคำ ประโยค ไวยากรณ์ ถามอะไรเรื่องภาษาก็ได้ (Qwen3.5)`)}
      ${sec('voice', T`เสียงจีนคมชัด`, T`เสียงผู้หญิงเพิ่มเติม ทำงานด้วย CPU ไม่ใช้การ์ดจอ — โหลดแล้วเลือกได้ที่ ตั้งค่า › เสียงจีน`)}
      <p class="muted aim-foot">${T`ทุกตัวฟรี ทำงานในเครื่อง ไม่ต้องใช้อินเทอร์เน็ต (ยกเว้นตอนโหลดครั้งแรก) ไม่จำกัดจำนวนครั้ง`}</p>
      <div class="modal-btns"><button class="pill-btn" data-x>${T`ปิด`}</button></div>`;
  };
  const paint = (m) => {
    const ab = m.querySelector('.aim-body'); if (!ab) return;
    ab.innerHTML = body();
    m.querySelector('[data-x]').onclick = () => closeFn(null);
    m.querySelectorAll('[data-use]').forEach((b) => { b.onclick = async () => { if (b.dataset.kind === 'voice') { S.set.voiceZh = b.dataset.use; save(); speakZh(); paint(m); bus.emit('ai-models'); return; } await api.invoke('ai:choose', { kind: b.dataset.kind, id: b.dataset.use }); toast(T`เปลี่ยนแล้ว — ใช้ตั้งแต่ประโยคถัดไป`); refresh(m); bus.emit('ai-models'); }; });
    m.querySelectorAll('[data-dl]').forEach((b) => { b.onclick = async () => { b.disabled = true; const r = await api.invoke('ai:download', { id: b.dataset.dl }); if (r && r.reason === 'disk') toast(T`ที่ในดิสก์ไม่พอ — ต้องว่างอย่างน้อย ${gb(r.need || 0)}`, { kind: 'err' }); refresh(m); }; });
    m.querySelectorAll('[data-pause]').forEach((b) => { b.onclick = async () => { await api.invoke('ai:pause', { id: b.dataset.pause }); setTimeout(() => refresh(m), 900); }; });
    m.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      const it = info.list.find((x) => x.id === b.dataset.del);
      const ok = await confirmBox(T`ลบ ${nm(it)}?`, T`ไฟล์ ${gb(it.size)} จะถูกลบออกจากเครื่อง — ถ้าจะใช้อีกต้องโหลดใหม่`, T`ลบ`, true);
      if (!ok) return aiModels();
      await api.invoke('ai:remove', { id: it.id }); if (S.set.voiceZh === it.id) { S.set.voiceZh = 3; save(); } bus.emit('ai-models'); aiModels();
    }; });
    clearTimeout(timer);
    if (info.list.some((x) => x.dl.st === 'downloading')) timer = setTimeout(() => refresh(m), 1000);
  };
  const refresh = async (m) => {
    const was = info.list.filter((x) => x.dl.st === 'downloading').map((x) => x.id);
    info = await api.invoke('ai:info');
    if (!m.querySelector('.aim-body')) return; // the dialog was closed (or replaced by a confirm box)
    for (const id of was) { const x = info.list.find((y) => y.id === id); if (x && x.dl.st === 'have') { toast(T`โหลด ${nm(x)} เสร็จแล้ว`, { kind: 'ok' }); if (x.kind === 'voice') { S.set.voiceZh = x.id; save(); speakZh(); } else if (!x.chosen) await api.invoke('ai:choose', { kind: x.kind, id: x.id }).then(() => refresh(m)); bus.emit('ai-models'); } }
    paint(m);
  };
  await htmlBox(`<div class="aim-body"></div>`, (m, close) => { closeFn = close; const mc = m.querySelector('.modal-card'); if (mc) mc.classList.add('aim-card'); paint(m); });
  clearTimeout(timer);
  bus.emit('ai-models');
}
function recText(info) {
  const tr = info.list.find((m) => m.kind === 'tr' && m.rec), ch = info.list.find((m) => m.kind === 'chat' && m.rec);
  const v = info.vram / 1073741824;
  const lead = !info.vram ? T`ไม่พบการ์ดจอแยก — ใช้ตัวเล็กจะเหมาะที่สุด` : v >= 15 ? T`การ์ดจอ ${hwGb(info.vram)} — ใช้ตัวใหญ่ได้ทั้งหมด` : v >= 7 ? T`การ์ดจอ ${hwGb(info.vram)} — ใช้ตัวใหญ่ได้ทีละตัว` : T`การ์ดจอ ${hwGb(info.vram)} — ใช้ตัวเล็กจะลื่นที่สุด`;
  const swap = info.both ? '' : ' ' + T`ตัวแปลกับ AI ตอบคำถามอยู่บนการ์ดจอพร้อมกันไม่ได้ โปรแกรมจะสลับให้เอง (ตอนสลับรอโหลดประมาณ 10 วินาที)`;
  return `${icon('target')}<span>${esc(lead)} · ${T`แนะนำ`}: <b>${esc(nm(tr))}</b> + <b>${esc(nm(ch))}</b>.${esc(swap)}</span>`;
}

/* ------------------------------------------------------------ the ask-AI panel */
// The AI can look into the learner's lessons and cards (agent.js tools): each tool it uses shows as a step in the answer,
// with links to the lines it found; adding / deleting a card waits for the learner's button. Conversations are kept in
// src\_chats.json (so backups include them) and listed by day in the history view (clock button).
const P = { open: false, msgs: [], ctx: null, busy: 0, seq: 1, state: 'off', swap: false, view: 'chat', chat: null, stop: false, ask: null };
const H = { list: null, q: '' };
const CHATS = '_chats', KEEP = 300;
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
let panel = null;
function el() {
  if (panel) return panel;
  panel = document.createElement('aside');
  panel.id = 'aipanel';
  panel.className = 'aipanel glass hidden';
  panel.innerHTML = `<div class="aip-head">${icon('sparkle')}<b id="aip-title">${T`ถาม AI`}</b><span class="aip-st muted" id="aip-st"></span><span class="ed-fill"></span>
      <button class="icon-btn" id="aip-hist" title="${T`ประวัติการคุย`}">${icon('history')}</button>
      <button class="icon-btn" id="aip-new" title="${T`เริ่มคุยใหม่`}">${icon('plus')}</button>
      <button class="icon-btn" id="aip-set" title="${T`โมเดล AI ในเครื่อง`}">${icon('gpu')}</button>
      <button class="icon-btn" id="aip-x" title="${T`ปิด (Esc)`}">${icon('x')}</button></div>
    <div class="aip-histv hidden" id="aip-histv"><div class="aip-hsearch">${icon('search')}<input id="aip-hq" spellcheck="false" placeholder="${T`ค้นในประวัติการคุย…`}"></div><div class="aip-hlist" id="aip-hlist"></div></div>
    <div class="aip-ctx" id="aip-ctx"></div>
    <div class="aip-msgs" id="aip-msgs"></div>
    <div class="aip-chips" id="aip-chips"></div>
    <div class="aip-in" id="aip-in"><textarea id="aip-q" rows="2" spellcheck="false" placeholder="${T`ถามเรื่องภาษา หรือบทเรียน / การ์ดของคุณ เช่น "คำว่า 吹牛 อยู่ตรงไหนในบทนี้" (Enter ส่ง · Shift+Enter ขึ้นบรรทัด)`}"></textarea>
      <button class="pill-btn primary" id="aip-send" title="${T`ส่ง (Enter)`}">${icon('send')}</button></div>`;
  document.body.appendChild(panel);
  panel.querySelector('#aip-x').onclick = () => closeAsk();
  panel.querySelector('#aip-new').onclick = () => newChat();
  panel.querySelector('#aip-set').onclick = () => aiModels();
  panel.querySelector('#aip-hist').onclick = () => showView(P.view === 'hist' ? 'chat' : 'hist');
  const q = panel.querySelector('#aip-q');
  q.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(q.value); }
    if (e.key === 'Escape') { e.preventDefault(); closeAsk(); }
  });
  const hq = panel.querySelector('#aip-hq');
  hq.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); showView('chat'); } });
  hq.addEventListener('input', () => { H.q = hq.value; paintHist(); });
  panel.querySelector('#aip-hlist').onclick = async (e) => {
    const d = e.target.closest('[data-hdel]');
    if (d) { e.stopPropagation(); return delChat(d.dataset.hdel); }
    const o = e.target.closest('[data-open]');
    if (o) openChat(o.dataset.open);
  };
  panel.querySelector('#aip-send').onclick = () => (P.busy ? stopAnswer() : send(q.value));
  panel.querySelector('#aip-ctx').onclick = (e) => { if (e.target.closest('[data-ctxx]')) { P.ctx = null; paintCtx(); } };
  panel.querySelector('#aip-chips').onclick = (e) => { const b = e.target.closest('[data-chip]'); if (b) send(b.dataset.chip); };
  panel.querySelector('#aip-msgs').onclick = async (e) => {
    const b = e.target.closest('[data-copy]');
    if (b) { try { await navigator.clipboard.writeText(P.msgs[+b.dataset.copy].content); toast(T`คัดลอกแล้ว`); } catch { /* */ } }
    if (e.target.closest('[data-models]')) aiModels();
    if (e.target.closest('[data-retry]')) { const last = [...P.msgs].reverse().find((m) => m.role === 'user'); if (last && !P.busy) { P.msgs = P.msgs.slice(0, P.msgs.lastIndexOf(last)); send(last.content); } }
    const g = e.target.closest('[data-go]');
    if (g) { const [i, k, j] = g.dataset.go.split(':').map(Number); const l = (((P.msgs[i] || {}).steps || [])[k] || {}).links; if (l && l[j]) bus.emit('goto-source', l[j].go); }
    const y = e.target.closest('[data-yes],[data-no]');
    if (y && P.ask) { const s = P.ask; P.ask = null; s.resolve(y.hasAttribute('data-yes')); }
  };
  return panel;
}
export const askOpen = () => P.open;
export function closeAsk() { if (!panel) return; panel.classList.add('hidden'); document.body.classList.remove('ai-open'); P.open = false; bus.emit('ai-panel', { open: false }); }
/** open the panel; o = { kind: 'word'|'sent'|'free', lang, word?, sentence?, tr?, title? } → asks the ready-made question */
export async function openAsk(o = {}) {
  const p = el();
  p.classList.remove('hidden'); document.body.classList.add('ai-open');
  P.open = true;
  loadChats();
  if (o.sentence || o.word) P.ctx = { lang: o.lang || 'en', word: o.word || '', sentence: o.sentence || '', tr: o.tr || '', title: o.title || '' };
  if (P.view !== 'chat' && (o.word || o.sentence)) showView('chat'); else { paintCtx(); paintMsgs(); }
  const st = native ? await api.invoke('chat:state') : { state: 'browser' };
  P.swap = !!st.swap; bus.emit('ai-panel', { open: true, swap: P.swap });
  setState(st);
  if (st.state === 'nomodel' || st.state === 'dlfail' || st.state === 'downloading') { paintMsgs(); return; }
  if (native) api.invoke('chat:warm');
  if (o.kind === 'word' && o.word) send(o.lang === 'zh' ? T`อธิบายคำว่า "${o.word}" ในประโยคนี้ — ความหมาย พินอิน วิธีใช้ และตัวอย่าง 2 ประโยค` : T`อธิบายคำว่า "${o.word}" ในประโยคนี้ — ความหมาย วิธีใช้ และตัวอย่าง 2 ประโยค`);
  else if (o.kind === 'sent' && o.sentence) send(T`อธิบายประโยคนี้ให้หน่อย — แปลทีละส่วน ไวยากรณ์ที่ใช้ และสำนวนที่น่าจำ`);
  else if (P.view === 'chat') setTimeout(() => p.querySelector('#aip-q').focus(), 50);
}
function showView(v) {
  P.view = v;
  const hist = v === 'hist';
  panel.querySelector('#aip-histv').classList.toggle('hidden', !hist);
  for (const id of ['aip-msgs', 'aip-in']) panel.querySelector('#' + id).classList.toggle('hidden', hist);
  panel.querySelector('#aip-hist').classList.toggle('on', hist);
  panel.querySelector('#aip-title').textContent = hist ? T`ประวัติการคุย` : T`ถาม AI`;
  if (hist) { loadChats().then(paintHist); setTimeout(() => panel.querySelector('#aip-hq').focus(), 50); panel.querySelector('#aip-ctx').classList.add('hidden'); panel.querySelector('#aip-chips').innerHTML = ''; }
  else { paintMsgs(); setTimeout(() => panel.querySelector('#aip-q').focus(), 50); }
}
function setState(st) {
  P.state = st.state;
  const t = { off: T`พร้อม (เปิดเมื่อถาม)`, loading: T`กำลังโหลด AI…`, ready: T`พร้อม`, fail: T`ใช้ไม่ได้`, nomodel: T`ยังไม่ได้โหลด`, downloading: T`กำลังโหลด ${Math.round((st.f || 0) * 100)}%`, dlfail: T`โหลดไม่สำเร็จ`, browser: '—' }[st.state] || st.state;
  const s = panel && panel.querySelector('#aip-st'); if (s) s.textContent = t;
}
function paintCtx() {
  if (P.view !== 'chat') return;
  const c = P.ctx, box = panel.querySelector('#aip-ctx');
  box.innerHTML = c ? `<span class="aip-ctx-l">${T`กำลังคุยเรื่อง`}</span><span class="aip-ctx-t ${c.lang}">${esc(c.word ? c.word + ' · ' : '')}${esc(c.sentence.slice(0, 120))}</span><button class="icon-btn" data-ctxx title="${T`ไม่ต้องใช้ประโยคนี้`}">${icon('x')}</button>` : '';
  box.classList.toggle('hidden', !c);
  const zh = c ? c.lang === 'zh' : false;
  const lesson = current() && current().src;
  const chips = P.msgs.length ? [T`ยกตัวอย่างเพิ่มอีก 3 ประโยค`, T`ต่างจากคำที่คล้ายกันยังไง`, T`อธิบายให้ง่ายกว่านี้`, T`ทำแบบฝึกหัดสั้นๆ ให้หน่อย`]
    : c ? [T`อธิบายประโยคนี้`, zh ? T`ประโยคนี้ใช้ไวยากรณ์อะไร` : T`ประโยคนี้ใช้ tense อะไร`, T`คำไหนในประโยคนี้ควรจำ`, T`พูดแบบนี้สุภาพไหม`]
    : lesson ? [T`สรุปบทเรียนนี้ให้หน่อย`, T`คำไหนในบทเรียนนี้ควรจำ`, T`การ์ดที่ต้องทวนวันนี้มีอะไรบ้าง`, T`เรียนต่อเนื่องมากี่วันแล้ว`]
    : [T`การ์ดที่ต้องทวนวันนี้มีอะไรบ้าง`, T`มีบทเรียนอะไรบ้าง`, T`เรียนต่อเนื่องมากี่วันแล้ว`];
  panel.querySelector('#aip-chips').innerHTML = chips.map((x) => `<button class="chip" data-chip="${esc(x)}">${esc(x)}</button>`).join('');
}
function stepsHtml(m, i) {
  if (!m.steps || !m.steps.length) return '';
  return `<div class="aip-steps">${m.steps.map((s, k) => {
    if (s.ask) return `<div class="aip-ask${s.ask.danger ? ' danger' : ''}"><div class="aip-ask-h">${icon(s.ask.icon || 'info')}<b>${esc(s.ask.title)}</b></div><div class="aip-ask-b">${s.ask.body}</div>
      <div class="aip-ask-btns"><button class="pill-btn small ${s.ask.danger ? 'warn' : 'primary'}" data-yes>${esc(s.ask.yes)}</button><button class="pill-btn small" data-no>${T`ไม่เอา`}</button></div></div>`;
    return `<div class="aip-step">${icon(s.icon || 'check')}<span>${esc(s.text)}</span></div>${s.links && s.links.length ? `<div class="aip-links">${s.links.map((l, j) => `<button class="aip-link" data-go="${i}:${k}:${j}" title="${T`ไปที่บรรทัดนี้`}">${esc(l.label)}</button>`).join('')}</div>` : ''}`;
  }).join('')}</div>`;
}
function paintMsgs() {
  if (P.view !== 'chat') return;
  const box = panel.querySelector('#aip-msgs');
  if (!P.msgs.length) {
    const need = P.state === 'nomodel' || P.state === 'dlfail' || P.state === 'downloading';
    box.innerHTML = `<div class="aip-empty">${icon('sparkle')}<p>${need ? T`ต้องโหลด AI ตอบคำถามก่อน (ฟรี ครั้งเดียว ใช้ได้ในเครื่องตลอด)` : T`ถามเรื่องภาษาได้ทุกอย่าง — AI ทำงานในเครื่องคุณ ฟรี ไม่จำกัด ไม่ส่งข้อมูลออกไปไหน`}</p>${need ? `<button class="pill-btn primary" data-models>${icon('download')}<span>${T`เลือก / โหลดโมเดล`}</span></button>` : `<p class="muted">${T`AI ค้นบทเรียน ดูการ์ด และพาไปที่บรรทัดได้ — ถ้าจะเพิ่มหรือลบการ์ดจะถามคุณก่อนเสมอ`}</p><p class="muted">${T`คำตอบจาก AI อาจผิดได้ ถ้าไม่แน่ใจให้เทียบกับพจนานุกรม`}</p>`}</div>`;
  } else box.innerHTML = P.msgs.map((m, i) => {
    if (m.role === 'user') return `<div class="aip-m me">${esc(m.content)}</div>`;
    const waiting = m.live && !m.content && !(m.steps || []).some((s) => s.ask);
    const wait = waiting ? `<span class="aip-wait">${P.state !== 'ready' ? esc(T`กำลังโหลด AI เข้าการ์ดจอ… (ครั้งแรกประมาณ 10–20 วินาที)`) : (m.steps || []).length ? esc(T`กำลังดูข้อมูล…`) : ''}<b class="spin"></b></span>` : '';
    return `<div class="aip-m ai${m.err ? ' err' : ''}">${stepsHtml(m, i)}${m.content ? md(m.content) : ''}${wait}${m.err ? `<button class="pill-btn small" data-retry>${icon('replay')}<span>${T`ลองอีกครั้ง`}</span></button>` : ''}${m.content && !m.live ? `<button class="aip-copy icon-btn" data-copy="${i}" title="${T`คัดลอก`}">${icon('copy')}</button>` : ''}</div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
  const sb = panel.querySelector('#aip-send'); sb.innerHTML = icon(P.busy ? 'stop' : 'send'); sb.title = P.busy ? T`หยุด` : T`ส่ง (Enter)`;
  paintCtx();
}
/** tiny Markdown: **bold**, `code`, # headings, - / 1. lists, line breaks */
function md(s) {
  const lines = esc(s).split('\n');
  let out = '', list = '';
  const inline = (x) => x.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  const end = () => { if (list) { out += `</${list}>`; list = ''; } };
  for (const l of lines) {
    let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { end(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { end(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^#{1,4}\s+(.*)/))) { end(); out += `<h5>${inline(m[1])}</h5>`; }
    else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { end(); out += '<hr>'; }
    else if ((m = l.match(/^\s*&gt;\s?(.*)/))) { end(); out += `<p class="q">${inline(m[1])}</p>`; }
    else if (!l.trim()) { end(); out += '<div class="gap"></div>'; }
    else { end(); out += `<p>${inline(l)}</p>`; }
  }
  end();
  return out;
}
function system() {
  const c = P.ctx;
  const lesson = current() && current().src;
  const lg = (c && c.lang) || (lesson && lesson.lang);
  // no lesson open = a free chat about either language
  const name = lg === 'zh' ? 'Chinese (Mandarin)' : lg === 'en' ? 'English' : 'English and Chinese (Mandarin)';
  const answerIn = uiLang === 'en' || (lg === 'zh' && S.set.zhTo === 'en') ? 'English' : 'Thai';
  // rules from testing Qwen3.5 9B (2026-11-29): it greeted ("ยินดีช่วยสอนภาษาไทย") and slipped Chinese characters into Thai
  let s = `You are a warm, patient ${name} teacher inside the learning app Prism LLearn, for a Thai learner. Always answer in ${answerIn}${answerIn === 'Thai' ? ' (ภาษาไทยที่อ่านง่าย เป็นกันเอง)' : ''}, short and clear, with small headings or bullet points when useful. Start with the answer itself — no greeting, no "I'm happy to help". Write your explanation only in ${answerIn}; use ${name === 'English' ? 'English' : 'Chinese'} only when you quote words or example sentences. When you quote them, write the original${lg !== 'en' ? ' (Chinese: + pinyin with tone marks)' : ''} + the meaning. Explain grammar simply, like a good tutor. If you are not sure, say so — never invent facts. Do not use tables.`;
  if (native) s += `\n\n${RULES}\n\n${openLessonLine()} Today is ${new Date().toISOString().slice(0, 10)}.`;
  if (c && c.sentence) s += `\n\nThe learner is looking at this sentence${c.title ? ` (from "${c.title}")` : ''}:\n${c.sentence}${c.tr ? `\nTranslation: ${c.tr}` : ''}${c.word ? `\nThe word they clicked: ${c.word}` : ''}`;
  return s;
}
/** what the model hears of earlier turns: the last 10 messages; the tool steps only of the last 2 answers ("open the second one") */
function history(ans) {
  const tail = P.msgs.filter((m) => m !== ans && !m.err && !m.live && (m.content || (m.trace && m.trace.length))).slice(-10);
  const out = [];
  let traces = 0;
  for (let k = tail.length - 1; k >= 0; k--) {
    const m = tail[k];
    if (m.role === 'user') { out.unshift({ role: 'user', content: m.content }); continue; }
    const part = m.content ? [{ role: 'assistant', content: m.content }] : [];
    if (m.trace && m.trace.length && traces < 2) { traces++; part.unshift(...m.trace); }
    out.unshift(...part);
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}
let curId = 0;
const waits = new Map();
/** one request to the model → { ok, reason?, calls? } once it has finished streaming */
function askOnce(messages, tools) {
  const id = (curId = P.seq++);
  P.busy = id;
  return new Promise((res) => {
    waits.set(id, res);
    api.invoke('chat:ask', { id, messages, ...(tools ? { tools } : {}) }).then((r) => { if (!r || !r.ok) { waits.delete(id); res({ ok: false, reason: (r && r.reason) || 'fail' }); } });
  });
}
const ROUNDS = 5;
async function send(text) {
  text = String(text || '').trim();
  if (!text || !native) return;
  if (P.busy) return;
  const st = await api.invoke('chat:state');
  setState(st);
  if (st.state === 'nomodel' || st.state === 'dlfail' || st.state === 'downloading') { toast(T`ยังไม่มี AI ตอบคำถาม — เลือกโหลดได้ในหน้าต่างโมเดล`, { kind: 'err' }); return aiModels(); }
  if (P.view !== 'chat') showView('chat');
  panel.querySelector('#aip-q').value = '';
  P.msgs.push({ role: 'user', content: text });
  const ans = { role: 'assistant', content: '', live: true, steps: [], trace: [] };
  P.msgs.push(ans);
  P.stop = false; P.busy = -1;
  if (!P.chat) P.lesson = (current() && current().src) ? { id: current().src.id, title: current().src.title } : null;
  paintMsgs();
  const base = [{ role: 'system', content: system() }, ...history(ans)];
  const ui = { confirm: (o) => new Promise((resolve) => { const s = { ask: o }; s.resolve = (yes) => { ans.steps.splice(ans.steps.indexOf(s), 1); resolve(yes); paintMsgs(); }; P.ask = s; ans.steps.push(s); paintMsgs(); }) };
  let ok = true, reason = '';
  for (let round = 0; ; round++) {
    const tools = round < ROUNDS ? TOOLS : null; // the last round must answer
    const r = await askOnce([...base, ...ans.trace], tools);
    if (!r.ok) { ok = false; reason = r.reason; break; }
    if (P.stop || !tools || !r.calls || !r.calls.length) break;
    ans.trace.push({ role: 'assistant', content: ans.content || '', tool_calls: r.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })) });
    ans.content = '';
    for (const c of r.calls) {
      let args = {}; try { args = JSON.parse(c.args || '{}'); } catch { /* the model wrote broken JSON: the tool says what is missing */ }
      const res = P.stop ? { out: { error: 'stopped by the learner' } } : await runTool(c.name, args, ui);
      if (res.step) ans.steps.push(res.step);
      ans.trace.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(res.out).slice(0, 4500) });
      paintMsgs();
    }
    if (P.stop) break;
  }
  ans.live = false;
  ans.content = ans.content.trim();
  if (!ok && reason !== 'cancel') { ans.err = true; ans.content = ans.content || T`AI ตอบไม่สำเร็จ — ลองอีกครั้ง หรือเลือกรุ่นที่เล็กกว่าในหน้าต่างโมเดล`; }
  if (!ans.content && !ans.steps.length && (P.stop || reason === 'cancel')) P.msgs.pop();
  P.busy = 0;
  keepChat();
  if (panel) paintMsgs();
}
function stopAnswer() {
  if (!P.busy) return;
  P.stop = true;
  if (P.ask) { const s = P.ask; P.ask = null; s.resolve(false); }
  if (native && P.busy > 0) api.invoke('chat:stop', { id: P.busy });
}

/* ------------------------------------------------------------ saved conversations */
async function loadChats() {
  if (H.list) return H.list;
  const d = await loadSrc(CHATS);
  H.list = d && Array.isArray(d.list) ? d.list : [];
  return H.list;
}
function keepChat() {
  if (!H.list || !P.msgs.some((m) => m.role === 'assistant' && m.content && !m.err)) return;
  const now = Date.now();
  if (!P.chat || !H.list.includes(P.chat)) { P.chat = { id: uid(), c: now, lesson: P.lesson || null }; H.list.unshift(P.chat); }
  else if (H.list[0] !== P.chat) { H.list.splice(H.list.indexOf(P.chat), 1); H.list.unshift(P.chat); }
  const first = P.msgs.find((m) => m.role === 'user');
  Object.assign(P.chat, {
    t: now, title: P.chat.title || cut(P.ctx && P.ctx.word ? `${P.ctx.word} — ${first.content}` : first.content, 80),
    msgs: P.msgs.filter((m) => !m.live).map((m) => ({ role: m.role, content: m.content, ...(m.err ? { err: 1 } : {}), ...(m.steps && m.steps.length ? { steps: m.steps.filter((s) => !s.ask).map((s) => ({ icon: s.icon, text: s.text, ...(s.links ? { links: s.links } : {}) })) } : {}) })),
  });
  if (H.list.length > KEEP) H.list.length = KEEP;
  saveSrc(CHATS, { v: 1, list: H.list });
}
function newChat() {
  stopAnswer();
  P.chat = null; P.msgs = []; P.lesson = null;
  showView('chat');
}
async function openChat(id) {
  const c = (await loadChats()).find((x) => x.id === id);
  if (!c) return;
  if (P.busy) return toast(T`รอให้ AI ตอบเสร็จก่อน หรือกดหยุด`);
  P.chat = c; P.ctx = null;
  P.msgs = (c.msgs || []).map((m) => ({ ...m, steps: m.steps ? m.steps.map((s) => ({ ...s })) : undefined }));
  showView('chat');
}
async function delChat(id) {
  const list = await loadChats(), c = list.find((x) => x.id === id);
  if (!c) return;
  const ok = await confirmBox(T`ลบการคุยนี้?`, cut(c.title, 90), T`ลบ`, true);
  if (!ok) return;
  list.splice(list.indexOf(c), 1);
  saveSrc(CHATS, { v: 1, list }, true);
  if (P.chat === c) { P.chat = null; P.msgs = []; }
  paintHist();
}
function paintHist() {
  const box = panel.querySelector('#aip-hlist');
  const list = H.list || [];
  const q = H.q.trim().toLowerCase();
  const hits = q ? list.filter((c) => (c.title || '').toLowerCase().includes(q) || (c.msgs || []).some((m) => String(m.content || '').toLowerCase().includes(q))) : list;
  if (!hits.length) { box.innerHTML = `<div class="aip-empty">${icon('history')}<p>${q ? T`ไม่พบการคุยที่มีคำนี้` : T`ยังไม่มีประวัติ — คุยกับ AI แล้วจะเก็บไว้ที่นี่ให้เอง`}</p></div>`; return; }
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const t0 = d0.getTime(), DAY = 864e5;
  const groups = [[T`วันนี้`, (t) => t >= t0], [T`เมื่อวาน`, (t) => t >= t0 - DAY], [T`7 วันที่ผ่านมา`, (t) => t >= t0 - 7 * DAY], [T`30 วันที่ผ่านมา`, (t) => t >= t0 - 30 * DAY], [T`เก่ากว่านั้น`, () => true]];
  const loc = uiLang === 'en' ? 'en-GB' : 'th-TH';
  const when = (t) => (t >= t0 ? new Date(t).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString(loc, { day: 'numeric', month: 'short' }));
  const used = new Set();
  box.innerHTML = groups.map(([name, f]) => {
    const rows = hits.filter((c) => !used.has(c) && f(c.t || c.c || 0));
    rows.forEach((c) => used.add(c));
    if (!rows.length) return '';
    return `<div class="aip-hg">${esc(name)}</div>${rows.map((c) => `<div class="aip-hrow${P.chat === c ? ' on' : ''}" data-open="${c.id}">
      <div class="aip-hx"><div class="aip-ht">${esc(c.title || T`(ไม่มีชื่อ)`)}</div><div class="aip-hm muted">${when(c.t || c.c)} · ${T`${(c.msgs || []).filter((m) => m.role === 'user').length} คำถาม`}${c.lesson ? ' · ' + esc(cut(c.lesson.title, 40)) : ''}</div></div>
      <button class="icon-btn" data-hdel="${c.id}" title="${T`ลบการคุยนี้`}">${icon('trash')}</button></div>`).join('')}`;
  }).join('');
}

let paintT = 0;
export function initAsk() {
  remember('ll.zhTo', S.set.zhTo || 'th'); // the live-subtitle window reads it
  api.on('ai:tok', ({ id, t }) => {
    if (id !== curId) return;
    const a = P.msgs[P.msgs.length - 1];
    if (!a || !a.live) return;
    a.content += t;
    // repaint at most ~12 times a second (a fast answer sends many pieces)
    if (!paintT) paintT = setTimeout(() => { paintT = 0; if (panel) paintMsgs(); }, 80);
  });
  api.on('ai:done', ({ id, ok, reason, calls }) => {
    const w = waits.get(id);
    if (w) { waits.delete(id); w({ ok, reason, calls: calls || [] }); }
  });
  api.on('ai:state', (st) => { if (panel) { setState(st); if (P.msgs.length) paintMsgs(); } });
  bus.on('ai-ask', (o) => openAsk(o));
}
