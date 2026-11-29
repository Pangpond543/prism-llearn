// Stats (สถิติ): how the learning is going — tiles, study time per day, known words over time, review forecast,
// card strength. Plain SVG charts: one axis each, thin rounded bars, a hover tooltip on every mark, one or two series
// (gold = minutes / known words, indigo = cards; colours checked for colour-blind safety in light and dark).
import { T, esc, $, lang } from './core.js';
import { icon } from './icons.js';
import { S, save, dayKey, dayScore, streak } from './store.js';

let range = 30;
const DAY = 864e5;
const day0 = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); return x; };
const fmtD = (d) => d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'th-TH', { day: 'numeric', month: 'short' });
const num = (n) => Math.round(n).toLocaleString();
// the axis has 4 steps: the top is 4, 8 or 2/4/6/8/10 × 10ⁿ so every tick is a round number
function niceMax(v) { if (v <= 4) return 4; if (v <= 8) return 8; const p = 10 ** Math.floor(Math.log10(v)); return [2, 4, 6, 8, 10].map((m) => m * p).find((x) => x >= v) || 10 * p; }

export function renderStats() {
  const box = $('stats');
  const st = streak();
  const now = Date.now();
  const cards = S.cards.filter((c) => !c.known);
  const words = Object.values(S.words);
  const known = { en: 0, zh: 0 };
  for (const [k, w] of Object.entries(S.words)) if (w.s === 2) known[k.startsWith('zh:') ? 'zh' : 'en']++;
  const days = Object.entries(S.act);
  const totMin = days.reduce((a, [, x]) => a + (x.m || 0), 0) / 60;
  const totRev = days.reduce((a, [, x]) => a + (x.r || 0), 0);
  const last30 = days.filter(([k]) => now - new Date(k + 'T12:00:00') < 30 * DAY);
  const g = last30.reduce((a, [, x]) => a + (x.rg || 0), 0), b = last30.reduce((a, [, x]) => a + (x.rb || 0), 0);
  const acc = g + b >= 5 ? Math.round((g / (g + b)) * 100) : null;
  const mature = cards.filter((c) => c.srs.st === 2 && c.srs.ivl >= 21).length;
  box.innerHTML = `
    <div class="page-head"><div><h2>${T`สถิติการเรียน`}</h2><p class="muted">${T`เรียนมาแล้ว ${st.days} วัน · เริ่มเมื่อ ${days.length ? new Date(days.map(([k]) => k).sort()[0] + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-GB' : 'th-TH', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}`}</p></div>
      <div class="seg" id="st-range">${[[7, T`7 วัน`], [30, T`30 วัน`], [90, T`90 วัน`], [365, T`1 ปี`]].map(([d, n]) => `<button data-r="${d}" class="${range === d ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="st-tiles">
      ${tile('lang', num(known.en + known.zh), T`คำที่รู้แล้ว`, known.zh ? T`อังกฤษ ${num(known.en)} · จีน ${num(known.zh)}` : '')}
      ${tile('cards', num(cards.length), T`บัตรคำที่กำลังจำ`, T`จำได้ดีแล้ว ${num(mature)} ใบ`)}
      ${tile('clock', totMin >= 120 ? T`${(totMin / 60).toFixed(1)} ชม.` : T`${num(totMin)} นาที`, T`เวลาเรียนทั้งหมด`, T`เฉลี่ย ${num(st.days ? totMin / st.days : 0)} นาที/วันที่เรียน`)}
      ${tile('refresh', num(totRev), T`ทวนไปแล้ว (ครั้ง)`, acc !== null ? T`จำได้ ${acc}% (30 วันล่าสุด)` : T`ความแม่นยำจะขึ้นเมื่อทวนครบ 5 ครั้ง`)}
      ${tile('flame', st.cur, T`วันติดตอนนี้`, T`สูงสุด ${st.best} วัน`)}
      ${tile('book', num(S.sources.length), T`บทเรียน`, T`ไฮไลต์ ${num((S.hl || []).length)} · อ่านจบ ${num(S.sources.filter((s) => s.done).length)}`)}
    </div>
    <div class="st-grid">
      <div class="glass card st-card"><h3>${icon('clock')}${T`เวลาเรียนต่อวัน (นาที)`}</h3><div class="st-chart" id="ch-min"></div></div>
      <div class="glass card st-card"><h3>${icon('lang')}${T`คำที่รู้และบัตรคำสะสม`}</h3><div class="st-legend"><span><i class="sw s1"></i>${T`คำที่รู้แล้ว`}</span><span><i class="sw s2"></i>${T`บัตรคำทั้งหมด`}</span></div><div class="st-chart" id="ch-known"></div></div>
      <div class="glass card st-card"><h3>${icon('refresh')}${T`ทวนต่อวัน (ครั้ง)`}</h3><div class="st-chart" id="ch-rev"></div></div>
      <div class="glass card st-card"><h3>${icon('cards')}${T`บัตรที่จะถึงรอบ 30 วันข้างหน้า`}</h3><div class="st-chart" id="ch-due"></div></div>
      <div class="glass card st-card wide"><h3>${icon('brain')}${T`ความจำของบัตรคำ`}</h3><div id="ch-mat"></div></div>
    </div>`;
  box.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { range = +b.dataset.r; renderStats(); }; });
  const end = day0(now), start = new Date(end.getTime() - (range - 1) * DAY);
  const daysIn = []; for (let d = new Date(start); d <= end; d = new Date(d.getTime() + DAY)) daysIn.push(d);
  const act = (d) => S.act[dayKey(d)] || {};
  columns('ch-min', daysIn.map((d) => ({ x: d, v: Math.round((act(d).m || 0) / 60), tip: `<b>${fmtD(d)}</b><br>${T`${Math.round((act(d).m || 0) / 60)} นาที`}${dayScore(act(d)) >= 1 ? '' : ' · ' + T`ไม่นับเป็นวันเรียน`}` })), 's1', S.goal.min || 15);
  columns('ch-rev', daysIn.map((d) => { const a = act(d); return { x: d, v: a.r || 0, tip: `<b>${fmtD(d)}</b><br>${T`ทวน ${a.r || 0} ครั้ง`}${(a.rg || 0) + (a.rb || 0) ? ' · ' + T`จำได้ ${Math.round(((a.rg || 0) / ((a.rg || 0) + (a.rb || 0))) * 100)}%` : ''}` }; }), 's2');
  // cumulative known words (time each was marked) and cards (time each was made)
  const knownT = words.filter((w) => w.s === 2).map((w) => w.t || 0).sort((a, b) => a - b);
  const cardT = S.cards.map((c) => c.c || 0).sort((a, b) => a - b);
  const upTo = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) lo = m + 1; else hi = m; } return lo; };
  lines('ch-known', daysIn.map((d) => { const t = d.getTime() + DAY / 2; return { x: d, a: upTo(knownT, t), b: upTo(cardT, t) }; }));
  // forecast: reviews due each of the next 30 days (overdue counted today)
  const fut = []; const t0 = day0(now);
  for (let i = 0; i < 30; i++) fut.push({ x: new Date(t0.getTime() + i * DAY), v: 0 });
  for (const c of cards) { if (c.srs.st === 0) continue; const i = Math.max(0, Math.floor((day0(c.srs.due) - t0) / DAY)); if (i < 30) fut[i].v++; }
  fut.forEach((f, i) => { f.tip = `<b>${i === 0 ? T`วันนี้ (รวมที่ค้าง)` : fmtD(f.x)}</b><br>${T`${f.v} ใบ`}`; });
  columns('ch-due', fut, 's2');
  maturity(cards);
}
function tile(ic, v, label, sub) {
  return `<div class="glass card st-tile"><div class="st-ico">${icon(ic)}</div><div><div class="hm-num">${esc(String(v))}</div><div class="muted">${esc(label)}</div>${sub ? `<div class="st-sub">${esc(sub)}</div>` : ''}</div></div>`;
}

/* ------------------------------------------------------------ charts (SVG) */
const W = 560, H = 190, PL = 34, PR = 10, PT = 12, PB = 24;
function axis(max, fmt = num) {
  const out = [];
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i, y = PT + (H - PT - PB) * (1 - i / 4); out.push(`<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" class="st-grid-l"/><text x="${PL - 6}" y="${y + 3.5}" class="st-ax" text-anchor="end">${fmt(v)}</text>`); }
  return out.join('');
}
function xlabels(pts, xOf) {
  const n = pts.length, step = Math.ceil(n / 6);
  return pts.map((p, i) => (i % step === 0 || i === n - 1) && !(i !== n - 1 && n - 1 - i < step / 2) ? `<text x="${xOf(i)}" y="${H - 6}" class="st-ax" text-anchor="middle">${esc(fmtD(p.x))}</text>` : '').join('');
}
function columns(id, pts, cls, goal) {
  const el = $(id); if (!el) return;
  const max = niceMax(Math.max(1, ...pts.map((p) => p.v), goal ? goal * 1.1 : 0));
  const slot = (W - PL - PR) / pts.length, bw = Math.max(2, Math.min(18, slot - 2));
  const xOf = (i) => PL + slot * i + slot / 2;
  const yOf = (v) => PT + (H - PT - PB) * (1 - v / max);
  const best = pts.reduce((m, p, i) => (p.v > pts[m].v ? i : m), 0);
  const bars = pts.map((p, i) => {
    if (!p.v) return '';
    const x = xOf(i) - bw / 2, y = yOf(p.v), h = H - PB - y, r = Math.min(4, bw / 2, h);
    return `<path class="st-bar ${cls}" d="M${x},${H - PB} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H - PB} Z"/>`;
  }).join('');
  const hits = pts.map((p, i) => `<rect class="st-hit" x="${PL + slot * i}" y="${PT}" width="${slot}" height="${H - PT - PB}" data-tip="${esc(p.tip || '')}"/>`).join('');
  const g = goal ? `<line x1="${PL}" x2="${W - PR}" y1="${yOf(goal)}" y2="${yOf(goal)}" class="st-goal"/><text x="${W - PR}" y="${yOf(goal) - 4}" class="st-ax" text-anchor="end">${T`เป้า ${goal}`}</text>` : '';
  const lab = pts[best].v ? `<text x="${xOf(best)}" y="${yOf(pts[best].v) - 5}" class="st-val" text-anchor="middle">${num(pts[best].v)}</text>` : '';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="st-svg" role="img">${axis(max)}${g}${bars}${lab}${xlabels(pts, xOf)}${hits}</svg>`;
  tips(el);
}
function lines(id, pts) {
  const el = $(id); if (!el) return;
  const max = niceMax(Math.max(1, ...pts.map((p) => Math.max(p.a, p.b))));
  const xOf = (i) => PL + ((W - PL - PR) * i) / Math.max(1, pts.length - 1);
  const yOf = (v) => PT + (H - PT - PB) * (1 - v / max);
  const path = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(p[k]).toFixed(1)}`).join(' ');
  const area = `${path('a')} L${xOf(pts.length - 1)},${H - PB} L${PL},${H - PB} Z`;
  const last = pts[pts.length - 1];
  const slot = (W - PL - PR) / pts.length;
  const hits = pts.map((p, i) => `<rect class="st-hit" x="${xOf(i) - slot / 2}" y="${PT}" width="${slot}" height="${H - PT - PB}" data-x="${xOf(i)}" data-tip="${esc(`<b>${fmtD(p.x)}</b><br><i class="sw s1"></i>${T`รู้แล้ว ${num(p.a)} คำ`}<br><i class="sw s2"></i>${T`บัตรคำ ${num(p.b)} ใบ`}`)}"/>`).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="st-svg" role="img">${axis(max)}<path d="${area}" class="st-area s1"/><path d="${path('b')}" class="st-line s2"/><path d="${path('a')}" class="st-line s1"/>
    <circle cx="${xOf(pts.length - 1)}" cy="${yOf(last.a)}" r="4" class="st-dot s1"/><circle cx="${xOf(pts.length - 1)}" cy="${yOf(last.b)}" r="4" class="st-dot s2"/>
    <text x="${xOf(pts.length - 1) - 8}" y="${yOf(last.a) - 8}" class="st-val" text-anchor="end">${num(last.a)}</text>
    ${xlabels(pts, xOf)}<line class="st-cross hidden" y1="${PT}" y2="${H - PB}"/>${hits}</svg>`;
  tips(el, true);
}
function maturity(cards) {
  const el = $('ch-mat'); if (!el) return;
  const parts = [
    ['m1', T`ยังไม่ได้ทวน`, cards.filter((c) => c.srs.st === 0).length],
    ['m2', T`กำลังจำ`, cards.filter((c) => c.srs.st === 1 || c.srs.st === 3).length],
    ['m3', T`จำได้ระยะสั้น (< 21 วัน)`, cards.filter((c) => c.srs.st === 2 && c.srs.ivl < 21).length],
    ['m4', T`จำได้ดี (≥ 21 วัน)`, cards.filter((c) => c.srs.st === 2 && c.srs.ivl >= 21).length],
  ];
  const tot = parts.reduce((a, p) => a + p[2], 0);
  if (!tot) { el.innerHTML = `<p class="muted">${T`ยังไม่มีบัตรคำ — คลิกคำในบทเรียนแล้วกด "เก็บเป็นบัตรคำ"`}</p>`; return; }
  el.innerHTML = `<div class="st-stack">${parts.filter((p) => p[2]).map(([c, n, v]) => `<i class="${c}" style="flex:${v}" data-tip="${esc(`<b>${n}</b><br>${T`${num(v)} ใบ (${Math.round((v / tot) * 100)}%)`}`)}"></i>`).join('')}</div>
    <div class="st-legend">${parts.map(([c, n, v]) => `<span><i class="sw ${c}"></i>${esc(n)} <b>${num(v)}</b></span>`).join('')}</div>`;
  tips(el);
}
function tips(el, cross = false) {
  const tip = $('tooltip');
  const svg = el.querySelector('svg'), cl = el.querySelector('.st-cross');
  el.querySelectorAll('[data-tip]').forEach((h) => {
    h.onmouseenter = () => {
      tip.innerHTML = h.dataset.tip; tip.classList.remove('hidden');
      const r = h.getBoundingClientRect();
      tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px';
      tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px';
      if (cross && cl) { cl.setAttribute('x1', h.dataset.x); cl.setAttribute('x2', h.dataset.x); cl.classList.remove('hidden'); }
      h.classList.add('on');
    };
    h.onmouseleave = () => { tip.classList.add('hidden'); if (cl) cl.classList.add('hidden'); h.classList.remove('on'); };
  });
  if (svg) svg.onmouseleave = () => tip.classList.add('hidden');
}
