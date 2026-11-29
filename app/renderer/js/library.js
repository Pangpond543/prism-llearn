// Library (คลังเรียน): four tabs
//  - Discover: new articles / podcasts from free feeds for learners (VOA Learning English, News in Levels, BBC 6 Minute
//    English, BBC, NPR, BBC 中文, VOA 中文, DW 中文 …) + the learner's own feeds, each with a "you know ~n %" guess
//  - Read later: links kept to read another time
//  - All lessons: every lesson with search / filters / level / progress
//  - Highlights & notes: every highlighted sentence and note, by lesson, export to a file
import { api, native, T, esc, $, toast, bus, htmlBox, confirmBox } from './core.js';
import { icon } from './icons.js';
import { S, save, loadSrc, saveSrc, deleteSrc, uid } from './store.js';
import { decode, tokenize, HAN, zhReady, guessLang } from './text.js';
import { prepareEn, prepareZh, wordClass } from './words.js';
import { removeHl, noteBox } from './book.js';
import { comfort } from './level.js';

export const FEEDS = [
  { id: 'voa-le', lang: 'en', tag: 'easy', name: 'VOA Learning English', url: 'https://learningenglish.voanews.com/api/' },
  { id: 'nil', lang: 'en', tag: 'easy', name: 'News in Levels', url: 'https://www.newsinlevels.com/feed/' },
  { id: 'bbc6', lang: 'en', tag: 'easy', name: 'BBC 6 Minute English', url: 'https://podcasts.files.bbci.co.uk/p02pc9tn.rss', audio: true },
  { id: 'voa-st', lang: 'en', tag: 'easy', name: 'VOA Learning English · Science', url: 'https://learningenglish.voanews.com/api/zmg_pebmyp' },
  { id: 'bbc-world', lang: 'en', tag: 'news', name: 'BBC News · World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { id: 'bbc-tech', lang: 'en', tag: 'news', name: 'BBC News · Technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' },
  { id: 'npr', lang: 'en', tag: 'news', name: 'NPR News', url: 'https://feeds.npr.org/1001/rss.xml' },
  { id: 'guardian', lang: 'en', tag: 'news', name: 'The Guardian · World', url: 'https://www.theguardian.com/world/rss' },
  { id: 'sci', lang: 'en', tag: 'hard', name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/top/science.xml' },
  { id: 'bbc-zh', lang: 'zh', tag: 'news', name: 'BBC 中文', url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml' },
  { id: 'voa-zh', lang: 'zh', tag: 'news', name: '美国之音 VOA 中文', url: 'https://www.voachinese.com/api/' },
  { id: 'dw-zh', lang: 'zh', tag: 'news', name: 'DW 中文', url: 'https://rss.dw.com/rdf/rss-chi-all' },
];
const REFRESH_MS = 60 * 60e3;
let tab = 'discover', dlang = null, dsrc = 'all', shown = 36, busy = false, FC = null; // FC = feed cache {at:{}, items:{}}
const lib = () => { if (!S.lib) S.lib = { off: {}, custom: [], later: [], opened: {} }; return S.lib; };
const allFeeds = () => [...FEEDS, ...(lib().custom || [])];
const feedOn = (f) => !lib().off[f.id];
const site = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return T`${Math.max(1, m)} นาทีที่แล้ว`;
  if (m < 60 * 24) return T`${Math.round(m / 60)} ชม.ที่แล้ว`;
  return T`${Math.round(m / 1440)} วันที่แล้ว`;
}

export function initLibrary() {
  bus.on('hl', () => { if (tab === 'notes' && $('view-library').classList.contains('active')) renderLibrary(); });
  bus.on('sources', () => { if (tab === 'lessons' && $('view-library').classList.contains('active')) renderLibrary(); });
}
export async function renderLibrary() {
  if (!dlang) dlang = S.ui.libLang || (S.sources[0] && S.sources[0].lang) || 'en';
  const page = $('library');
  const L = lib();
  page.innerHTML = `
    <div class="page-head"><div><h2>${T`คลังเรียน`}</h2><p class="muted">${T`หาเรื่องใหม่ๆ มาอ่าน เก็บลิงก์ไว้อ่านทีหลัง และดูทุกบทเรียน ไฮไลต์ และโน้ตของคุณ`}</p></div>
      <div class="seg lib-tabs">${[['discover', 'sparkle', T`ค้นพบ`], ['later', 'clock', T`อ่านทีหลัง` + (L.later.length ? ` (${L.later.length})` : '')], ['lessons', 'book', T`บทเรียนทั้งหมด (${S.sources.length})`], ['notes', 'pen', T`ไฮไลต์ & โน้ต` + ((S.hl || []).length ? ` (${S.hl.length})` : '')]]
        .map(([k, ic, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(ic)}<span>${esc(n)}</span></button>`).join('')}</div></div>
    <div id="lib-body"></div>`;
  page.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; shown = 36; renderLibrary(); }; });
  if (tab === 'discover') return renderDiscover();
  if (tab === 'later') return renderLater();
  if (tab === 'lessons') return renderLessons();
  return renderNotes();
}

/* ------------------------------------------------------------ feeds */
function txt(el) { return el ? (el.textContent || '').trim() : ''; }
function strip(html) { const d = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html'); return (d.body.textContent || '').replace(/\s+/g, ' ').trim(); }
function byTag(it, name) { return it.getElementsByTagName(name)[0] || it.getElementsByTagNameNS('*', name.split(':').pop())[0]; }
/** RSS 2 / RSS 1 (RDF) / Atom → items */
export function parseFeed(xml, feed) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.querySelector('parsererror') && !doc.querySelector('item, entry')) return null;
  const out = [];
  const nodes = [...doc.getElementsByTagName('item'), ...doc.getElementsByTagName('entry')];
  for (const it of nodes.slice(0, 40)) {
    const title = strip(txt(byTag(it, 'title')));
    let link = '';
    const ln = [...it.getElementsByTagName('link')];
    const alt = ln.find((l) => l.getAttribute('href') && (!l.getAttribute('rel') || l.getAttribute('rel') === 'alternate'));
    link = alt ? alt.getAttribute('href') : txt(ln[0]) || txt(byTag(it, 'guid'));
    if (!title || !/^https?:/i.test(link)) continue;
    const date = Date.parse(txt(byTag(it, 'pubDate')) || txt(byTag(it, 'published')) || txt(byTag(it, 'updated')) || txt(byTag(it, 'dc:date'))) || 0;
    const sum = strip(txt(byTag(it, 'description')) || txt(byTag(it, 'summary')) || txt(byTag(it, 'content:encoded')) || txt(byTag(it, 'content'))).slice(0, 400);
    let img = '', audio = '';
    for (const e of it.getElementsByTagName('enclosure')) {
      const ty = e.getAttribute('type') || '', u = e.getAttribute('url') || '';
      if (/^image\//.test(ty) && !img) img = u;
      if (/^audio\//.test(ty) && !audio) audio = u;
    }
    if (!img) { const m = it.getElementsByTagNameNS('*', 'thumbnail')[0] || [...it.getElementsByTagNameNS('*', 'content')].filter((x) => x.getAttribute('url') && (/image/.test(x.getAttribute('type') || x.getAttribute('medium') || 'image'))).sort((a, b) => (+b.getAttribute('width') || 0) - (+a.getAttribute('width') || 0))[0]; if (m) img = m.getAttribute('url') || ''; }
    if (!img) { const m = /<img[^>]+src=["']([^"']+)/i.exec(txt(byTag(it, 'description')) + txt(byTag(it, 'content:encoded'))); if (m) img = m[1]; }
    img = img.replace(/^http:\/\//i, 'https://');
    if (!/^https:/.test(img)) img = '';
    out.push({ t: title, u: link.trim(), d: date, s: sum, img, audio, f: feed.id });
  }
  return out;
}
async function fetchFeed(f) {
  const r = await api.invoke('web:get', { url: f.url });
  if (!r || !r.ok) return null;
  return parseFeed(decode(r.b64), f);
}
async function loadCache() { if (!FC) FC = (await loadSrc('x-feeds')) || { at: {}, items: {} }; if (!FC.at) FC.at = {}; if (!FC.items) FC.items = {}; return FC; }
async function refresh(force = false) {
  if (busy || !native) return;
  busy = true;
  const fc = await loadCache();
  const want = allFeeds().filter((f) => f.lang === dlang && feedOn(f) && (force || !fc.at[f.id] || Date.now() - fc.at[f.id] > REFRESH_MS));
  if (!want.length) { busy = false; return; }
  paintStatus(T`กำลังดึงเรื่องใหม่จาก ${want.length} แหล่ง…`);
  let bad = 0;
  await Promise.all(want.map(async (f) => {
    const items = await fetchFeed(f).catch(() => null);
    if (items && items.length) { fc.items[f.id] = items; fc.at[f.id] = Date.now(); } else bad++;
  }));
  saveSrc('x-feeds', fc, true);
  busy = false;
  if (bad === want.length) toast(T`ดึงเรื่องใหม่ไม่ได้ — ตรวจอินเทอร์เน็ต`, { kind: 'err' });
  if (tab === 'discover' && $('view-library').classList.contains('active')) renderDiscover();
}
function paintStatus(msg) { const el = $('lib-status'); if (el) el.innerHTML = msg ? `<b class="spin"></b><span>${esc(msg)}</span>` : ''; }

/* ------------------------------------------------------------ Discover */
async function renderDiscover() {
  const body = $('lib-body');
  const fc = await loadCache();
  const feeds = allFeeds().filter((f) => f.lang === dlang);
  const on = feeds.filter(feedOn);
  let items = on.filter((f) => dsrc === 'all' || f.id === dsrc).flatMap((f) => (fc.items[f.id] || []).map((x) => ({ ...x, feed: f })));
  items.sort((a, b) => (b.d || 0) - (a.d || 0));
  const total = items.length;
  items = items.slice(0, shown);
  body.innerHTML = `
    <div class="lib-bar">
      <div class="seg" id="lib-lang"><button data-l="en" class="${dlang === 'en' ? 'on' : ''}">${T`อังกฤษ`}</button><button data-l="zh" class="${dlang === 'zh' ? 'on' : ''}">${T`จีน`}</button></div>
      <button class="pill-btn small" id="lib-refresh">${icon('refresh')}<span>${T`ดึงเรื่องใหม่`}</span></button>
      <button class="pill-btn small" id="lib-random" title="${dlang === 'zh' ? T`บทความสุ่มจาก Wikipedia ภาษาจีน` : T`บทความสุ่มจาก Simple English Wikipedia (ภาษาอังกฤษแบบง่าย)`}">${icon('dice')}<span>${T`สุ่มบทความ Wikipedia`}</span></button>
      <button class="pill-btn small" id="lib-feeds">${icon('sliders')}<span>${T`แหล่งข่าว (${on.length}/${feeds.length})`}</span></button>
      <span class="lib-status muted" id="lib-status"></span>
    </div>
    <div class="lib-chips"><button class="chip ${dsrc === 'all' ? 'on' : ''}" data-src="all">${T`ทั้งหมด`}</button>${on.map((f) => `<button class="chip ${dsrc === f.id ? 'on' : ''}" data-src="${esc(f.id)}">${f.audio ? icon('ear') : ''}${esc(f.name)}${f.tag === 'easy' ? `<em>${T`ง่าย`}</em>` : ''}</button>`).join('')}</div>
    ${!items.length ? `<div class="empty-hint muted">${icon('sparkle')}<span>${busy ? T`กำลังดึงเรื่องใหม่…` : T`ยังไม่มีเรื่อง — กด "ดึงเรื่องใหม่" (ต้องต่ออินเทอร์เน็ต)`}</span></div>` : ''}
    <div class="disc" id="disc">${items.map((x, k) => discCard(x, k)).join('')}</div>
    ${total > shown ? `<div class="lib-more"><button class="pill-btn" id="lib-more">${T`แสดงเพิ่ม (${total - shown})`}</button></div>` : ''}`;
  body.querySelectorAll('[data-l]').forEach((b) => { b.onclick = () => { dlang = b.dataset.l; S.ui.libLang = dlang; dsrc = 'all'; shown = 36; save(); renderDiscover(); refresh(); }; });
  body.querySelectorAll('[data-src]').forEach((b) => { b.onclick = () => { dsrc = b.dataset.src; shown = 36; renderDiscover(); }; });
  $('lib-refresh').onclick = () => refresh(true);
  $('lib-random').onclick = () => bus.emit('open-link', dlang === 'zh' ? 'https://zh.wikipedia.org/zh-cn/Special:Random' : 'https://simple.wikipedia.org/wiki/Special:Random');
  $('lib-feeds').onclick = feedsDialog;
  if ($('lib-more')) $('lib-more').onclick = () => { shown += 36; renderDiscover(); };
  body.querySelectorAll('.disc-img img').forEach((img) => img.addEventListener('error', () => img.parentElement.classList.add('noimg')));
  $('disc').onclick = (e) => {
    const card = e.target.closest('.disc-card'); if (!card) return;
    const x = items[+card.dataset.k]; if (!x) return;
    const a = e.target.closest('[data-a]');
    if (a && a.dataset.a === 'later') return addLater(x.u, x.t, x.feed.lang);
    if (a && a.dataset.a === 'web') return api.invoke('open:url', x.u);
    lib().opened[x.u] = Date.now(); trimOpened(); save();
    bus.emit('open-link', a && a.dataset.a === 'listen' && x.audio ? x.audio : x.u);
  };
  if (busy) paintStatus(T`กำลังดึงเรื่องใหม่…`);
  else { const at = Math.max(0, ...on.map((f) => fc.at[f.id] || 0)); paintStatus(''); const st = $('lib-status'); if (st && at) st.textContent = T`อัปเดต ${ago(at)}`; }
  guessKnown(items);
  refresh();
}
function discCard(x, k) {
  const read = lib().opened[x.u];
  return `<div class="disc-card glass${read ? ' read' : ''}" data-k="${k}" title="${esc(x.t)}">
    <div class="disc-img${x.img ? '' : ' noimg'}">${x.img ? `<img src="${esc(x.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span class="disc-ico">${icon(x.audio ? 'ear' : 'globe')}</span>${read ? `<span class="disc-read">${icon('check')}${T`เปิดแล้ว`}</span>` : ''}</div>
    <div class="disc-src muted"><span>${esc(x.feed.name)}</span>${x.d ? `<span>· ${esc(ago(x.d))}</span>` : ''}</div>
    <div class="disc-t ${x.feed.lang}">${esc(x.t)}</div>
    ${x.s ? `<div class="disc-s muted">${esc(x.s)}</div>` : ''}
    <div class="disc-foot"><span class="disc-lv" data-lv="${k}"></span><span class="ed-fill"></span>
      <button class="icon-btn" data-a="web" title="${T`เปิดในเบราว์เซอร์`}">${icon('open')}</button>
      <button class="icon-btn" data-a="later" title="${T`เก็บไว้อ่านทีหลัง`}">${icon('clock')}</button>
      ${x.audio ? `<button class="pill-btn small primary" data-a="listen" title="${T`ฟังเป็นบทเรียน — AI ในเครื่องทำซับให้`}">${icon('ear')}<span>${T`ฟัง`}</span></button>` : `<button class="pill-btn small primary" data-a="read">${icon('book')}<span>${T`อ่าน`}</span></button>`}</div>
  </div>`;
}
/** "you know ~n %" from the title + summary (a rough guess before opening) */
async function guessKnown(items) {
  if (!items.length) return;
  const toks = items.map((x) => tokenize(x.t + '. ' + x.s));
  if (dlang === 'zh') await zhReady();
  const en = [], zh = [];
  for (const ts of toks) for (const t of ts) if (t.w) (t.lang === 'zh' ? zh : en).push(t.t);
  await Promise.all([prepareEn(en), prepareZh(zh)]);
  toks.forEach((ts, k) => {
    let n = 0, known = 0;
    for (const t of ts) { if (!t.w) continue; const c = wordClass(t); if (c === 'w-nd') continue; n++; if (c === 'w-known' || c === 'w-ign') known++; else if (c === 'w-learn') known += 0.5; }
    const el = document.querySelector(`[data-lv="${k}"]`);
    if (!el || n < 6) return;
    const pct = (known / n) * 100, [cls] = comfort(pct);
    el.innerHTML = `<span class="lv-${cls}" title="${T`ประมาณจากหัวข้อและเรื่องย่อ`}">${T`รู้ ~${Math.round(pct)}%`}</span>`;
  });
}
function trimOpened() { const o = lib().opened, k = Object.keys(o); if (k.length > 600) k.sort((a, b) => o[a] - o[b]).slice(0, k.length - 500).forEach((x) => delete o[x]); }

async function feedsDialog() {
  const L = lib();
  await htmlBox(`<div class="feeds-dlg"><h3>${T`แหล่งเรื่องใหม่`}</h3><p class="muted">${T`เลือกแหล่งที่อยากเห็นในหน้าค้นพบ หรือเพิ่มเว็บที่ชอบ (ลิงก์ RSS หรือหน้าเว็บที่มี RSS)`}</p>
    <div class="feeds-list" id="fd-list"></div>
    <div class="feeds-add"><label class="field wide">${icon('link')}<input id="fd-url" type="text" spellcheck="false" placeholder="${T`วางลิงก์เว็บหรือ RSS เช่น https://www.bbc.com/news`}"></label><button class="pill-btn primary" id="fd-add">${icon('plus')}<span>${T`เพิ่ม`}</span></button></div>
    <div class="modal-btns"><button class="pill-btn primary" data-x>${T`เสร็จ`}</button></div></div>`, (m, close) => {
    const paint = () => {
      m.querySelector('#fd-list').innerHTML = allFeeds().map((f) => `<label class="feed-row"><input type="checkbox" data-f="${esc(f.id)}" ${feedOn(f) ? 'checked' : ''}><span class="lang-chip ${f.lang}">${f.lang === 'zh' ? T`จีน` : T`อังกฤษ`}</span><b>${esc(f.name)}</b><small class="muted">${esc(site(f.url))}</small>${f.custom ? `<button class="icon-btn" data-del="${esc(f.id)}" title="${T`ลบแหล่งนี้`}">${icon('trash')}</button>` : ''}</label>`).join('');
      m.querySelectorAll('[data-f]').forEach((c) => { c.onchange = () => { if (c.checked) delete L.off[c.dataset.f]; else L.off[c.dataset.f] = 1; save(); }; });
      m.querySelectorAll('[data-del]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); L.custom = L.custom.filter((x) => x.id !== b.dataset.del); save(); paint(); }; });
    };
    paint();
    const add = async () => {
      const inp = m.querySelector('#fd-url'), btn = m.querySelector('#fd-add');
      let url = inp.value.trim(); if (!url) return inp.focus();
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      btn.disabled = true;
      const f = await discoverFeed(url);
      btn.disabled = false;
      if (!f) return toast(T`ไม่พบ RSS ในลิงก์นี้`, { kind: 'err' });
      if (allFeeds().some((x) => x.url === f.url)) return toast(T`มีแหล่งนี้อยู่แล้ว`);
      L.custom.push(f); save(); inp.value = ''; paint();
      toast(T`เพิ่ม "${f.name}" แล้ว`, { kind: 'ok' });
    };
    m.querySelector('#fd-add').onclick = add;
    m.querySelector('#fd-url').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') add(); };
    m.querySelector('[data-x]').onclick = () => close(true);
  });
  if (FC) for (const id of Object.keys(FC.at)) if (!allFeeds().some((f) => f.id === id)) { delete FC.at[id]; delete FC.items[id]; }
  renderDiscover();
}
/** a link → a feed: the link itself (RSS / Atom), or the RSS a web page points to */
async function discoverFeed(url) {
  const r = await api.invoke('web:get', { url });
  if (!r || !r.ok) return null;
  const text = decode(r.b64);
  const mk = (u, xml, title) => {
    const items = parseFeed(xml, { id: 'x' }) || [];
    if (!items.length) return null;
    const lg = guessLang(items.slice(0, 8).map((x) => x.t).join(' '));
    const name = (title || '').trim() || site(u);
    return { id: 'c-' + uid(), url: u, name: name.slice(0, 60), lang: lg, custom: 1 };
  };
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) {
    const t = /<title>(?:<!\[CDATA\[)?([^<\]]+)/i.exec(text);
    return mk(r.url || url, text, t && t[1]);
  }
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const ln = doc.querySelector('link[rel=alternate][type*="rss"], link[rel=alternate][type*="atom"]');
  if (!ln) return null;
  let fu = ln.getAttribute('href') || '';
  try { fu = new URL(fu, r.url || url).href; } catch { return null; }
  const r2 = await api.invoke('web:get', { url: fu });
  if (!r2 || !r2.ok) return null;
  return mk(fu, decode(r2.b64), ln.getAttribute('title') || (doc.querySelector('title') || {}).textContent);
}

/* ------------------------------------------------------------ Read later */
export async function addLater(url, title, lg) {
  url = String(url || '').trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const L = lib();
  if (L.later.some((x) => x.u === url)) return toast(T`ลิงก์นี้อยู่ในรายการอ่านทีหลังแล้ว`);
  const it = { id: uid(), u: url, t: title || site(url), lang: lg || '', at: Date.now() };
  L.later.unshift(it); save();
  toast(T`เก็บไว้อ่านทีหลังแล้ว — ดูได้ที่ คลังเรียน › อ่านทีหลัง`, { kind: 'ok' });
  if (!title && native) {
    // the page's title, fetched in the background
    const r = await api.invoke('web:get', { url }).catch(() => null);
    if (r && r.ok) {
      const d = new DOMParser().parseFromString(decode(r.b64).slice(0, 300000), 'text/html');
      const t = (d.querySelector('meta[property="og:title"]') || {}).content || (d.querySelector('title') || {}).textContent || '';
      if (t.trim()) { it.t = t.trim().slice(0, 160); it.lang = it.lang || guessLang(it.t); save(); }
    }
  }
  if (tab === 'later' && $('view-library').classList.contains('active')) renderLibrary();
}
function renderLater() {
  const body = $('lib-body'), L = lib();
  body.innerHTML = `<div class="add glass card lib-add"><div class="add-ico">${icon('clock')}</div><input id="lt-in" type="text" spellcheck="false" placeholder="${T`วางลิงก์บทความ / คลิปที่อยากเก็บไว้เรียนทีหลัง แล้วกด Enter`}"><button class="pill-btn primary" id="lt-add">${icon('plus')}<span>${T`เก็บไว้`}</span></button></div>
    ${L.later.length ? `<div class="lt-list">${L.later.map((x) => `<div class="lt-row glass" data-id="${esc(x.id)}">
      <div class="lt-ico">${icon(/youtu\.?be|bilibili|tiktok/i.test(x.u) ? 'play' : 'globe')}</div>
      <div class="lt-main"><b>${esc(x.t)}</b><small class="muted">${esc(site(x.u))} · ${T`เก็บเมื่อ`} ${esc(ago(x.at))}</small></div>
      <button class="pill-btn small primary" data-a="open">${icon('book')}<span>${T`เรียนเลย`}</span></button>
      <button class="icon-btn" data-a="web" title="${T`เปิดในเบราว์เซอร์`}">${icon('open')}</button>
      <button class="icon-btn" data-a="del" title="${T`เอาออกจากรายการ`}">${icon('trash')}</button></div>`).join('')}</div>`
      : `<div class="empty-hint muted">${icon('clock')}<span>${T`ยังไม่มีลิงก์ที่เก็บไว้ — วางลิงก์ด้านบน หรือกดปุ่มนาฬิกาบนการ์ดในหน้าค้นพบ`}</span></div>`}`;
  const inp = $('lt-in');
  const add = () => { const v = inp.value.trim(); if (!v) return inp.focus(); inp.value = ''; addLater(v).then(() => renderLibrary()); renderLibrary(); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') add(); };
  $('lt-add').onclick = add;
  body.querySelectorAll('.lt-row').forEach((row) => {
    row.onclick = (e) => {
      const x = L.later.find((y) => y.id === row.dataset.id); if (!x) return;
      const a = (e.target.closest('[data-a]') || {}).dataset || {};
      if (a.a === 'del') { L.later = L.later.filter((y) => y !== x); save(); return renderLibrary(); }
      if (a.a === 'web') return api.invoke('open:url', x.u);
      L.later = L.later.filter((y) => y !== x); save();
      bus.emit('open-link', x.u);
    };
  });
}

/* ------------------------------------------------------------ All lessons */
let lq = '', lkind = 'all', lsort = 'last';
function renderLessons() {
  const body = $('lib-body');
  const kindOf = (s) => (s.kind === 'yt' || s.kind === 'site' || s.kind === 'file' ? 'video' : s.kind === 'web' ? 'web' : 'text');
  let list = S.sources.filter((s) => (lkind === 'all' || kindOf(s) === lkind) && (!lq || (s.title || '').toLowerCase().includes(lq.toLowerCase()) || (s.url || '').toLowerCase().includes(lq.toLowerCase())));
  const by = { last: (a, b) => (b.last || 0) - (a.last || 0), added: (a, b) => (b.added || 0) - (a.added || 0), title: (a, b) => String(a.title).localeCompare(String(b.title)), easy: (a, b) => ((b.lvl || {}).k || 0) - ((a.lvl || {}).k || 0) };
  list.sort(by[lsort] || by.last);
  body.innerHTML = `<div class="lib-bar">
      <label class="field">${icon('search')}<input id="ls-q" type="text" spellcheck="false" placeholder="${T`ค้นหาบทเรียน`}" value="${esc(lq)}"></label>
      <div class="seg" id="ls-kind">${[['all', T`ทั้งหมด`], ['video', T`วิดีโอ`], ['web', T`บทความ`], ['text', T`ข้อความ`]].map(([k, n]) => `<button data-k="${k}" class="${lkind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <label class="ctl-sel">${icon('sliders')}<select id="ls-sort">${[['last', T`เปิดล่าสุด`], ['added', T`เพิ่มล่าสุด`], ['title', T`ชื่อ ก-ฮ / A-Z`], ['easy', T`ง่ายไปยาก`]].map(([k, n]) => `<option value="${k}" ${lsort === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <span class="muted">${T`${list.length} บท`}</span></div>
    ${list.length ? `<div class="ls-list">${list.map(lessonRow).join('')}</div>` : `<div class="empty-hint muted">${icon('book')}<span>${T`ไม่พบบทเรียน`}</span></div>`}`;
  const q = $('ls-q');
  q.oninput = () => { lq = q.value; clearTimeout(q._t); q._t = setTimeout(() => { renderLessons(); const n = $('ls-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  q.onkeydown = (e) => e.stopPropagation();
  body.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { lkind = b.dataset.k; renderLessons(); }; });
  $('ls-sort').onchange = (e) => { lsort = e.target.value; renderLessons(); };
  body.querySelectorAll('.ls-row').forEach((row) => {
    row.onclick = async (e) => {
      const s = S.sources.find((x) => x.id === row.dataset.id); if (!s) return;
      if (e.target.closest('[data-del]')) {
        const ok = await confirmBox(T`ลบบทเรียน "${s.title}"?`, s.video ? T`ซับและคำแปลของบทนี้จะถูกลบ รวมถึงไฟล์วิดีโอที่โหลดไว้ (บัตรคำที่เก็บไว้ยังอยู่)` : T`ซับและคำแปลของบทนี้จะถูกลบ (บัตรคำที่เก็บไว้ยังอยู่)`, T`ลบ`, true);
        if (ok) { await deleteSrc(s.id); renderLibrary(); }
        return;
      }
      bus.emit('open-source', s.id);
    };
  });
}
function lessonRow(s) {
  const ico = s.kind === 'yt' ? 'play' : s.kind === 'web' ? 'globe' : s.kind === 'file' || s.kind === 'site' ? 'film' : s.live ? 'ear' : 'doc';
  const pct = s.dur ? Math.min(100, Math.round(((s.pos || 0) / s.dur) * 100)) : s.done ? 100 : 0;
  const lv = s.lvl ? comfort(s.lvl.k) : null;
  const hl = (S.hl || []).filter((h) => h.src === s.id).length;
  return `<div class="ls-row glass" data-id="${esc(s.id)}">
    <div class="ls-ico">${s.kind === 'yt' || (s.kind === 'site' && s.thumb) ? `<img src="${esc(s.thumb || `https://i.ytimg.com/vi/${s.vid}/mqdefault.jpg`)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : icon(ico)}</div>
    <div class="ls-main"><b>${esc(s.title)}</b><small class="muted"><span class="lang-chip ${s.lang}">${s.lang === 'zh' ? T`จีน` : T`อังกฤษ`}</span>${esc(s.channel || site(s.url) || (s.kind === 'text' ? T`ข้อความที่วาง` : ''))} · ${T`เปิดล่าสุด`} ${esc(ago(s.last))}</small></div>
    <div class="ls-tags">${lv ? `<span class="ls-lv lv-${lv[0]}" title="${T`รู้ ${s.lvl.k}% ของคำ`}">${s.lvl.c ? esc(s.lvl.c) + ' · ' : ''}${s.lvl.k}%</span>` : ''}${hl ? `<span class="ls-hl" title="${T`ไฮไลต์ / โน้ต`}">${icon('pen')}${hl}</span>` : ''}${s.track === 'ai' ? `<span class="ls-hl" title="${T`ซับจาก AI ในเครื่อง`}">${icon('sparkle')}</span>` : ''}</div>
    <div class="ls-prog" title="${pct}%"><i style="width:${pct}%"></i></div>
    <button class="icon-btn" data-del="1" title="${T`ลบบทเรียนนี้`}">${icon('trash')}</button></div>`;
}

/* ------------------------------------------------------------ Highlights & notes */
let nq = '', ncol = 'all';
function renderNotes() {
  const body = $('lib-body');
  const all = (S.hl || []).filter((h) => (ncol === 'all' || (ncol === 'note' ? h.note : h.c === ncol)) && (!nq || (h.t + ' ' + (h.th || '') + ' ' + (h.note || '') + ' ' + (h.title || '')).toLowerCase().includes(nq.toLowerCase())));
  const groups = new Map();
  for (const h of [...all].sort((a, b) => (b.at || 0) - (a.at || 0))) { if (!groups.has(h.src)) groups.set(h.src, []); groups.get(h.src).push(h); }
  body.innerHTML = `<div class="lib-bar">
      <label class="field">${icon('search')}<input id="nt-q" type="text" spellcheck="false" placeholder="${T`ค้นหาในไฮไลต์และโน้ต`}" value="${esc(nq)}"></label>
      <div class="seg" id="nt-col">${[['all', T`ทั้งหมด`], ['note', T`มีโน้ต`], ['y', '●'], ['g', '●'], ['b', '●'], ['p', '●']].map(([k, n]) => `<button data-c="${k}" class="${ncol === k ? 'on' : ''} ${k.length === 1 ? 'c-' + k + ' dotb' : ''}">${n}</button>`).join('')}</div>
      <span class="ed-fill"></span>
      <button class="pill-btn small" id="nt-export" ${all.length ? '' : 'disabled'}>${icon('download')}<span>${T`ส่งออก (.md)`}</span></button></div>
    ${groups.size ? [...groups].map(([sid, hs]) => {
      const s = S.sources.find((x) => x.id === sid);
      return `<div class="nt-group glass card"><div class="nt-head">${icon(s && s.kind === 'web' ? 'globe' : 'doc')}<b>${esc((s && s.title) || hs[0].title || '')}</b><span class="muted">${T`${hs.length} รายการ`}</span><span class="ed-fill"></span>${s ? `<button class="pill-btn small" data-open="${esc(sid)}">${icon('book')}<span>${T`เปิดบทเรียน`}</span></button>` : `<span class="muted small">${T`บทเรียนถูกลบแล้ว`}</span>`}</div>
        ${hs.map((h) => `<div class="nt-item hl-${h.c || 'none'}" data-id="${esc(h.id)}"><i class="nt-bar"></i><div class="nt-body"><div class="nt-t ${h.lang || ''}">${esc(h.t)}</div>${h.th ? `<div class="nt-th muted">${esc(h.th)}</div>` : ''}${h.note ? `<div class="nt-note">${icon('edit')}<span>${esc(h.note)}</span></div>` : ''}</div>
          <div class="nt-acts"><button class="icon-btn" data-a="go" title="${T`ไปที่ประโยคนี้`}">${icon('locate')}</button><button class="icon-btn" data-a="note" title="${h.note ? T`แก้โน้ต` : T`จดโน้ต`}">${icon('edit')}</button><button class="icon-btn" data-a="del" title="${T`ลบไฮไลต์`}">${icon('trash')}</button></div></div>`).join('')}</div>`;
    }).join('') : `<div class="empty-hint muted">${icon('pen')}<span>${T`ยังไม่มีไฮไลต์ — เปิดบทความ แล้วชี้ที่ประโยคเพื่อไฮไลต์หรือจดโน้ต`}</span></div>`}`;
  const q = $('nt-q');
  q.oninput = () => { nq = q.value; clearTimeout(q._t); q._t = setTimeout(() => { renderNotes(); const n = $('nt-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  q.onkeydown = (e) => e.stopPropagation();
  body.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { ncol = b.dataset.c; renderNotes(); }; });
  body.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => bus.emit('open-source', b.dataset.open); });
  body.querySelectorAll('.nt-item').forEach((row) => {
    row.onclick = async (e) => {
      const h = (S.hl || []).find((x) => x.id === row.dataset.id); if (!h) return;
      const a = (e.target.closest('[data-a]') || {}).dataset || {};
      if (a.a === 'del') { if (await confirmBox(T`ลบไฮไลต์นี้?`, h.note ? T`โน้ตของประโยคนี้จะถูกลบด้วย` : '', T`ลบ`, true)) removeHl(h.id); return renderNotes(); }
      if (a.a === 'note') { const v = await noteBox({ t: h.t, th: h.th }, h.note || ''); if (v === null) return; h.note = v; if (!h.c && !v) S.hl = S.hl.filter((x) => x !== h); save(); bus.emit('hl'); return renderNotes(); }
      if (a.a === 'go' || !a.a) bus.emit('goto-source', { id: h.src, i: h.i });
    };
  });
  $('nt-export').onclick = () => exportNotes(all);
}
async function exportNotes(list) {
  const groups = new Map();
  for (const h of list) { if (!groups.has(h.src)) groups.set(h.src, []); groups.get(h.src).push(h); }
  let md = `# ${T`ไฮไลต์และโน้ตจาก Prism LLearn`}\n\n`;
  for (const [sid, hs] of groups) {
    const s = S.sources.find((x) => x.id === sid);
    md += `## ${(s && s.title) || hs[0].title || ''}\n${s && s.url ? s.url + '\n' : ''}\n`;
    for (const h of hs.sort((a, b) => a.i - b.i)) md += `> ${h.t}\n${h.th ? `> ${h.th}\n` : ''}${h.note ? `\n${T`โน้ต`}: ${h.note}\n` : ''}\n`;
  }
  const p = await api.invoke('pick:save', { kind: 'txt', name: 'Prism LLearn notes.md' });
  if (!p) return;
  const r = await api.invoke('fs:write', { path: p, text: md, bom: true });
  if (r && r.ok) toast(T`บันทึกไฟล์แล้ว`, { action: () => api.invoke('reveal', p), label: T`เปิดโฟลเดอร์` }); else toast(T`บันทึกไฟล์ไม่สำเร็จ`, { kind: 'err' });
}
