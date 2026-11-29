// Offline voice: Kokoro 82M v1.1 (English + Mandarin) through sherpa-onnx's C library (runtime\tts). The model is
// loaded once (~2 s) and kept, so a word then takes ~0.1–0.3 s; every clip is cached as a WAV (cache\tts) and served
// to the page at http://llearn.localhost/tts/<name>.wav.
use crate::util::{self, lock, log};
use serde_json::{json, Value};
use std::ffi::{c_char, CString};
use std::sync::Mutex;

#[repr(C)] struct Vits { model: *const c_char, lexicon: *const c_char, tokens: *const c_char, data_dir: *const c_char, noise_scale: f32, noise_scale_w: f32, length_scale: f32, dict_dir: *const c_char }
#[repr(C)] struct Matcha { acoustic_model: *const c_char, vocoder: *const c_char, lexicon: *const c_char, tokens: *const c_char, data_dir: *const c_char, noise_scale: f32, length_scale: f32, dict_dir: *const c_char }
#[repr(C)] struct Kokoro { model: *const c_char, voices: *const c_char, tokens: *const c_char, data_dir: *const c_char, length_scale: f32, dict_dir: *const c_char, lexicon: *const c_char, lang: *const c_char }
#[repr(C)] struct Kitten { model: *const c_char, voices: *const c_char, tokens: *const c_char, data_dir: *const c_char, length_scale: f32, lexicon: *const c_char }
#[repr(C)] struct Zipvoice { tokens: *const c_char, encoder: *const c_char, decoder: *const c_char, vocoder: *const c_char, data_dir: *const c_char, lexicon: *const c_char, feat_scale: f32, t_shift: f32, target_rms: f32, guidance_scale: f32 }
#[repr(C)] struct Pocket { lm_flow: *const c_char, lm_main: *const c_char, encoder: *const c_char, decoder: *const c_char, text_conditioner: *const c_char, vocab_json: *const c_char, token_scores_json: *const c_char, cache: i32 }
#[repr(C)] struct Supertonic { duration_predictor: *const c_char, text_encoder: *const c_char, vector_estimator: *const c_char, vocoder: *const c_char, tts_json: *const c_char, unicode_indexer: *const c_char, voice_style: *const c_char }
#[repr(C)] struct ModelCfg { vits: Vits, num_threads: i32, debug: i32, provider: *const c_char, matcha: Matcha, kokoro: Kokoro, kitten: Kitten, zipvoice: Zipvoice, pocket: Pocket, supertonic: Supertonic }
#[repr(C)] struct Cfg { model: ModelCfg, rule_fsts: *const c_char, max_num_sentences: i32, rule_fars: *const c_char, silence_scale: f32 }
#[repr(C)] struct Audio { samples: *const f32, n: i32, sample_rate: i32 }

type Create = unsafe extern "C" fn(*const Cfg) -> *const std::ffi::c_void;
type Generate = unsafe extern "C" fn(*const std::ffi::c_void, *const c_char, i32, f32) -> *const Audio;
type Free = unsafe extern "C" fn(*const Audio);
// SherpaOnnxGenerationConfig (c-api.h v2.0.3) — used to hand the English model our own phonemes (g2p.rs)
#[repr(C)] struct GenCfg { silence_scale: f32, speed: f32, sid: i32, reference_audio: *const f32, reference_audio_len: i32, reference_sample_rate: i32,
    reference_text: *const c_char, num_steps: i32, extra: *const c_char, phoneme_codepoints: *const i32, phoneme_codepoints_lens: *const i32,
    phoneme_codepoints_num_sentences: i32, tokens: *const *const c_char, tokens_lens: *const i32, tokens_num_sentences: i32 }
type GenerateCfg = unsafe extern "C" fn(*const std::ffi::c_void, *const c_char, *const GenCfg, *const std::ffi::c_void, *mut std::ffi::c_void) -> *const Audio;

// Two Kokoro models: "zh" = kokoro v1.1-zh (Mandarin, runtime\tts\kokoro) and "en" = kokoro v1.0 (runtime\tts\kokoro-en,
// trained for English — its voices keep a steady pitch; v1.1's three English voices drift low on some words and
// sounded like a man to the user). No kokoro-en folder → English falls back to v1.1 (sid 0–2).
type Destroy = unsafe extern "C" fn(*const std::ffi::c_void);
struct Libs { _libs: Vec<libloading::Library>, create: Create, gen: Generate, free: Free, gen_cfg: Option<GenerateCfg>, destroy: Option<Destroy> }
struct Engine { tts: usize, gen: Generate, free: Free, gen_cfg: Option<GenerateCfg> }
unsafe impl Send for Engine {}
unsafe impl Send for Libs {}
static LIBS: Mutex<Option<Libs>> = Mutex::new(None);
static ENG: Mutex<Vec<(String, Engine)>> = Mutex::new(Vec::new());
// models that failed to load (not tried again this run)
static FAILED: Mutex<Vec<String>> = Mutex::new(Vec::new());
fn failed(model: &str) -> bool { lock(&FAILED).iter().any(|m| m == model) }

// More Chinese women's voices, downloaded on request (models.rs "zhb" / "zhm"): "zhb" = Matcha Baker (+ vocos vocoder in
// runtime\models), "zhm" = MeloTTS zh_en (VITS). Both read Chinese text through their own lexicon — no phonemes from us.
fn dir_of(model: &str) -> std::path::PathBuf {
    if let Some(m) = crate::models::get(model).filter(|m| m.kind == "voice") { return crate::models::unpacked(m); }
    util::runtime().join("tts").join(if model == "en" { "kokoro-en" } else { "kokoro" })
}
/// the English model is there (and did not fail to load)
pub fn has_en() -> bool { dir_of("en").join("model.onnx").exists() && dir_of("en").join("voices.bin").exists() && !failed("en") }
/// a downloaded Chinese voice is ready to use
pub fn has_voice(model: &str) -> bool { crate::models::get(model).map_or(false, crate::models::have) && !failed(model) }
/// forget a voice (it is being deleted)
pub fn unload(model: &str) {
    let mut g = lock(&ENG);
    if let Some(i) = g.iter().position(|(m, _)| m == model) {
        let (_, e) = g.remove(i);
        if let Some(d) = lock(&LIBS).as_ref().and_then(|l| l.destroy) { unsafe { d(e.tts as *const _) } }
    }
}

fn libs() -> Option<(Create, Generate, Free, Option<GenerateCfg>)> {
    let mut g = lock(&LIBS);
    if g.is_none() {
        let d = util::runtime().join("tts");
        unsafe {
            // load the onnxruntime next to it first, by full path, so Windows never picks another copy
            let ort = libloading::Library::new(d.join("onnxruntime.dll")).map_err(|e| log(&format!("tts: onnxruntime {e}"))).ok()?;
            let lib = libloading::Library::new(d.join("sherpa-onnx-c-api.dll")).map_err(|e| log(&format!("tts: sherpa {e}"))).ok()?;
            let create: Create = *lib.get(b"SherpaOnnxCreateOfflineTts\0").ok()?;
            let gen: Generate = *lib.get(b"SherpaOnnxOfflineTtsGenerate\0").ok()?;
            let free: Free = *lib.get(b"SherpaOnnxDestroyOfflineTtsGeneratedAudio\0").ok()?;
            let gen_cfg: Option<GenerateCfg> = lib.get::<GenerateCfg>(b"SherpaOnnxOfflineTtsGenerateWithConfig\0").ok().map(|f| *f);
            let destroy: Option<Destroy> = lib.get::<Destroy>(b"SherpaOnnxDestroyOfflineTts\0").ok().map(|f| *f);
            *g = Some(Libs { _libs: vec![lib, ort], create, gen, free, gen_cfg, destroy });
        }
    }
    g.as_ref().map(|l| (l.create, l.gen, l.free, l.gen_cfg))
}

fn open(model: &str) -> Option<Engine> {
    let k = dir_of(model);
    if model == "zhb" || model == "zhm" { return open_extra(model, &k); }
    if !k.join("model.onnx").exists() { log(&format!("tts: no model {model}")); return None; }
    let (create, gen, free, gen_cfg) = libs()?;
    let t0 = std::time::Instant::now();
    unsafe {
        let s = |p: std::path::PathBuf| CString::new(p.to_string_lossy().as_bytes()).unwrap_or_default();
        let m = s(k.join("model.onnx")); let voices = s(k.join("voices.bin")); let tokens = s(k.join("tokens.txt"));
        let data = s(k.join("espeak-ng-data")); let dict = s(k.join("dict"));
        let en = model == "en";
        // English model: English lexicon + espeak only (no Chinese front end, no Chinese number rules)
        let lex = if en { s(k.join("lexicon-us-en.txt")) } else { CString::new(format!("{},{}", k.join("lexicon-us-en.txt").display(), k.join("lexicon-zh.txt").display())).unwrap_or_default() };
        let fsts = if en { CString::new("").unwrap() } else { CString::new(format!("{},{},{}", k.join("phone-zh.fst").display(), k.join("date-zh.fst").display(), k.join("number-zh.fst").display())).unwrap_or_default() };
        let lang = CString::new(if en { "en-us" } else { "" }).unwrap();
        let cpu = CString::new("cpu").unwrap();
        let empty = CString::new("").unwrap();
        let mut c: Cfg = std::mem::zeroed();
        c.model.kokoro = Kokoro { model: m.as_ptr(), voices: voices.as_ptr(), tokens: tokens.as_ptr(), data_dir: data.as_ptr(), length_scale: 1.0,
            dict_dir: if en { empty.as_ptr() } else { dict.as_ptr() }, lexicon: lex.as_ptr(), lang: lang.as_ptr() };
        c.model.num_threads = std::thread::available_parallelism().map(|n| n.get() as i32 / 2).unwrap_or(4).clamp(2, 6); // half the logical cores (≈ physical): a 130-letter sentence ~2 s
        c.model.provider = cpu.as_ptr();
        c.rule_fsts = fsts.as_ptr();
        c.max_num_sentences = 1;
        c.silence_scale = 0.2;
        let tts = create(&c);
        if tts.is_null() { log(&format!("tts: create failed ({model})")); return None; }
        log(&format!("tts: {model} ready in {} ms", t0.elapsed().as_millis()));
        Some(Engine { tts: tts as usize, gen, free, gen_cfg })
    }
}
/// Matcha Baker / MeloTTS (Chinese, their own lexicon + jieba dict + number / date rules)
fn open_extra(model: &str, k: &std::path::Path) -> Option<Engine> {
    if !crate::models::get(model).map_or(false, crate::models::have) { log(&format!("tts: voice {model} not downloaded")); return None; }
    let (create, gen, free, gen_cfg) = libs()?;
    let t0 = std::time::Instant::now();
    unsafe {
        let s = |p: std::path::PathBuf| CString::new(p.to_string_lossy().as_bytes()).unwrap_or_default();
        let lex = s(k.join("lexicon.txt")); let tokens = s(k.join("tokens.txt")); let dict = s(k.join("dict"));
        let mut fl = vec!["phone.fst", "date.fst", "number.fst"];
        if model == "zhm" { fl.push("new_heteronym.fst"); }
        let fsts = CString::new(fl.iter().map(|f| k.join(f).display().to_string()).collect::<Vec<_>>().join(",")).unwrap_or_default();
        let cpu = CString::new("cpu").unwrap();
        let empty = CString::new("").unwrap();
        let m_matcha = s(k.join("model-steps-3.onnx"));
        let voc = s(crate::models::get("voc22").map(crate::models::path).unwrap_or_default());
        let m_vits = s(k.join("model.onnx"));
        let mut c: Cfg = std::mem::zeroed();
        if model == "zhb" {
            c.model.matcha = Matcha { acoustic_model: m_matcha.as_ptr(), vocoder: voc.as_ptr(), lexicon: lex.as_ptr(), tokens: tokens.as_ptr(), data_dir: empty.as_ptr(), noise_scale: 0.667, length_scale: 1.0, dict_dir: empty.as_ptr() };
        } else {
            c.model.vits = Vits { model: m_vits.as_ptr(), lexicon: lex.as_ptr(), tokens: tokens.as_ptr(), data_dir: empty.as_ptr(), noise_scale: 0.667, noise_scale_w: 0.8, length_scale: 1.0, dict_dir: dict.as_ptr() };
        }
        c.model.num_threads = std::thread::available_parallelism().map(|n| n.get() as i32 / 2).unwrap_or(4).clamp(2, 6);
        c.model.provider = cpu.as_ptr();
        c.rule_fsts = fsts.as_ptr();
        c.max_num_sentences = 1;
        c.silence_scale = 0.2;
        let tts = create(&c);
        if tts.is_null() { log(&format!("tts: create failed ({model})")); return None; }
        log(&format!("tts: {model} ready in {} ms", t0.elapsed().as_millis()));
        Some(Engine { tts: tts as usize, gen, free, gen_cfg })
    }
}
pub fn warm() { std::thread::spawn(|| { if has_en() { let _ = with("en", |_| ()); } let _ = with("zh", |_| ()); }); }
fn with<R>(model: &str, f: impl FnOnce(&Engine) -> R) -> Option<R> {
    if failed(model) { return None; }
    let mut g = lock(&ENG);
    if !g.iter().any(|(m, _)| m == model) {
        match open(model) { Some(e) => g.push((model.to_string(), e)), None => { lock(&FAILED).push(model.to_string()); return None; } }
    }
    g.iter().find(|(m, _)| m == model).map(|(_, e)| f(e))
}

fn wav(samples: &[f32], rate: u32) -> Vec<u8> {
    let mut b = Vec::with_capacity(44 + samples.len() * 2);
    let data = (samples.len() * 2) as u32;
    b.extend_from_slice(b"RIFF"); b.extend_from_slice(&(36 + data).to_le_bytes()); b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes()); b.extend_from_slice(&1u16.to_le_bytes()); b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&rate.to_le_bytes()); b.extend_from_slice(&(rate * 2).to_le_bytes()); b.extend_from_slice(&2u16.to_le_bytes()); b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data"); b.extend_from_slice(&data.to_le_bytes());
    for s in samples { b.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()); }
    b
}

fn wav_ms(f: &std::path::Path) -> u64 {
    // 16-bit mono: bytes after the 44-byte header / 2 / rate
    let len = std::fs::metadata(f).map(|m| m.len()).unwrap_or(0);
    let rate = std::fs::read(f).ok().filter(|b| b.len() >= 28).map(|b| u32::from_le_bytes([b[24], b[25], b[26], b[27]])).unwrap_or(24000).max(1);
    len.saturating_sub(44) / 2 * 1000 / rate as u64
}
/// {text, sid, speed} → {ok, url}
pub fn say(a: &Value) -> Value {
    let text = a["text"].as_str().unwrap_or("").trim().chars().take(600).collect::<String>();
    if text.is_empty() { return json!({ "ok": false }); }
    let sid = a["sid"].as_i64().unwrap_or(0) as i32;
    let speed = a["speed"].as_f64().unwrap_or(1.0).clamp(0.5, 1.6) as f32;
    // "en" = the English model when it is installed (else v1.1 with its own English voices, sid 0–2)
    let want_en = a["model"].as_str() == Some("en");
    // a downloaded Chinese voice (Baker / Melo); not there (deleted, failed) → the Kokoro Chinese voice
    let want = a["model"].as_str().unwrap_or("");
    let model = if want_en && has_en() { "en" } else if (want == "zhb" || want == "zhm") && has_voice(want) { want } else { "zh" };
    let sid = if model == "zhb" || model == "zhm" { 0 } else if want == "zhb" || want == "zhm" { a["sidk"].as_i64().unwrap_or(3) as i32 } else { sid };
    let sid = if model == "zh" && want_en { a["sid11"].as_i64().unwrap_or(0).clamp(0, 2) as i32 } else { sid };
    // English model: our own phonemes (every word pronounced), + word weights for the reading karaoke
    let ph = if model == "en" && crate::g2p::ready() { Some(crate::g2p::phonemize(&text)) } else { None };
    if let (Some(o), true) = (&ph, std::env::var("PRISM_G2PLOG").is_ok()) { log(&format!("g2p {:?} -> {:?}", text, o.sentences)); }
    let marks: Vec<Value> = ph.as_ref().map(|o| o.marks.iter().map(|(a, b, w)| json!([a, b, (w * 10.0).round() / 10.0])).collect()).unwrap_or_default();
    let name = util::hash(&format!("{}|{sid}|{speed:.2}|{text}", match model { "en" => "k10p", "zhb" => "mbaker", "zhm" => "melo", _ => "k11" }));
    let dir = util::cache_dir().join("tts");
    let f = dir.join(format!("{name}.wav"));
    let url = format!("http://llearn.localhost/tts/{name}.wav");
    if f.exists() { return json!({ "ok": true, "url": url, "cached": true, "model": model, "ms": wav_ms(&f), "marks": marks }); }
    let t0 = std::time::Instant::now();
    let Ok(ct) = CString::new(text.clone()) else { return json!({ "ok": false }) };
    let r = with(model, |e| unsafe {
        let a = match (&ph, e.gen_cfg) {
            (Some(o), Some(gc)) if !o.sentences.is_empty() => {
                let mut cps: Vec<i32> = vec![]; let mut lens: Vec<i32> = vec![];
                for snt in &o.sentences { let v: Vec<i32> = snt.chars().map(|c| c as i32).collect(); lens.push(v.len() as i32); cps.extend(v); }
                let mut c: GenCfg = std::mem::zeroed();
                c.silence_scale = 0.2; c.speed = speed; c.sid = sid;
                c.phoneme_codepoints = cps.as_ptr(); c.phoneme_codepoints_lens = lens.as_ptr(); c.phoneme_codepoints_num_sentences = lens.len() as i32;
                gc(e.tts as *const _, ct.as_ptr(), &c, std::ptr::null(), std::ptr::null_mut())
            }
            (Some(o), _) if o.sentences.is_empty() => std::ptr::null(), // nothing to say (only symbols)
            _ => (e.gen)(e.tts as *const _, ct.as_ptr(), sid, speed),
        };
        if a.is_null() { return None; }
        let au = &*a;
        let s = std::slice::from_raw_parts(au.samples, au.n.max(0) as usize).to_vec();
        let rate = au.sample_rate as u32;
        (e.free)(a);
        Some((s, rate))
    }).flatten();
    match r {
        Some((s, rate)) if !s.is_empty() => {
            let _ = std::fs::create_dir_all(&dir);
            let ok = std::fs::write(&f, wav(&s, rate)).is_ok();
            log(&format!("tts: {} chars {model} sid={sid} in {} ms", text.chars().count(), t0.elapsed().as_millis()));
            json!({ "ok": ok, "url": url, "model": model, "ms": (s.len() as u64 * 1000) / rate.max(1) as u64, "marks": marks })
        }
        _ => {
            log(&format!("tts: FAILED {model} sid={sid} text={:?}", text.chars().take(60).collect::<String>()));
            json!({ "ok": false, "reason": if failed(model) { "noengine" } else { "fail" } })
        }
    }
}
