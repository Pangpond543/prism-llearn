// How hard is this lesson for *this* learner, and which words to learn first.
// - known %: share of the running words (not names) the learner knows — 98 % = easy reading, 95 % = comfortable,
//   90 % = challenging (the usual "lexical coverage" numbers for reading / listening).
// - level: CEFR guess from the frequency rank of the words (90th percentile; English) or HSK level (Chinese).
// - pre-learn: the new words of the lesson, most frequent in it first, with meaning / reading / voice and
//   keep (S) · known (K) · skip (X) — before watching or reading.
import { T, esc, $, toast, bus, htmlBox, confirmBox, keyOf } from './core.js';
import { icon } from './icons.js';
import { S, save, setWord } from './store.js';
import { wordClass, headOf, LEMMA, PINYIN, lookup, speak, addCard, translate } from './words.js';
import { current } from './reader.js';

const CEFR = [[1200, 'A1'], [2500, 'A2'], [5000, 'B1'], [9000, 'B2'], [16000, 'C1']];
/** { total, known, pct, level, news: [{t, lang, head, n, rank, ci}] } for lines already tokenised (c._tok) */
export function measure(cues, lang) {
  let total = 0, known = 0;
  const ranks = [];
  const news = new Map();
  cues.forEach((c, ci) => {
    for (const t of c._tok || []) {
      if (!t.w) continue;
      const cls = wordClass(t);
      if (cls === 'w-nd') continue;
      total++;
      if (cls === 'w-known' || cls === 'w-ign') known++;
      else if (cls === 'w-learn') known += 0.5;
      if (t.lang === 'zh') { const h = (PINYIN.get(t.t) || [])[2]; ranks.push(h || 8); }
      else { const r = (LEMMA.get(t.t) || [])[1]; if (r) ranks.push(r); }
      if (cls === 'w-new') {
        const head = headOf(t), k = t.lang + ':' + head;
        const x = news.get(k);
        if (x) x.n++;
        else news.set(k, { t: t.t, lang: t.lang, head, n: 1, ci, rank: t.lang === 'zh' ? ((PINYIN.get(t.t) || [])[2] || 9) * 1000 : (LEMMA.get(t.t) || [])[1] || 99999 });
      }
    }
  });
  ranks.sort((a, b) => a - b);
  const p90 = ranks.length ? ranks[Math.min(ranks.length - 1, Math.floor(ranks.length * 0.9))] : 0;
  let level = '';
  if (ranks.length >= 15) {
    if (lang === 'zh') level = p90 >= 8 ? 'HSK 7+' : 'HSK ' + Math.max(1, p90);
    else level = (CEFR.find(([r]) => p90 <= r) || [0, 'C2'])[1];
  }
  const list = [...news.values()].sort((a, b) => b.n - a.n || a.rank - b.rank);
  return { total, known, pct: total ? (known / total) * 100 : 100, level, news: list };
}
export function comfort(pct) {
  return pct >= 98 ? ['easy', T`อ่านสบาย`] : pct >= 95 ? ['ok', T`กำลังดี`] : pct >= 90 ? ['mid', T`ท้าทาย`] : ['hard', T`ยาก`];
}
/** chips for the book header / lesson bar; keeps src.lvl for Home / Library cards */
export function levelChips(R) {
  if (!R || !R.d.cues.length || !R.d.cues[0]._tok) return '';
  const m = measure(R.d.cues, R.src.lang);
  if (!m.total) return '';
  const [cls, name] = comfort(m.pct);
  const lvl = { c: m.level, k: Math.round(m.pct), n: m.news.length };
  if (!R.src.lvl || R.src.lvl.k !== lvl.k || R.src.lvl.n !== lvl.n) { R.src.lvl = lvl; save(); }
  return `<button class="bk-chip lv-${cls}" data-bk="pre" title="${T`คุณรู้ ${Math.round(m.pct)}% ของคำในบทนี้ — 95% ขึ้นไปจะเข้าใจเนื้อหาได้สบาย`}">${icon('target')}<span>${m.level ? esc(m.level) + ' · ' : ''}${T`รู้ ${Math.round(m.pct)}%`} · ${esc(name)}</span></button>`
    + (m.news.length ? `<button class="bk-chip new" data-bk="pre" title="${T`ดูคำใหม่ของบทนี้ก่อนเรียน`}">${icon('cards')}<span>${T`คำใหม่ ${m.news.length} คำ`}</span></button>` : '');
}
bus.on('level-act', (a) => { if (a === 'pre') preLearn(); });

/** what % the learner would know after learning the first n new words */
function pctAfter(m, n) { const add = m.news.slice(0, n).reduce((a, x) => a + x.n, 0); return m.total ? ((m.known + add) / m.total) * 100 : 100; }

/* ------------------------------------------------------------ learn the new words first */
export async function preLearn() {
  const R = current();
  if (!R) return;
  const m = measure(R.d.cues, R.src.lang);
  if (!m.news.length) return toast(T`บทนี้ไม่มีคำใหม่สำหรับคุณแล้ว เก่งมาก!`);
  const rows = m.news.slice(0, 150);
  const target = rows.findIndex((_, k) => pctAfter(m, k + 1) >= 95);
  const st = new Map(); // head → 'keep' | 'known' | 'skip'
  await htmlBox(`<div class="pre">
    <div class="pre-head"><h3>${T`คำใหม่ในบทนี้`} <small>${T`${m.news.length} คำ`}</small></h3>
      <p class="muted">${T`ตอนนี้คุณรู้ ${Math.round(m.pct)}% ของคำทั้งหมด`}${target >= 0 && m.pct < 95 ? ' — ' + T`เรียน ${target + 1} คำแรกแล้วจะรู้ถึง 95% (ดูเข้าใจสบาย)` : ''}</p>
      <p class="muted small">${T`เรียงจากคำที่เจอบ่อยในบทนี้ · S เก็บ · K รู้แล้ว · X ข้าม · V ฟัง · ↑↓ เลื่อน`}</p></div>
    <div class="pre-list" tabindex="0">${rows.map((w, k) => `<div class="pre-row" data-k="${k}">
      <button class="icon-btn" data-a="say" title="${T`ฟังเสียง`}">${icon('speaker')}</button>
      <div class="pre-w"><b class="${w.lang}">${esc(w.lang === 'zh' ? w.t : w.head)}</b><small class="pre-read" data-read="${k}"></small></div>
      <div class="pre-m" data-mean="${k}"><span class="muted">…</span></div>
      <span class="pre-n" title="${T`จำนวนครั้งที่เจอในบทนี้`}">×${w.n}</span>
      <div class="pre-acts"><button class="pill-btn small" data-a="keep">${icon('plus')}<span>${T`เก็บ`}</span></button><button class="pill-btn small" data-a="known">${icon('check')}<span>${T`รู้แล้ว`}</span></button><button class="icon-btn" data-a="skip" title="${T`ข้าม (เช่น ชื่อ)`}">${icon('x')}</button></div>
    </div>`).join('')}</div>
    <div class="modal-btns"><button class="pill-btn" data-allknown>${icon('check')}<span>${T`ที่เหลือรู้แล้วทั้งหมด`}</span></button><span class="ed-fill"></span><button class="pill-btn primary" data-x>${T`เริ่มเรียนเลย`}</button></div></div>`, (box, close) => {
    const list = box.querySelector('.pre-list');
    let sel = 0;
    const rowEl = (k) => list.querySelector(`.pre-row[data-k="${k}"]`);
    const focusRow = (k) => { sel = Math.max(0, Math.min(rows.length - 1, k)); list.querySelectorAll('.pre-row.sel').forEach((e) => e.classList.remove('sel')); const el = rowEl(sel); if (el) { el.classList.add('sel'); el.scrollIntoView({ block: 'nearest' }); } };
    const mark = (k, a) => {
      const w = rows[k], el = rowEl(k);
      if (!w || !el) return;
      if (a === 'say') return speak(w.lang === 'zh' ? w.t : w.head, w.lang);
      if (a === 'keep') {
        const c = R.d.cues[w.ci] || {};
        const mean = (el.querySelector('[data-mean]').dataset.first) || '';
        addCard({ lang: w.lang, head: w.head, show: w.lang === 'zh' ? w.t : w.t, read: el.querySelector('[data-read]').textContent || '', mean, en: '', ex: c.t || '', exTh: c.th || '',
          src: { id: R.src.id, kind: R.src.kind, t0: c.s, t1: c.e, title: R.src.title, vid: R.src.vid || null } });
      } else if (a === 'known') setWord(w.lang, w.head, 2);
      else if (a === 'skip') setWord(w.lang, w.head, 3);
      st.set(k, a);
      el.classList.remove('keep', 'known', 'skip'); el.classList.add(a);
      focusRow(k + 1);
    };
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'), r = e.target.closest('.pre-row'); if (!r) return; focusRow(+r.dataset.k); if (b) mark(+r.dataset.k, b.dataset.a); });
    // keys on the window (capture): they work wherever the focus is while the list is open
    const onKey = (e) => {
      if (!box.isConnected || !box.querySelector('.pre-list')) { removeEventListener('keydown', onKey, true); return; }
      if (e.target.closest && e.target.closest('input, textarea')) return;
      const k = keyOf(e);
      const map = { s: 'keep', k: 'known', x: 'skip', v: 'say' };
      if (map[k] && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); mark(sel, map[k]); }
      else if (k === 'ArrowDown') { e.preventDefault(); focusRow(sel + 1); }
      else if (k === 'ArrowUp') { e.preventDefault(); focusRow(sel - 1); }
    };
    addEventListener('keydown', onKey, true);
    box.querySelector('[data-x]').onclick = () => close(true);
    box.querySelector('[data-allknown]').onclick = async () => {
      const left = rows.map((w, k) => [w, k]).filter(([, k]) => !st.has(k));
      if (!left.length) return close(true);
      if (!(await confirmBox(T`ทำเครื่องหมายว่ารู้แล้ว ${left.length} คำ?`, T`คำที่ยังไม่ได้กดในรายการนี้จะเลิกไฮไลต์ (กดคำในบทเรียนเพื่อเปลี่ยนกลับได้)`, T`รู้แล้วทั้งหมด`))) return;
      for (const [w] of left) setWord(w.lang, w.head, 2);
      close(true);
    };
    list.focus(); focusRow(0);
    // meanings + readings, a few at a time (the dictionary is local and quick)
    (async () => {
      for (let k = 0; k < rows.length; k++) {
        if (!box.isConnected) return;
        const w = rows[k];
        const r = await lookup(w.lang, w.lang === 'zh' ? w.t : w.head);
        const el = box.querySelector(`[data-mean="${k}"]`), rd = box.querySelector(`[data-read="${k}"]`);
        if (!el) return;
        const e = (r && r.e) || [];
        const th = r && r.ok ? (w.lang === 'zh' ? e[1] || [] : [...(e[3] || []).map((x) => x[0]), ...(e[2] || [])]) : [];
        const read = w.lang === 'zh' ? ((e[0] || [])[0] || [])[0] || '' : e[0] || '';
        rd.textContent = read;
        if (th.length) { el.dataset.first = th[0]; el.innerHTML = esc(th.slice(0, 3).join(', ')); }
        else {
          const en = w.lang === 'zh' ? (((e[0] || [])[0] || [])[1] || []).slice(0, 2).join('; ') : (((e[1] || [])[0] || [])[1] || []).slice(0, 1).join('');
          el.innerHTML = en ? `<span class="muted">${esc(en)}</span>` : `<span class="muted">${T`ไม่มีในพจนานุกรม`}</span>`;
          translate(w.lang === 'zh' ? w.t : w.head, w.lang, {}).then((t) => { if (t && el.isConnected) { el.dataset.first = t; el.innerHTML = esc(t) + ` <em class="ai">AI</em>`; } });
        }
      }
    })();
  });
  R.src.preSeen = 1; save();
  bus.emit('words', {});
}
/** first open of a lesson with many new words: a small bar that offers the list (once per lesson) */
export function preBanner(R) {
  if (!R || R.src.preSeen || !R.d.cues.length) return '';
  const m = measure(R.d.cues, R.src.lang);
  if (m.news.length < 8 || m.pct >= 97) return '';
  return `<div class="pre-banner glass" id="pre-banner">${icon('bulb')}<span>${T`บทนี้มีคำใหม่ ${m.news.length} คำ (รู้ ${Math.round(m.pct)}%) — ดูคำใหม่ก่อนเรียนไหม?`}</span><button class="pill-btn small primary" data-pb="go">${T`ดูคำใหม่`}</button><button class="icon-btn" data-pb="x" title="${T`ไม่ต้อง`}">${icon('x')}</button></div>`;
}
export function wireBanner(R) {
  const b = $('pre-banner'); if (!b) return;
  b.querySelectorAll('[data-pb]').forEach((x) => { x.onclick = () => { R.src.preSeen = 1; save(); b.remove(); if (x.dataset.pb === 'go') preLearn(); }; });
}
