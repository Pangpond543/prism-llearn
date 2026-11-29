// Word knowledge: dictionary lookups (cached), English base forms, word colours, cards, voice.
import { api, native, T, toast, bus } from './core.js';
import { S, save, setWord, wstat, wkey, bump, uid } from './store.js';
import { newSrs } from './srs.js';

/* ------------------------------------------------------------ lookups */
const LOOK = new Map();
export async function lookup(lang, q) {
  const k = lang + ':' + q.toLowerCase();
  if (LOOK.has(k)) return LOOK.get(k);
  const r = native ? await api.invoke(lang === 'zh' ? 'dict:zh' : 'dict:en', q) : { ok: false };
  LOOK.set(k, r);
  return r;
}
// English base forms + frequency rank for many words at once ("ran" → ["run", 1437])
export const LEMMA = new Map();
export async function prepareEn(words) {
  const need = [...new Set(words)].filter((w) => !LEMMA.has(w));
  for (let i = 0; i < need.length; i += 3000) {
    const part = need.slice(i, i + 3000);
    const r = native ? await api.invoke('dict:enmany', part) : {};
    for (const w of part) LEMMA.set(w, (r && r[w]) || [w.toLowerCase(), 0]);
  }
}
export const PINYIN = new Map(); // zh word → [pinyin, thai[], hsk]
export async function prepareZh(words) {
  const need = [...new Set(words)].filter((w) => !PINYIN.has(w));
  for (let i = 0; i < need.length; i += 3000) {
    const part = need.slice(i, i + 3000);
    const r = native ? await api.invoke('dict:zhmany', part) : {};
    for (const w of part) PINYIN.set(w, (r && r[w]) || null);
  }
}
export function headOf(tok) {
  if (tok.lang === 'zh') return tok.t;
  const l = LEMMA.get(tok.t);
  return l ? l[0] : tok.t.toLowerCase();
}
/** colour class for a word token: new (to learn) / learning / known / ignored / not a dictionary word */
export function wordClass(tok) {
  if (tok.lang === 'zh') {
    if (!PINYIN.get(tok.t)) return 'w-nd';
  } else {
    const l = LEMMA.get(tok.t);
    if (l && !l[1] && /^[A-Z]/.test(tok.t)) return 'w-nd'; // names / places not in the frequency list
    if (tok.t.length < 2 && !/^[aI]$/i.test(tok.t)) return 'w-nd';
  }
  const s = wstat(tok.lang, headOf(tok));
  if (!s) {
    // the very commonest words (the, a, you / 的, 是, 我) are never highlighted unless the learner keeps them as a card
    const rank = tok.lang === 'zh' ? (PINYIN.get(tok.t) || [])[2] : (LEMMA.get(tok.t) || [])[1];
    if (rank && rank <= (tok.lang === 'zh' ? 60 : 120)) return 'w-known';
  }
  return s === 1 ? 'w-learn' : s === 2 ? 'w-known' : s === 3 ? 'w-ign' : 'w-new';
}

/* ------------------------------------------------------------ cards */
export function findCard(lang, head) { const k = wkey(lang, head); return S.cards.find((c) => wkey(c.lang, c.head) === k); }
export function addCard(o) {
  const old = findCard(o.lang, o.head);
  if (old) { Object.assign(old, { ...o, srs: old.srs, id: old.id, c: old.c }); save(); return old; }
  const c = { id: uid(), c: Date.now(), srs: newSrs(), ...o };
  S.cards.push(c);
  if (o.kind !== 'sent') setWord(o.lang, o.head, 1); // a sentence card is not a word to highlight
  bump('n');
  bus.emit('cards');
  save();
  return c;
}
export function removeCard(id) {
  const c = S.cards.find((x) => x.id === id);
  S.cards = S.cards.filter((x) => x.id !== id);
  if (c && c.kind !== 'sent' && wstat(c.lang, c.head) === 1) setWord(c.lang, c.head, 0);
  bus.emit('cards'); save();
}

/* ------------------------------------------------------------ voice */
// English: Kokoro v1.0 (runtime\tts\kokoro-en, made for English, steady female voices) when installed; otherwise the
// three English voices of v1.1. Chinese: Kokoro v1.1-zh. VOICE.en10 comes from Rust at start (tts:info).
export const VOICE = { en10: false };
export async function initVoice() { if (native) { const r = await api.invoke('tts:info').catch(() => null); VOICE.en10 = !!(r && r.en); } }
function voiceArgs(lang) {
  // Chinese: a Kokoro voice (number = speaker id) or a downloaded voice ('zhb' Baker, 'zhm' Melo — Kokoro 3 when it is gone)
  if (lang === 'zh') { const v = S.set.voiceZh ?? 3; return typeof v === 'string' ? { model: v, sid: 0, sidk: 3 } : { model: 'zh', sid: v }; }
  return { model: 'en', sid: S.set.voiceEn10 ?? 3, sid11: S.set.voiceEn ?? 0 };
}
/** offline voice for a text → { ok, url, ms } (cached as a WAV by Rust) */
export async function ttsClip(text, lang, speed) {
  if (!native || !text) return null;
  const r = await api.invoke('tts:say', { text, ...voiceArgs(lang), speed: speed || S.set.speed || 1 }).catch(() => null);
  if (r && !r.ok) api.invoke('app:log', `voice failed (${r.reason || '?'}): ${String(text).slice(0, 60)}`);
  return r;
}
let audio = null;
export async function speak(text, lang, { speed } = {}) {
  if (!text || S.set.tts === false) return false;
  const r = await ttsClip(text, lang, speed);
  if (r && r.ok) {
    if (audio) audio.pause();
    audio = new Audio(r.url);
    try { await audio.play(); return true; } catch { return false; }
  }
  // no offline voice → a Windows voice for the language, a woman's voice first (the first English voice on most PCs
  // is "David", a man — that was the "man's voice now and then" the user heard)
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
    const all = speechSynthesis.getVoices().filter((x) => x.lang.toLowerCase().startsWith(lang === 'zh' ? 'zh' : 'en'));
    const v = all.find((x) => FEMALE.test(x.name)) || all.find((x) => !MALE.test(x.name)) || all[0];
    if (v) { u.voice = v; speechSynthesis.cancel(); speechSynthesis.speak(u); return true; }
  } catch { /* */ }
  if (r && r.reason === 'noengine') toast(T`เสียงอ่านในเครื่องใช้ไม่ได้ (ไม่พบไฟล์เสียงในโฟลเดอร์ runtime\\tts)`, { kind: 'err' });
  return false;
}
const FEMALE = /zira|aria|jenny|ava|emma|michelle|sonia|libby|hazel|susan|natasha|clara|xiaoxiao|xiaoyi|huihui|yaoyao|hanhan|female|woman/i;
const MALE = /david|mark|guy|ryan|george|james|kangkang|yunxi|yunjian|yunyang|\bmale|\bman\b/i;
export function stopSpeak() { if (audio) audio.pause(); try { speechSynthesis.cancel(); } catch { /* */ } }
// sherpa-onnx speaker ids, read from each model's metadata (speaker_names): en10 = Kokoro v1.0 (af_alloy 0, af_aoede 1,
// af_bella 2, af_heart 3, af_kore 5, af_nova 7, af_sarah 9, am_michael 16, bf_emma 21, bf_isabella 22, bm_george 26);
// en / zh = Kokoro v1.1-zh (af_maple 0, af_sol 1, bf_vale 2, zf_001… = 3–57 women, zm_009… = 58–102 men).
export const VOICES = {
  en10: [[3, 'Heart (US, หญิง) — แนะนำ'], [2, 'Bella (US, หญิง)'], [9, 'Sarah (US, หญิง)'], [5, 'Kore (US, หญิง)'], [1, 'Aoede (US, หญิง)'], [7, 'Nova (US, หญิง)'], [21, 'Emma (UK, หญิง)'], [22, 'Isabella (UK, หญิง)'], [16, 'Michael (US, ชาย)'], [26, 'George (UK, ชาย)']],
  en: [[0, 'Maple (US, หญิง)'], [1, 'Sol (US, หญิง)'], [2, 'Vale (UK, หญิง)']],
  // 'zhb' / 'zhm' = downloaded voices (models.rs) — Settings offers to download them
  zhx: [['zhb', 'Baker (หญิง, ชัด แบบผู้ประกาศ)'], ['zhm', 'Melo (หญิง, อ่านคำอังกฤษที่ปนได้)']],
  zh: [[3, 'หญิง 1'], [4, 'หญิง 2'], [5, 'หญิง 3'], [6, 'หญิง 4'], [7, 'หญิง 5'], [50, 'หญิง 6'], [60, 'ชาย 1'], [70, 'ชาย 2']],
};

/* ------------------------------------------------------------ translation */
// Chinese lessons can be explained in Thai, English or both (setting "แปลภาษาจีนเป็น" = S.set.zhTo th | en | both);
// English lessons always go to Thai. A line keeps each translation in its own field: th = Thai, te = English.
export function trTargets(lang) {
  if (lang !== 'zh') return ['th'];
  const m = S.set.zhTo || 'th';
  return m === 'both' ? ['th', 'en'] : m === 'en' ? ['en'] : ['th'];
}
export const trField = (tgt) => (tgt === 'en' ? 'te' : 'th');
/** what to show under a line (both = English first, then Thai) */
export function cueTr(c, lang) {
  if (!c) return '';
  const t = trTargets(lang);
  return (t.length > 1 ? ['en', 'th'] : t).map((x) => c[trField(x)]).filter(Boolean).join('\n');
}
export const cueHasTr = (c, lang) => trTargets(lang).every((t) => c[trField(t)]);
/** label of the translation language(s) for buttons: ไทย / EN / ไทย+EN */
export function trLabel(lang) { const t = trTargets(lang); return t.length > 1 ? T`ไทย+EN` : t[0] === 'en' ? 'EN' : T`ไทย`; }
const TRQ = [];
let trBusy = false;
/** translate a text (queued, one at a time). tgt: th (default) | en */
export function translate(text, src, { front = false, tgt = 'th' } = {}) {
  return new Promise((res) => { (front ? TRQ.unshift : TRQ.push).call(TRQ, { text, src, tgt, res }); pump(); });
}
/** a line translated into every chosen language: { th?, te? } (null when the translator is not ready) */
export async function translateAll(text, src, opts = {}) {
  const out = {};
  for (const t of trTargets(src)) { const r = await translate(text, src, { ...opts, tgt: t }); if (r === null) return null; out[trField(t)] = r; }
  return out;
}
async function pump() {
  if (trBusy) return;
  const job = TRQ.shift();
  if (!job) return;
  trBusy = true;
  let r = native ? await api.invoke('tr:text', { text: job.text, src: job.src, tgt: job.tgt || 'th' }) : { ok: false };
  trBusy = false;
  job.res(r && r.ok ? r.text : null);
  pump();
}
export function clearTranslateQueue(keep) { for (let i = TRQ.length - 1; i >= 0; i--) if (!keep || !keep(TRQ[i])) { TRQ[i].res(null); TRQ.splice(i, 1); } }
export { setWord, wstat };
