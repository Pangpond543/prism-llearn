// "Ask AI" about the language: Qwen3.5 (models.rs, kind "chat") in its own llama-server, answers streamed to the page
// token by token (events ai:tok / ai:done / ai:state). Thinking mode is off (-rea off) — it would make every answer
// many times slower. On cards where the translator and the chat model do not fit together (8 GB), the two take turns:
// asking unloads the translator, translating unloads the chat model (tr.rs). Unloaded after IDLE without questions.
use crate::models;
use crate::util::{self, lock, log};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Srv { child: Child, port: u16, gpu: bool, model: &'static str }
static SRV: Mutex<Option<Srv>> = Mutex::new(None);
static GEN: Mutex<()> = Mutex::new(()); // one answer at a time
static STATE: Mutex<&'static str> = Mutex::new("off"); // off | loading | ready | fail
static LAST: Mutex<Option<Instant>> = Mutex::new(None);
static NO_GPU: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicU64 = AtomicU64::new(0); // id of the answer to stop
const IDLE: Duration = Duration::from_secs(10 * 60);
const CTX: u32 = 8192;

type Emit = Box<dyn Fn(&str, Value) + Send + Sync>;
static EMIT: std::sync::OnceLock<Emit> = std::sync::OnceLock::new();
pub fn init(e: Emit) { let _ = EMIT.set(e); }
fn emit(ev: &str, v: Value) { if let Some(e) = EMIT.get() { e(ev, v); } }
fn set_state(s: &'static str) { *lock(&STATE) = s; emit("ai:state", json!({ "state": s })); }

fn cur() -> &'static models::Model { models::get(&models::chosen("chat")).unwrap_or_else(|| models::LIST.iter().find(|m| m.kind == "chat").unwrap()) }

pub fn state() -> Value {
    let m = cur();
    let d = models::state(m);
    let s = if !models::have(m) { match d["st"].as_str().unwrap_or("none") { "downloading" => "downloading", "dlfail" => "dlfail", _ => "nomodel" } } else { *lock(&STATE) };
    json!({ "state": s, "model": m.id, "f": d["f"], "error": d["error"], "size": m.size, "gpu": lock(&SRV).as_ref().map(|s| s.gpu), "swap": !models::both_fit() })
}

fn start() -> Option<u16> {
    let m = cur();
    if !models::have(m) { return None; }
    {
        let mut g = lock(&SRV);
        if let Some(s) = g.as_mut() {
            if s.child.try_wait().ok().flatten().is_none() && s.model == m.id { return Some(s.port); }
            let _ = s.child.kill(); let _ = s.child.wait();
            *g = None;
        }
    }
    // (the translator was asked to make room before GEN was locked — see ask / warm; never here: lock order BUSY → GEN)
    let dir = util::runtime().join("llama");
    let port = util::free_port();
    let gpu = !NO_GPU.load(Ordering::Relaxed);
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8).to_string();
    let mut c = util::hidden(&dir.join("llama-server.exe"));
    c.current_dir(&dir).arg("-m").arg(models::path(m))
        .args(["--host", "127.0.0.1", "--port", &port.to_string(), "-c", &CTX.to_string(), "-np", "1", "-t", &threads, "--no-webui", "-rea", "off"])
        .args(if gpu { vec!["-fit", "on", "-fitt", "512"] } else { vec!["-ngl", "0"] })
        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    match c.spawn() {
        Ok(child) => {
            util::kill_with_us(&child);
            log(&format!("chat: llama-server pid={} port={port} gpu={gpu} model={}", child.id(), m.file));
            *lock(&SRV) = Some(Srv { child, port, gpu, model: m.id });
            set_state("loading");
            Some(port)
        }
        Err(e) => { log(&format!("chat: spawn failed {e}")); set_state("fail"); None }
    }
}
fn alive() -> bool { lock(&SRV).as_mut().map_or(false, |s| s.child.try_wait().ok().flatten().is_none()) }
fn wait_ready(port: u16) -> bool {
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(180) {
        if let Ok(b) = util::local_post(port, "/completion", r#"{"prompt":"hi","n_predict":1}"#, Duration::from_secs(30)) {
            if b.contains("content") { set_state("ready"); log(&format!("chat: ready in {} ms", t0.elapsed().as_millis())); return true; }
        }
        if !alive() { return false; }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}
fn ready_port() -> Option<u16> {
    let p = start()?;
    if *lock(&STATE) == "ready" { return Some(p); }
    if wait_ready(p) { return Some(p); }
    // the card could not load it (driver / memory) → once more on the CPU
    if NO_GPU.swap(true, Ordering::Relaxed) { set_state("fail"); return None; }
    log("chat: GPU server failed — trying the CPU");
    stop();
    let p = start()?;
    if wait_ready(p) { Some(p) } else { set_state("fail"); None }
}
pub fn stop() {
    if let Some(mut s) = lock(&SRV).take() { let _ = s.child.kill(); let _ = s.child.wait(); log("chat: server stopped"); }
    set_state("off");
}
/// The translator needs the card: wait for the answer being written, then unload.
pub fn release_gpu() { let _g = lock(&GEN); if lock(&SRV).is_some() { log("chat: unloaded to make room for the translator"); stop(); } }
/// The user picked another chat model.
pub fn switch() { let _g = lock(&GEN); stop(); NO_GPU.store(false, Ordering::Relaxed); }
pub fn warm() { std::thread::spawn(|| { if !models::have(cur()) { return; } if !models::both_fit() && !alive() { crate::tr::release_gpu(); } let _g = lock(&GEN); let _ = ready_port(); }); }
pub fn idle_watch() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(30));
        if lock(&LAST).map_or(false, |t| t.elapsed() > IDLE) && lock(&SRV).is_some() {
            if let Ok(_g) = GEN.try_lock() { stop(); *lock(&LAST) = None; }
        }
    });
}
pub fn cancel(id: u64) { CANCEL.store(id, Ordering::Relaxed); }

/// {id, messages:[{role, content}], tools?, max?} → answer streamed as ai:tok {id, t}, then ai:done {id, ok, reason?, ms, calls?}
/// With tools (OpenAI format) the model may ask the page to run some instead of answering: the streamed pieces of each
/// call are joined here and handed over as calls:[{id, name, args}] (the page runs them and asks again — ai.js).
pub fn ask(a: &Value) -> Value {
    let id = a["id"].as_u64().unwrap_or(0);
    let Some(msgs) = a["messages"].as_array().cloned() else { return json!({ "ok": false, "reason": "bad" }) };
    if !models::have(cur()) { return json!({ "ok": false, "reason": "nomodel" }); }
    let max = a["max"].as_u64().unwrap_or(900).clamp(16, 2048);
    let tools = a["tools"].as_array().filter(|t| !t.is_empty()).cloned();
    std::thread::spawn(move || {
        *lock(&LAST) = Some(Instant::now());
        // make room first (waits for a line being translated) — before GEN, so the lock order is always BUSY → GEN
        if !models::both_fit() && !alive() { crate::tr::release_gpu(); }
        let _g = lock(&GEN);
        let t0 = Instant::now();
        if CANCEL.load(Ordering::Relaxed) == id { emit("ai:done", json!({ "id": id, "ok": false, "reason": "cancel" })); return; }
        let Some(port) = ready_port() else { emit("ai:done", json!({ "id": id, "ok": false, "reason": "fail" })); return; };
        let mut body = json!({ "messages": msgs, "stream": true, "max_tokens": max, "temperature": 0.6, "top_p": 0.9, "top_k": 20, "repeat_penalty": 1.05,
            "cache_prompt": true, "chat_template_kwargs": { "enable_thinking": false } });
        if let Some(t) = &tools { body["tools"] = Value::Array(t.clone()); body["temperature"] = json!(0.3); }
        let body = body.to_string();
        let mut n = 0usize;
        let mut calls: Vec<(String, String, String)> = Vec::new(); // (id, name, arguments) by index
        let r = stream(port, "/v1/chat/completions", &body, |data| {
            if data.trim() == "[DONE]" { return false; }
            if let Ok(v) = serde_json::from_str::<Value>(data) {
                let d = &v["choices"][0]["delta"];
                if let Some(t) = d["content"].as_str() { if !t.is_empty() { n += 1; emit("ai:tok", json!({ "id": id, "t": t })); } }
                for c in d["tool_calls"].as_array().into_iter().flatten() {
                    let i = c["index"].as_u64().unwrap_or(0).min(7) as usize;
                    while calls.len() <= i { calls.push(Default::default()); }
                    if let Some(x) = c["id"].as_str() { calls[i].0 = x.to_string(); }
                    if let Some(x) = c["function"]["name"].as_str() { calls[i].1.push_str(x); }
                    if let Some(x) = c["function"]["arguments"].as_str() { calls[i].2.push_str(x); }
                }
            }
            CANCEL.load(Ordering::Relaxed) != id
        });
        *lock(&LAST) = Some(Instant::now());
        let ms = t0.elapsed().as_millis() as u64;
        match r {
            Ok(_) => {
                let calls: Vec<Value> = calls.into_iter().filter(|c| !c.1.is_empty()).map(|(i, nm, ar)| json!({ "id": i, "name": nm, "args": ar })).collect();
                log(&format!("chat: answer {n} pieces{} in {ms} ms", if calls.is_empty() { String::new() } else { format!(" + {} tool call(s)", calls.len()) }));
                emit("ai:done", json!({ "id": id, "ok": true, "ms": ms, "cancel": CANCEL.load(Ordering::Relaxed) == id, "calls": calls }))
            }
            Err(e) => { log(&format!("chat: request failed: {e}")); emit("ai:done", json!({ "id": id, "ok": false, "reason": "fail" })) }
        }
    });
    json!({ "ok": true })
}

/// POST to the local server and hand every server-sent-event `data:` payload to `on` (false = stop reading).
/// Decodes chunked transfer encoding as it arrives (a chunk boundary can fall inside a data line).
fn stream(port: u16, path: &str, body: &str, mut on: impl FnMut(&str) -> bool) -> Result<(), String> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(800)).map_err(|e| e.to_string())?;
    let _ = s.set_read_timeout(Some(Duration::from_secs(120)));
    let req = format!("POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nAccept: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw: Vec<u8> = Vec::new(); // bytes not yet decoded
    let mut text: Vec<u8> = Vec::new(); // decoded body not yet split into lines
    let mut head: Option<bool> = None; // Some(chunked)
    let mut buf = [0u8; 8192];
    loop {
        let n = s.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        raw.extend_from_slice(&buf[..n]);
        if head.is_none() {
            let Some(p) = raw.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
            let h = String::from_utf8_lossy(&raw[..p]).to_lowercase();
            if !h.starts_with("http/1.1 200") && !h.starts_with("http/1.0 200") { return Err(h.lines().next().unwrap_or("").to_string()); }
            head = Some(h.contains("transfer-encoding: chunked"));
            raw.drain(..p + 4);
        }
        if head == Some(true) {
            loop {
                let Some(p) = raw.windows(2).position(|w| w == b"\r\n") else { break };
                let len = usize::from_str_radix(String::from_utf8_lossy(&raw[..p]).trim(), 16).unwrap_or(0);
                if len == 0 { raw.clear(); break; }
                if raw.len() < p + 2 + len + 2 { break; }
                text.extend_from_slice(&raw[p + 2..p + 2 + len]);
                raw.drain(..p + 2 + len + 2);
            }
        } else { text.append(&mut raw); }
        while let Some(p) = text.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = text.drain(..=p).collect();
            let line = String::from_utf8_lossy(&line);
            if let Some(d) = line.trim_end().strip_prefix("data: ") { if !on(d) { return Ok(()); } }
        }
    }
    Ok(())
}
