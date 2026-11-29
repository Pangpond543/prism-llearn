// Offline sentence translation: TranslateGemma 4B or 12B (models.rs, runtime\models\*.gguf) in llama.cpp's llama-server (Vulkan → the
// graphics card; CPU if the card can't). The server starts on first use, stays warm while the user is learning and is
// unloaded after IDLE of no work. Every result is cached on disk (cache\tr\*.txt) so a line is translated only once.
use crate::util::{self, lock, log};
use serde_json::{json, Value};
use std::process::Child;
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Srv { child: Child, port: u16, gpu: bool }
static SRV: Mutex<Option<Srv>> = Mutex::new(None);
static LAST: Mutex<Option<Instant>> = Mutex::new(None);
static BUSY: Mutex<()> = Mutex::new(()); // one translation at a time — the queue lives in the page
static STATE: Mutex<&'static str> = Mutex::new("off"); // off | loading | ready | fail | nomodel
static NO_GPU: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
// Prism Shot's server we are using instead of our own (port, gpu) — see llama_share.rs
static BORROW: Mutex<Option<(u16, bool)>> = Mutex::new(None);
static NO_BORROW: Mutex<Option<Instant>> = Mutex::new(None);
use crate::llama_share as share;
use crate::models;
fn share_on() -> bool { std::env::var("PRISM_NOSHARE").is_err() }
const IDLE: Duration = Duration::from_secs(15 * 60);

/// The chosen translator (models.rs), when it is on disk.
fn model() -> Option<std::path::PathBuf> {
    let m = models::get(&models::chosen("tr"))?;
    models::have(m).then(|| models::path(m))
}
fn cur() -> &'static models::Model { models::get(&models::chosen("tr")).unwrap_or(&models::LIST[0]) }
/* --------------------------------------------------------- model download */
// No translator ships in the GitHub download (2 GB per-file limit, and updates stay small): the first time, the user
// presses "download" on Home and it comes from Hugging Face (free). Downloads live in models.rs (also used by the chat).
pub fn download() -> Value { models::download(cur().id) }

pub fn state() -> Value {
    let s = *lock(&STATE);
    let m = cur();
    if model().is_none() {
        let d = models::state(m);
        let st = match d["st"].as_str().unwrap_or("none") { "downloading" => "downloading", "dlfail" => "dlfail", _ => "nomodel" };
        return json!({ "state": st, "f": d["f"], "error": d["error"], "size": m.size, "model": m.id });
    }
    json!({ "state": s, "gpu": lock(&SRV).as_ref().map(|s| s.gpu).or_else(|| lock(&BORROW).map(|b| b.1)), "borrowed": lock(&BORROW).is_some(), "model": m.id })
}
/// The user picked another translator: stop the running one so the next line uses the new model.
pub fn switch() { let _b = lock(&BUSY); stop(); NO_GPU.store(false, std::sync::atomic::Ordering::Relaxed); }
/// The chat model needs the graphics card: wait for the line being translated, then unload the translator.
pub fn release_gpu() { let _b = lock(&BUSY); if lock(&SRV).is_some() { log("tr: unloaded to make room for the chat model"); stop(); } }

fn start() -> Option<u16> {
    // one model on the card at a time when both do not fit (8 GB cards): the chat model makes room (before SRV is
    // locked — tr_state reads it from the page and must never wait for a chat answer)
    if lock(&SRV).is_none() && model().is_some() && !models::both_fit() { crate::chat::release_gpu(); }
    let mut g = lock(&SRV);
    if let Some(s) = g.as_mut() {
        if s.child.try_wait().ok().flatten().is_none() { return Some(s.port); }
        log("tr: server had exited");
        *g = None;
    }
    let Some(m) = model() else { *lock(&STATE) = "nomodel"; return None };
    // Prism Shot already has the model loaded → use its server (one model in the graphics card, no reload)
    if share_on() && lock(&NO_BORROW).map_or(true, |t| Instant::now() > t) {
        if let Some((p, gpu)) = share::borrow("llearn", &m) {
            if lock(&BORROW).map(|b| b.0) != Some(p) { log(&format!("tr: using Prism Shot's translator (port {p})")); }
            *lock(&BORROW) = Some((p, gpu));
            *lock(&STATE) = "ready";
            return Some(p);
        }
    }
    *lock(&BORROW) = None;
    let dir = util::runtime().join("llama");
    let port = util::free_port();
    let gpu = !NO_GPU.load(std::sync::atomic::Ordering::Relaxed);
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8).to_string();
    let mut c = util::hidden(&dir.join("llama-server.exe"));
    c.current_dir(&dir).arg("-m").arg(&m)
        .args(["--host", "127.0.0.1", "--port", &port.to_string(), "-c", &share::CTX.to_string(), "-np", "1", "-t", &threads, "--no-webui"])
        // the small 4B model always fits; bigger ones let llama.cpp keep on the card what fits (-fit) and run the rest on the CPU
        .args(if !gpu { vec!["-ngl", "0"] } else if cur().id == "tr4" { vec!["-ngl", "99"] } else { vec!["-fit", "on", "-fitt", "512"] })
        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    match c.spawn() {
        Ok(child) => {
            util::kill_with_us(&child);
            log(&format!("tr: llama-server pid={} port={port} gpu={gpu} model={}", child.id(), m.display()));
            share::publish("llearn", child.id(), port, &m, gpu);
            *g = Some(Srv { child, port, gpu });
            *lock(&STATE) = "loading";
            Some(port)
        }
        Err(e) => { log(&format!("tr: spawn failed {e}")); *lock(&STATE) = "fail"; None }
    }
}
fn wait_ready(port: u16) -> bool {
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(90) {
        if let Ok(b) = util::local_post(port, "/completion", r#"{"prompt":"hi","n_predict":1}"#, Duration::from_secs(30)) {
            if b.contains("content") { *lock(&STATE) = "ready"; log(&format!("tr: ready in {} ms", t0.elapsed().as_millis())); return true; }
        }
        // server died (card driver problem…) → try once more on the CPU
        if lock(&SRV).as_mut().map_or(true, |s| s.child.try_wait().ok().flatten().is_some()) { return false; }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}
/// Start the server in the background (the page calls this when a lesson opens, so the first line is quick).
pub fn warm() {
    std::thread::spawn(|| {
        let _b = lock(&BUSY);
        if let Some(p) = start() {
            if !wait_ready(p) { restart_cpu(); }
        }
    });
}
fn restart_cpu() {
    if NO_GPU.swap(true, std::sync::atomic::Ordering::Relaxed) { *lock(&STATE) = "fail"; return; }
    log("tr: GPU server failed — trying the CPU");
    stop();
    if let Some(p) = start() { if !wait_ready(p) { *lock(&STATE) = "fail"; } }
}
pub fn stop() {
    if let Some(mut s) = lock(&SRV).take() { share::unpublish(s.child.id()); let _ = s.child.kill(); let _ = s.child.wait(); log("tr: server stopped"); }
    *lock(&BORROW) = None;
    *lock(&STATE) = "off";
}
pub fn idle_watch() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(30));
        // idle = we did not use it, and Prism Shot (borrowing it) did not either
        let idle = lock(&LAST).map_or(false, |t| t.elapsed() > IDLE) && !share::used_within(IDLE);
        if idle && lock(&SRV).is_some() { if let Ok(_b) = BUSY.try_lock() { stop(); *lock(&LAST) = None; } }
    });
}

const NAMES: [(&str, &str); 4] = [("en", "English"), ("zh", "Chinese"), ("th", "Thai"), ("zh-Hant", "Chinese")];
fn name(code: &str) -> &'static str { NAMES.iter().find(|(c, _)| *c == code).map(|(_, n)| *n).unwrap_or("English") }

/// {text, src: en|zh, tgt: th} → {ok, text, cached, ms}
pub fn translate(a: &Value) -> Value {
    let text = a["text"].as_str().unwrap_or("").trim().to_string();
    let src = a["src"].as_str().unwrap_or("en");
    let tgt = a["tgt"].as_str().unwrap_or("th");
    if text.is_empty() { return json!({ "ok": true, "text": "" }); }
    if text.chars().count() > 1500 { return json!({ "ok": false, "reason": "long" }); }
    // "tg4" = the 4B model (same key as Prism Shot, which reads our cache); each other model has its own cache
    let key = util::hash(&format!("{}|{src}|{tgt}|{text}", match cur().id { "tr4" => "tg4", "tr12s" => "tg12s", _ => "tg12" }));
    let cdir = util::cache_dir().join("tr");
    let cf = cdir.join(format!("{key}.txt"));
    if let Ok(s) = std::fs::read_to_string(&cf) { return json!({ "ok": true, "text": s, "cached": true }); }
    // Prism Shot translated this exact text already
    if share_on() && cur().id == "tr4" { if let Some(s) = share::other_cache("com.prism.shot", &key) { let _ = std::fs::create_dir_all(&cdir); let _ = std::fs::write(&cf, &s); return json!({ "ok": true, "text": s, "cached": true }); } }
    *lock(&LAST) = Some(Instant::now());
    let _b = lock(&BUSY);
    let t0 = Instant::now();
    let Some(mut port) = start() else { return json!({ "ok": false, "reason": *lock(&STATE) }) };
    if *lock(&STATE) != "ready" && !wait_ready(port) {
        restart_cpu();
        match lock(&SRV).as_ref() { Some(s) if *lock(&STATE) == "ready" => port = s.port, _ => return json!({ "ok": false, "reason": "fail" }) }
    }
    let (s, t) = (name(src), name(tgt));
    // TranslateGemma's own prompt (from its chat template), sent raw so the language pair is exact
    let prompt = format!("<start_of_turn>user\nYou are a professional {s} ({src}) to {t} ({tgt}) translator. Your goal is to accurately convey the meaning and nuances of the original {s} text while adhering to {t} grammar, vocabulary, and cultural sensitivities.\nProduce only the {t} translation, without any additional explanations or commentary. Please translate the following {s} text into {t}:\n\n\n{text}<end_of_turn>\n<start_of_turn>model\n");
    let n = (text.chars().count() * 4).clamp(48, 1024);
    let body = json!({ "prompt": prompt, "n_predict": n, "temperature": 0, "cache_prompt": true, "stop": ["<end_of_turn>"] }).to_string();
    let r = util::local_post(port, "/completion", &body, Duration::from_secs(60));
    *lock(&LAST) = Some(Instant::now());
    if lock(&BORROW).map_or(false, |b| b.0 == port) {
        share::touch();
        if r.is_err() {
            // Prism Shot closed (its server went with it) → start our own and try once more
            log("tr: Prism Shot's translator went away — starting our own");
            *lock(&BORROW) = None;
            *lock(&NO_BORROW) = Some(Instant::now() + Duration::from_secs(120));
            *lock(&STATE) = "off";
            drop(_b);
            return translate(a);
        }
    }
    match r.ok().and_then(|b| serde_json::from_str::<Value>(&b).ok()) {
        Some(v) => {
            let out = tidy(v["content"].as_str().unwrap_or("").trim(), tgt);
            if !out.is_empty() { let _ = std::fs::create_dir_all(&cdir); let _ = std::fs::write(&cf, &out); }
            json!({ "ok": true, "text": out, "ms": t0.elapsed().as_millis() as u64 })
        }
        None => { log("tr: request failed"); json!({ "ok": false, "reason": "fail" }) }
    }
}

/// 12B leftovers (tested 2026-11-29): a Chinese full stop at the end of a Thai / English line, and "ครับ/ค่ะ" written
/// as both polite endings at once.
fn tidy(s: &str, tgt: &str) -> String {
    let mut t = s.to_string();
    for both in ["(ครับ/ค่ะ)", "(ค่ะ/ครับ)", "ครับ/ค่ะ", "ค่ะ/ครับ"] { t = t.replace(both, ""); }
    if tgt != "zh" && tgt != "zh-Hant" {
        t = t.lines().map(|l| l.trim_end().trim_end_matches('。').trim_end().to_string()).collect::<Vec<_>>().join("\n");
    }
    t.trim().to_string()
}
