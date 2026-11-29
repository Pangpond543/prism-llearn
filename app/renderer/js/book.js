// Reading view for web articles and pasted text: a page like a book (title, headings, pictures, paragraphs with the
// Thai under each paragraph), a progress bar + "continue where you stopped", highlights in 4 colours, notes, sentence
// cards, and read-aloud karaoke (the offline voice reads sentence by sentence, the spoken word lights up, the next
// sentence is prepared while this one plays, the page follows the voice).
import { T, esc, $, toast, bus, ctxMenu, htmlBox, native, api } from './core.js';
import { icon } from './icons.js';
import { S, save, uid, setPlaying } from './store.js';
import { ttsClip, stopSpeak, addCard, findCard, translateAll, cueTr, trTargets, trField } from './words.js';
import { current, lineHtml } from './reader.js';
import { levelChips } from './level.js';

export const isReading = (R) => !!R && (R.kind === 'web' || R.kind === 'text');
const COLORS = [['y', T`เหลือง`], ['g', T`เขียว`], ['b', T`ฟ้า`], ['p', T`ชมพู`]];
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

/* ------------------------------------------------------------ highlights (S.hl: one list for every lesson) */
export function hlOf(srcId) {
  const m = new Map();
  for (const h of S.hl || []) if (h.src === srcId) m.set(h.i, h);
  return m;
}
function setHl(R, i, patch) {
  if (!S.hl) S.hl = [];
  const c = R.d.cues[i];
  let h = S.hl.find((x) => x.src === R.src.id && x.i === i);
  if (!h) { h = { id: uid(), src: R.src.id, i, t: c.t, lang: R.src.lang, title: R.src.title, at: Date.now() }; S.hl.push(h); }
  Object.assign(h, patch, { th: cueTr(c, R.src.lang) || h.th || '' });
  if (!h.c && !h.note) S.hl = S.hl.filter((x) => x !== h);
  save();
  paintSent(R, i);
  bus.emit('hl');
}
export function removeHl(id) { S.hl = (S.hl || []).filter((x) => x.id !== id); save(); bus.emit('hl'); const R = current(); if (isReading(R)) renderBook(R); }

/* ------------------------------------------------------------ the page */
function sentHtml(R, c, i, h) {
  return `<span class="cue sent${h && h.c ? ' hl-' + h.c : ''}" data-i="${i}">${lineHtml(c, i)}</span>${h && h.note ? `<button class="bk-note" data-note="${i}" title="${esc(h.note)}">${icon('edit')}</button>` : ''}`;
}
// the reading view shows one translation row per chosen language (Chinese: Thai, English or both — English first)
const rowsOf = (lang) => { const t = trTargets(lang); return (t.length > 1 ? ['en', 'th'] : t).map(trField); };
function thHtml(c, i, f) { return `<span data-ti="${i}" data-tf="${f}">${c[f] ? esc(c[f]) : ''}</span>`; }
export function readMinutes(cues, lang) {
  const text = cues.map((c) => c.t).join(' ');
  const n = lang === 'zh' ? (text.match(/[㐀-鿿]/g) || []).length / 220 : text.split(/\s+/).length / 150; // learner speed
  return Math.max(1, Math.round(n));
}
export function renderBook(R) {
  const list = $('lr-lines');
  const d = R.d, src = R.src;
  const hls = hlOf(src.id);
  const imgs = new Map();
  for (const im of d.imgs || []) { if (!imgs.has(im.p)) imgs.set(im.p, []); imgs.get(im.p).push(im); }
  const site = src.url ? (src.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]) : T`ข้อความที่วาง`;
  const out = [`<div class="bk-prog"><i id="bk-prog"></i></div><article class="book${src.lang === 'zh' ? ' zh' : ''}">
    <header class="bk-head"><div class="bk-site">${icon(src.url ? 'globe' : 'doc')}<span>${esc(site)}</span><span class="dot">·</span><span>${T`อ่านประมาณ ${readMinutes(d.cues, src.lang)} นาที`}</span>${src.done ? `<span class="dot">·</span><span class="bk-done">${icon('check')}${T`อ่านจบแล้ว`}</span>` : ''}</div>
      <h1 class="bk-title">${esc(src.title || '')}</h1><div class="bk-meta" id="bk-meta">${levelChips(R)}${tocBtn(d)}</div></header>`];
  const rows = rowsOf(src.lang);
  let p = -1, sent = [], th = rows.map(() => []), kind = '';
  const flush = () => {
    if (!sent.length) return;
    const tag = kind === 'h' ? 'h2' : 'p';
    out.push(`<div class="bk-para${kind ? ' ' + kind : ''}" data-p="${p}"><${tag} class="bk-text">${sent.join(' ')}</${tag}>${rows.map((f, r) => `<p class="bk-th${f === 'te' ? ' bk-te' : ''}">${th[r].join(' ')}</p>`).join('')}</div>`);
    sent = []; th = rows.map(() => []);
  };
  const pics = (k) => (imgs.get(k) || []).map((im) => `<figure class="bk-img"><img src="${esc(im.src)}" alt="${esc(im.alt || '')}" loading="lazy" referrerpolicy="no-referrer">${im.cap ? `<figcaption>${esc(im.cap)}</figcaption>` : ''}</figure>`).join('');
  d.cues.forEach((c, i) => {
    if (c.p !== p) { flush(); p = c.p; out.push(pics(p)); kind = c.h ? 'h' : c.k || ''; }
    sent.push(sentHtml(R, c, i, hls.get(i)));
    rows.forEach((f, r) => th[r].push(thHtml(c, i, f)));
  });
  flush();
  out.push(pics(p + 1));
  out.push(`<footer class="bk-end">${icon('check')}<span>${T`จบบทความ`}</span>${src.url ? `<button class="pill-btn small" data-bk="web">${icon('open')}<span>${T`เปิดต้นฉบับในเบราว์เซอร์`}</span></button>` : ''}</footer></article>`);
  list.innerHTML = out.join('');
  list.classList.toggle('no-th', !S.set.showTh);
  list.style.setProperty('--sub-font', (S.set.subFont || 21) - 2 + 'px');
  list.querySelectorAll('.bk-img img').forEach((img) => img.addEventListener('error', () => img.closest('figure').remove()));
  wireMeta(R);
}
function tocBtn(d) {
  const n = d.cues.filter((c, i) => c.h && (i === 0 || d.cues[i - 1].p !== c.p)).length;
  return n >= 3 ? `<button class="bk-chip" data-bk="toc">${icon('layers')}<span>${T`สารบัญ ${n} หัวข้อ`}</span></button>` : '';
}
function wireMeta(R) {
  const list = $('lr-lines');
  list.querySelectorAll('[data-bk]').forEach((b) => {
    b.onclick = (e) => {
      const a = b.dataset.bk;
      if (a === 'web') api.invoke('open:url', R.src.url);
      else if (a === 'toc') {
        const r = b.getBoundingClientRect();
        const heads = R.d.cues.map((c, i) => [c, i]).filter(([c, i]) => c.h && (i === 0 || R.d.cues[i - 1].p !== c.p));
        ctxMenu(r.left, r.bottom + 6, heads.slice(0, 30).map(([c, i]) => ({ label: c.t.slice(0, 70), run: () => scrollToSent(i, 'start') })), T`สารบัญ`);
      } else bus.emit('level-act', a, e);
    };
  });
}
export function refreshMeta(R) { const m = $('bk-meta'); if (m) { m.innerHTML = levelChips(R) + tocBtn(R.d); wireMeta(R); } }
/** a sentence's classes / note after a highlight change */
function paintSent(R, i) {
  const el = document.querySelector(`#lr-lines .cue[data-i="${i}"]`);
  if (!el) return;
  const h = hlOf(R.src.id).get(i);
  el.className = 'cue sent' + (h && h.c ? ' hl-' + h.c : '') + (R.idx === i ? ' now' : '');
  const nb = el.nextElementSibling && el.nextElementSibling.classList.contains('bk-note') ? el.nextElementSibling : null;
  if (h && h.note) { if (nb) nb.title = h.note; else el.insertAdjacentHTML('afterend', `<button class="bk-note" data-note="${i}" title="${esc(h.note)}">${icon('edit')}</button>`); } else if (nb) nb.remove();
}
/** the Thai of sentence i arrived */
export function paintTh(i, c) { document.querySelectorAll(`#lr-lines .bk-th [data-ti="${i}"]`).forEach((el) => { el.textContent = c[el.dataset.tf] || ''; }); }
/** the sentence's translations (missing ones are made now) → text to show, or '' when the translator is not ready */
async function trNow(R, c, i) {
  const lg = R.src.lang === 'zh' ? 'zh' : 'en';
  if (!trTargets(lg).every((t) => c[trField(t)])) {
    const r = await translateAll(c.t, lg, { front: true });
    if (!r) return '';
    Object.assign(c, r); paintTh(i, c);
  }
  return cueTr(c, lg);
}
export function scrollToSent(i, block = 'center') {
  const el = document.querySelector(`#lr-lines .cue[data-i="${i}"]`);
  if (el) el.scrollIntoView({ block, behavior: 'smooth' });
}

/* ------------------------------------------------------------ progress + where the reader stopped */
let posT = 0;
export function onScroll(R) {
  const list = $('lr-lines');
  const max = list.scrollHeight - list.clientHeight;
  const f = max > 0 ? Math.min(1, list.scrollTop / max) : 1;
  const bar = $('bk-prog'); if (bar) bar.style.width = (f * 100).toFixed(1) + '%';
  clearTimeout(posT);
  posT = setTimeout(() => {
    if (current() !== R) return;
    const top = list.getBoundingClientRect().top + 70;
    const first = [...list.querySelectorAll('.cue')].find((el) => el.getBoundingClientRect().bottom > top);
    if (first) R.src.posI = +first.dataset.i;
    if (f > 0.97 && !R.src.done) { R.src.done = Date.now(); toast(T`อ่านจบแล้ว เก่งมาก! 🎉`); }
    save();
  }, 500);
}
export function restorePos(R) {
  const i = R.src.posI || 0;
  if (i > 2 && R.d.cues[i]) { requestAnimationFrame(() => { scrollToSent(i, 'start'); toast(T`อ่านต่อจากที่ค้างไว้`); }); }
}

/* ------------------------------------------------------------ sentence tools (hover / right-click) */
let tools = null, toolsI = -1, hideT = 0, showT = 0;
function toolsEl() {
  if (tools) return tools;
  tools = document.createElement('div');
  tools.className = 'bk-tools glass hidden';
  document.body.appendChild(tools);
  tools.addEventListener('mouseenter', () => clearTimeout(hideT));
  tools.addEventListener('mouseleave', () => { hideT = setTimeout(hideTools, 250); });
  tools.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) sentAct(b.dataset.t, toolsI); });
  return tools;
}
export function hideTools() { if (tools) tools.classList.add('hidden'); toolsI = -1; }
function showTools(el) {
  const R = current(); if (!isReading(R)) return;
  const i = +el.dataset.i, h = hlOf(R.src.id).get(i);
  const t = toolsEl();
  toolsI = i;
  t.innerHTML = `<button data-t="read" title="${T`อ่านออกเสียงจากประโยคนี้`}">${icon('play')}</button><i class="sep"></i>
    ${COLORS.map(([c, n]) => `<button class="dotc c-${c}${h && h.c === c ? ' on' : ''}" data-t="c:${c}" title="${T`ไฮไลต์สี${n}`}"><i></i></button>`).join('')}<i class="sep"></i>
    <button data-t="note" title="${h && h.note ? T`แก้โน้ต` : T`จดโน้ต`}">${icon('edit')}</button>
    <button data-t="card" title="${T`เก็บประโยคนี้เป็นบัตรทบทวน`}">${icon('cards')}</button>
    <button data-t="th" title="${T`ดูคำแปลประโยคนี้`}"><b>${R.src.lang === 'zh' && (S.set.zhTo || 'th') !== 'th' ? (S.set.zhTo === 'en' ? 'EN' : T`ไทย+EN`) : T`ไทย`}</b></button>
    <button data-t="ask" title="${T`ถาม AI เรื่องประโยคนี้`}">${icon('sparkle')}</button>
    <button data-t="copy" title="${T`คัดลอกประโยค`}">${icon('copy')}</button>`;
  t.classList.remove('hidden');
  const r = el.getClientRects()[0] || el.getBoundingClientRect();
  const w = t.offsetWidth;
  t.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  t.style.top = Math.max(64, r.top - t.offsetHeight - 6) + 'px';
}
export function wireBook() {
  const list = $('lr-lines');
  list.addEventListener('mouseover', (e) => {
    const R = current(); if (!isReading(R)) return;
    const el = e.target.closest('.book .cue');
    if (!el) return;
    clearTimeout(hideT);
    if (+el.dataset.i === toolsI) return;
    clearTimeout(showT);
    showT = setTimeout(() => { if (el.matches(':hover')) showTools(el); }, 380);
  });
  list.addEventListener('mouseout', (e) => {
    const el = e.target.closest && e.target.closest('.book .cue');
    if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
    clearTimeout(showT);
    hideT = setTimeout(hideTools, 300);
  });
  list.addEventListener('scroll', () => hideTools(), { passive: true });
  list.addEventListener('contextmenu', (e) => {
    const R = current(); if (!isReading(R)) return;
    const el = e.target.closest('.book .cue'); if (!el) return;
    e.preventDefault();
    const i = +el.dataset.i, h = hlOf(R.src.id).get(i);
    ctxMenu(e.clientX, e.clientY, [
      { icon: 'play', label: T`อ่านออกเสียงจากประโยคนี้`, run: () => sentAct('read', i) },
      '-',
      ...COLORS.map(([c, n]) => ({ icon: 'pen', label: h && h.c === c ? T`เอาไฮไลต์ออก` : T`ไฮไลต์สี${n}`, run: () => sentAct('c:' + c, i) })),
      { icon: 'edit', label: h && h.note ? T`แก้โน้ต` : T`จดโน้ต`, run: () => sentAct('note', i) },
      { icon: 'cards', label: T`เก็บประโยคนี้เป็นบัตรทบทวน`, run: () => sentAct('card', i) },
      { icon: 'sparkle', label: T`ถาม AI เรื่องประโยคนี้`, run: () => sentAct('ask', i) },
      { icon: 'copy', label: T`คัดลอกประโยค`, run: () => sentAct('copy', i) },
    ], T`ประโยคนี้`);
  });
  list.addEventListener('click', (e) => {
    const nb = e.target.closest('[data-note]');
    if (nb) { e.stopPropagation(); sentAct('note', +nb.dataset.note); }
  }, true);
}
async function sentAct(a, i) {
  const R = current(); if (!isReading(R) || i < 0) return;
  const c = R.d.cues[i]; if (!c) return;
  const h = hlOf(R.src.id).get(i);
  if (a === 'read') { hideTools(); return readFrom(R, i); }
  if (a === 'ask') { hideTools(); if (reading()) stopRead(); return bus.emit('ai-ask', { kind: 'sent', lang: R.src.lang, sentence: c.t, tr: c.te || c.th || '', title: R.src.title }); }
  if (a.startsWith('c:')) { const col = a.slice(2); setHl(R, i, { c: h && h.c === col ? '' : col }); const el = document.querySelector(`#lr-lines .cue[data-i="${i}"]`); if (el && tools && !tools.classList.contains('hidden')) showTools(el); return; }
  if (a === 'note') {
    hideTools();
    const v = await noteBox(c, (h && h.note) || '');
    if (v === null) return;
    setHl(R, i, { note: v, c: (h && h.c) || (v ? 'y' : '') });
    return toast(v ? T`บันทึกโน้ตแล้ว — ดูทั้งหมดได้ที่ คลังเรียน › ไฮไลต์ & โน้ต` : T`ลบโน้ตแล้ว`);
  }
  if (a === 'copy') { try { await navigator.clipboard.writeText(c.t + (cueTr(c, R.src.lang) ? '\n' + cueTr(c, R.src.lang) : '')); toast(T`คัดลอกแล้ว`); } catch { toast(T`คัดลอกไม่ได้`, { kind: 'err' }); } return; }
  if (a === 'th') {
    const th = await trNow(R, c, i);
    if (!th) return toast(T`ตัวแปลภาษาในเครื่องยังไม่พร้อม`, { kind: 'err' });
    return toast(th, { ms: 7000 });
  }
  if (a === 'card') {
    hideTools();
    const th = await trNow(R, c, i);
    const head = 's:' + hash(c.t);
    const had = findCard(R.src.lang, head);
    addCard({ kind: 'sent', lang: R.src.lang, head, show: c.t, read: '', mean: th, en: '', ex: c.t, exTh: th, src: { id: R.src.id, kind: R.src.kind, title: R.src.title, i } });
    if (!h || !h.c) setHl(R, i, { c: 'b' });
    return toast(had ? T`ประโยคนี้อยู่ในบัตรทบทวนแล้ว` : T`เก็บประโยคเป็นบัตรทบทวนแล้ว`, { kind: 'ok' });
  }
}

/** note editor: several lines; "" = delete the note, null = cancelled */
export function noteBox(c, note) {
  return htmlBox(`<h3>${T`โน้ตของประโยคนี้`}</h3><p class="note-sent">${esc(c.t)}</p>${c.th || c.te ? `<p class="muted note-sent">${esc(c.te && c.th ? c.te + ' · ' + c.th : c.te || c.th)}</p>` : ''}
    <textarea class="paste-box note-box" spellcheck="false" placeholder="${T`จดอะไรก็ได้ เช่น ไวยากรณ์ที่เจอ วิธีใช้คำ หรือความรู้สึก`}">${esc(note)}</textarea>
    <div class="modal-btns">${note ? `<button class="pill-btn" data-del>${icon('trash')}<span>${T`ลบโน้ต`}</span></button><span class="ed-fill"></span>` : ''}<button class="pill-btn" data-x>${T`ยกเลิก`}</button><button class="pill-btn primary" data-ok>${T`บันทึก`}<kbd>Ctrl+Enter</kbd></button></div>`, (m, close) => {
    const ta = m.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    m.querySelector('[data-x]').onclick = () => close(null);
    m.querySelector('[data-ok]').onclick = () => close(ta.value.trim());
    const d = m.querySelector('[data-del]'); if (d) d.onclick = () => close('');
    ta.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && e.ctrlKey) close(ta.value.trim()); if (e.key === 'Escape') close(null); };
  });
}

/* ------------------------------------------------------------ read aloud with karaoke */
const RD = { on: false, gen: 0, audio: null, raf: 0, clips: new Map() };
export const reading = () => RD.on;
function clipFor(R, i) {
  const c = R.d.cues[i];
  if (!c) return Promise.resolve(null);
  const key = R.src.lang + '|' + (S.set.speed || 1) + '|' + c.t;
  if (!RD.clips.has(key)) RD.clips.set(key, ttsClip(c.t, R.src.lang === 'zh' ? 'zh' : 'en'));
  if (RD.clips.size > 40) RD.clips.delete(RD.clips.keys().next().value);
  return RD.clips.get(key);
}
export function stopRead() {
  if (!RD.on && !RD.audio) return;
  RD.on = false; RD.gen++;
  if (RD.audio) { RD.audio.pause(); RD.audio = null; }
  cancelAnimationFrame(RD.raf);
  stopSpeak();
  document.querySelectorAll('#lr-lines .tok.said, #lr-lines .tok.speaking').forEach((el) => el.classList.remove('said', 'speaking'));
  setPlaying(false);
  bus.emit('book-reading', false);
}
export async function toggleRead(R) { if (RD.on) return stopRead(); return readFrom(R, Math.max(0, R.idx)); }
export async function readFrom(R, i) {
  stopRead();
  if (!native) return;
  RD.on = true; const g = ++RD.gen;
  setPlaying(true);
  bus.emit('book-reading', true);
  let fails = 0;
  for (let k = i; k < R.d.cues.length; k++) {
    if (!RD.on || g !== RD.gen || current() !== R) return;
    markNow(R, k);
    const clip = await clipFor(R, k);
    clipFor(R, k + 1); clipFor(R, k + 2); // the next sentences are made while this one plays
    if (!RD.on || g !== RD.gen || current() !== R) return;
    if (!clip || !clip.ok) { if (++fails >= 3) { toast(T`อ่านออกเสียงไม่ได้ — เสียงในเครื่องมีปัญหา`, { kind: 'err' }); break; } continue; }
    fails = 0;
    const ok = await playKaraoke(R, k, clip, g);
    if (!ok) return;
  }
  if (g === RD.gen) { RD.on = false; setPlaying(false); bus.emit('book-reading', false); }
}
function markNow(R, k) {
  R.idx = k;
  document.querySelectorAll('#lr-lines .cue.now').forEach((e) => e.classList.remove('now'));
  const el = document.querySelector(`#lr-lines .cue[data-i="${k}"]`);
  if (!el) return;
  el.classList.add('now');
  // follow the voice unless the reader is scrolling by hand
  const list = $('lr-lines'), r = el.getBoundingClientRect(), lr = list.getBoundingClientRect();
  if (!R.userScroll && (r.top < lr.top + 60 || r.bottom > lr.bottom - 80)) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
/** word timeline for one sentence: Rust's per-word weights (English) or word lengths */
function timeline(c, clip) {
  const offs = [];
  let off = 0;
  c._tok.forEach((t, ti) => { offs.push([off, off + t.t.length, ti, !!t.w]); off += t.t.length; });
  const cp = Array.from(c.t), u16 = [0];
  for (const ch of cp) u16.push(u16[u16.length - 1] + ch.length);
  const steps = [];
  if (clip.marks && clip.marks.length) {
    for (const [a, b, w] of clip.marks) {
      const s = u16[Math.min(a, cp.length)], e = u16[Math.min(b, cp.length)];
      const toks = offs.filter(([x, y, , isW]) => isW && x < e && y > s).map((o) => o[2]);
      steps.push({ toks, w });
    }
  } else {
    for (const [, , ti, isW] of offs) if (isW) { const t = c._tok[ti].t; steps.push({ toks: [ti], w: (HANRE.test(t) ? t.length * 2 : t.length) + 1 }); }
  }
  return steps;
}
const HANRE = /[㐀-鿿]/;
function playKaraoke(R, k, clip, g) {
  return new Promise((res) => {
    const c = R.d.cues[k];
    const el = document.querySelector(`#lr-lines .cue[data-i="${k}"]`);
    const toks = el ? [...el.querySelectorAll('.tok')] : [];
    const byT = new Map(toks.map((t) => [+t.dataset.t, t]));
    const steps = timeline(c, clip);
    const total = steps.reduce((a, s) => a + s.w, 0) || 1;
    const a = new Audio(clip.url);
    RD.audio = a;
    let done = false;
    const end = (ok) => { if (done) return; done = true; cancelAnimationFrame(RD.raf); toks.forEach((t) => t.classList.remove('speaking', 'said')); res(ok && g === RD.gen && RD.on); };
    a.onended = () => end(true);
    a.onerror = () => end(true);
    let last = -1;
    const frame = () => {
      if (done) return;
      if (g !== RD.gen) { a.pause(); return end(false); }
      const dur = (isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : clip.ms || 1) - 120;
      const t = Math.max(0, a.currentTime * 1000 - 60) / Math.max(200, dur);
      let acc = 0, n = 0;
      for (; n < steps.length; n++) { acc += steps[n].w; if (acc / total > t) break; }
      if (n !== last) {
        last = n;
        steps.forEach((s, j) => s.toks.forEach((ti) => { const x = byT.get(ti); if (x) { x.classList.toggle('said', j < n); x.classList.toggle('speaking', j === n); } }));
      }
      RD.raf = requestAnimationFrame(frame);
    };
    a.play().then(() => { RD.raf = requestAnimationFrame(frame); }).catch(() => end(false));
  });
}
