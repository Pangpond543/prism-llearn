// AI models the user can pick (translator + "ask AI" chat), how well this PC can run each one, and their downloads.
// Models live in runtime\models; none ships in the release (GitHub's 2 GB per-file limit) — each one is downloaded
// from Hugging Face (free) the first time it is chosen. The choice is kept in %APPDATA%\com.prism.llearn\ai.json.
use crate::util::{self, lock, log};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

pub struct Model { pub id: &'static str, /// tr | chat | voice (a Chinese voice pack) | part (a file a voice needs)
    pub kind: &'static str, pub file: &'static str, pub url: &'static str, pub size: u64,
    /// voice packs: the .tar.bz2 is unpacked into runtime\tts\<unpack> (then deleted); "" = the file stays in runtime\models
    pub unpack: &'static str, /// other downloads that come with this one
    pub needs: &'static [&'static str],
    pub th: &'static str, pub en: &'static str, /// extra memory while running (context / KV cache), bytes
    pub extra: u64, /// rough speed vs the 4B translator (1 = same, 3 = three times slower)
    pub slow: f64 } // measured on an RX 6600 (8 GB), 2026-11-29: 4B 0.4 s, 12B Q3_K_L 1.9 s, Q4_K_M 2.4 s a line

const GB: u64 = 1_000_000_000;
pub const LIST: &[Model] = &[
    Model { id: "tr4", kind: "tr", file: "translategemma-4b-it-Q4_K_M.gguf", size: 2_489_909_312,
        url: "https://huggingface.co/bullerwins/translategemma-4b-it-GGUF/resolve/main/translategemma-4b-it-Q4_K_M.gguf",
        th: "TranslateGemma 4B — เร็ว", en: "TranslateGemma 4B — fast", extra: 600_000_000, slow: 1.0, unpack: "", needs: &[] },
    Model { id: "tr12s", kind: "tr", file: "translategemma-12b-it-Q3_K_L.gguf", size: 6_480_201_024,
        url: "https://huggingface.co/bullerwins/translategemma-12b-it-GGUF/resolve/main/translategemma-12b-it-Q3_K_L.gguf",
        th: "TranslateGemma 12B — แม่น (สำหรับการ์ดจอ 8 GB)", en: "TranslateGemma 12B — accurate (for 8 GB cards)", extra: 700_000_000, slow: 4.5, unpack: "", needs: &[] },
    Model { id: "tr12", kind: "tr", file: "translategemma-12b-it-Q4_K_M.gguf", size: 7_300_793_664,
        url: "https://huggingface.co/bullerwins/translategemma-12b-it-GGUF/resolve/main/translategemma-12b-it-Q4_K_M.gguf",
        th: "TranslateGemma 12B — แม่นที่สุด (การ์ดจอ 10 GB ขึ้นไป)", en: "TranslateGemma 12B — most accurate (10 GB+ cards)", extra: 700_000_000, slow: 5.5, unpack: "", needs: &[] },
    Model { id: "chat4", kind: "chat", file: "Qwen3.5-4B-Q4_K_M.gguf", size: 2_740_937_888,
        url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf",
        th: "Qwen3.5 4B — เบา", en: "Qwen3.5 4B — light", extra: 800_000_000, slow: 1.1, unpack: "", needs: &[] },
    Model { id: "chat9", kind: "chat", file: "Qwen3.5-9B-Q4_K_M.gguf", size: 5_680_522_464,
        url: "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf",
        th: "Qwen3.5 9B — ฉลาดกว่า", en: "Qwen3.5 9B — smarter", extra: 900_000_000, slow: 2.3, unpack: "", needs: &[] },
    // Chinese women's voices (sherpa-onnx, CPU), picked by the user from samples 2026-11-29 — tts.rs "zhb" / "zhm"
    Model { id: "zhb", kind: "voice", file: "matcha-icefall-zh-baker.tar.bz2", size: 75_455_267,
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/matcha-icefall-zh-baker.tar.bz2",
        th: "Baker — หญิง จีนกลางมาตรฐาน ชัด แบบผู้ประกาศ", en: "Baker — woman, standard Mandarin, clear news-reader voice", extra: 0, slow: 1.0,
        unpack: "matcha-icefall-zh-baker", needs: &["voc22"] },
    Model { id: "zhm", kind: "voice", file: "vits-melo-tts-zh_en.tar.bz2", size: 167_006_755,
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-zh_en.tar.bz2",
        th: "Melo — หญิง อ่านคำอังกฤษที่ปนในประโยคได้", en: "Melo — woman, also reads English words in a Chinese sentence", extra: 0, slow: 1.0,
        unpack: "vits-melo-tts-zh_en", needs: &[] },
    Model { id: "voc22", kind: "part", file: "vocos-22khz-univ.onnx", size: 53_884_024,
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos-22khz-univ.onnx",
        th: "vocoder", en: "vocoder", extra: 0, slow: 1.0, unpack: "", needs: &[] },
];
pub fn get(id: &str) -> Option<&'static Model> { LIST.iter().find(|m| m.id == id) }
pub fn dir() -> PathBuf { util::runtime().join("models") }
pub fn path(m: &Model) -> PathBuf { dir().join(m.file) }
/// a voice pack's folder (runtime\tts\<unpack>)
pub fn unpacked(m: &Model) -> PathBuf { util::runtime().join("tts").join(m.unpack) }
pub fn have(m: &Model) -> bool {
    if !m.unpack.is_empty() { return unpacked(m).join("tokens.txt").exists() && m.needs.iter().all(|n| get(n).map_or(false, have)); }
    std::fs::metadata(path(m)).map_or(false, |x| x.len() == m.size)
}
/// the pack itself is unpacked (its extra files may still be missing)
fn have_self(m: &Model) -> bool { if m.unpack.is_empty() { have(m) } else { unpacked(m).join("tokens.txt").exists() } }

/* --------------------------------------------------------- this PC */
#[derive(Clone)]
pub struct Hw { pub gpu: String, pub vram: u64, pub ram: u64 }
static HW: Mutex<Option<Hw>> = Mutex::new(None);
/// Graphics card with the most dedicated memory (registry: HardwareInformation.qwMemorySize — WMI's AdapterRAM stops at 4 GB) + RAM.
pub fn hw() -> Hw {
    if let Some(h) = lock(&HW).clone() { return h; }
    use windows::Win32::System::Registry::*;
    use windows::core::PCWSTR;
    let w = |s: &str| -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() };
    let (mut gpu, mut vram) = (String::new(), 0u64);
    for i in 0..16 {
        let key = w(&format!("SYSTEM\\CurrentControlSet\\Control\\Class\\{{4d36e968-e325-11ce-bfc1-08002be10318}}\\{i:04}"));
        unsafe {
            let mut h = HKEY::default();
            if RegOpenKeyExW(HKEY_LOCAL_MACHINE, PCWSTR(key.as_ptr()), None, KEY_READ, &mut h).is_err() { continue; }
            let mut q = 0u64; let mut n = 8u32;
            let mut mem = if RegQueryValueExW(h, PCWSTR(w("HardwareInformation.qwMemorySize").as_ptr()), None, None, Some(&mut q as *mut u64 as *mut u8), Some(&mut n)).is_ok() { q } else { 0 };
            if mem == 0 {
                let mut d = 0u32; let mut n = 4u32;
                if RegQueryValueExW(h, PCWSTR(w("HardwareInformation.MemorySize").as_ptr()), None, None, Some(&mut d as *mut u32 as *mut u8), Some(&mut n)).is_ok() { mem = d as u64; }
            }
            let mut buf = [0u16; 256]; let mut n = (buf.len() * 2) as u32;
            let name = if RegQueryValueExW(h, PCWSTR(w("DriverDesc").as_ptr()), None, None, Some(buf.as_mut_ptr() as *mut u8), Some(&mut n)).is_ok() {
                String::from_utf16_lossy(&buf[..(n as usize / 2)]).trim_end_matches('\0').to_string()
            } else { String::new() };
            let _ = RegCloseKey(h);
            if mem > vram { vram = mem; gpu = name; }
        }
    }
    let ram = unsafe {
        use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        if GlobalMemoryStatusEx(&mut m).is_ok() { m.ullTotalPhys } else { 0 }
    };
    // tests: PRISM_HW=<vram GB>,<ram GB> pretends to be another PC
    let (vram, ram) = match std::env::var("PRISM_HW").ok().and_then(|s| { let mut it = s.split(','); Some((it.next()?.trim().parse::<f64>().ok()?, it.next()?.trim().parse::<f64>().ok()?)) }) {
        Some((v, r)) => ((v * 1073741824.0) as u64, (r * 1073741824.0) as u64),
        None => (vram, ram),
    };
    let h = Hw { gpu, vram, ram };
    log(&format!("hw: gpu={:?} vram={} MB ram={} MB", h.gpu, h.vram >> 20, h.ram >> 20));
    *lock(&HW) = Some(h.clone());
    h
}
/// Graphics memory our models may use: Windows + the page keep ~0.8 GB of it.
fn usable_vram(h: &Hw) -> u64 { h.vram.saturating_sub(800 << 20) }
fn need(m: &Model) -> u64 { m.size + m.extra }
/// "gpu" = whole model on the card (fast) · "part" = most on the card, the rest on the CPU (slower) ·
/// "cpu" = only the processor (very slow) · "no" = not enough memory at all
pub fn fit(m: &Model, h: &Hw) -> &'static str {
    let (n, v) = (need(m), usable_vram(h));
    if n <= v { "gpu" } else if n <= v + v / 4 && n <= v + 2 * GB { "part" } else if n + 2 * GB <= h.ram * 7 / 10 { "cpu" } else { "no" }
}
/// The best model of a kind for this PC: the biggest that fits on the card, else the smallest.
pub fn recommend(kind: &str, h: &Hw) -> &'static str {
    let all: Vec<&Model> = LIST.iter().filter(|m| m.kind == kind).collect();
    all.iter().rev().find(|m| fit(m, h) == "gpu").or(all.first()).map(|m| m.id).unwrap_or("")
}
/// Can the chosen translator and chat model sit on the card together? If not, one is unloaded for the other.
pub fn both_fit() -> bool {
    let h = hw();
    match (get(&chosen("tr")), get(&chosen("chat"))) { (Some(a), Some(b)) => need(a) + need(b) <= usable_vram(&h), _ => true }
}

/* --------------------------------------------------------- the user's choice */
static CHOICE: Mutex<Option<Value>> = Mutex::new(None);
fn choice_file() -> PathBuf { util::data_dir().join("ai.json") }
fn choices() -> Value {
    if let Some(v) = lock(&CHOICE).clone() { return v; }
    let v = std::fs::read_to_string(choice_file()).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).filter(|v| v.is_object()).unwrap_or(json!({}));
    *lock(&CHOICE) = Some(v.clone());
    v
}
/// Chosen model id of a kind. Nothing chosen yet: translator = the 4B one the app always used (people who downloaded it
/// keep working without a new 2.5–7 GB download); chat = the recommendation for this PC.
pub fn chosen(kind: &str) -> String {
    if let Some(id) = choices()[kind].as_str().filter(|id| get(id).map_or(false, |m| m.kind == kind)) { return id.to_string(); }
    // …unless the recommended translator is already on disk (installed with the app / downloaded earlier)
    let rec = recommend(kind, &hw());
    if kind == "tr" && !get(rec).map_or(false, have) { "tr4".into() } else { rec.into() }
}
pub fn choose(kind: &str, id: &str) -> bool {
    if get(id).map_or(true, |m| m.kind != kind) { return false; }
    let mut v = choices();
    v[kind] = json!(id);
    let ok = util::write_safe(&choice_file(), v.to_string().as_bytes());
    *lock(&CHOICE) = Some(v);
    log(&format!("ai: {kind} model → {id}"));
    ok
}

/* --------------------------------------------------------- downloads (one at a time per model, resumable) */
static DL: Mutex<Option<HashMap<&'static str, Value>>> = Mutex::new(None);
fn dl_get(id: &str) -> Option<Value> { lock(&DL).as_ref().and_then(|m| m.get(id).cloned()) }
fn dl_set(id: &'static str, v: Option<Value>) { let mut g = lock(&DL); let m = g.get_or_insert_with(HashMap::new); match v { Some(v) => { m.insert(id, v); } None => { m.remove(id); } } }
static ON_DONE: Mutex<Option<Box<dyn Fn(&str) + Send>>> = Mutex::new(None);
pub fn on_done(f: Box<dyn Fn(&str) + Send>) { *lock(&ON_DONE) = Some(f); }

pub fn download(id: &str) -> Value {
    let Some(m) = get(id) else { return json!({ "ok": false, "reason": "unknown" }) };
    if have(m) { return json!({ "ok": true, "have": true }); }
    if have_self(m) { for n in m.needs { if get(n).map_or(false, |x| !have(x)) { return download(n); } } }
    if dl_get(m.id).map_or(false, |v| v.get("error").is_none()) { return json!({ "ok": true, "already": true }); }
    let dir = dir();
    let _ = std::fs::create_dir_all(&dir);
    let part = dir.join(format!("{}.part", m.file));
    let has = std::fs::metadata(&part).map(|x| x.len()).unwrap_or(0);
    // a full disk would stop curl half-way with a "network" error: check first (+200 MB to spare)
    let need = m.size.saturating_sub(has) + 200_000_000;
    let free = util::free_space(&dir);
    if free > 0 && free < need {
        log(&format!("ai: not enough disk space for {} ({free} free, {need} needed)", m.id));
        dl_set(m.id, Some(json!({ "error": "disk", "f": has as f64 / m.size as f64, "need": need })));
        return json!({ "ok": false, "reason": "disk", "need": need });
    }
    dl_set(m.id, Some(json!({ "f": has as f64 / m.size as f64 })));
    std::thread::spawn(move || {
        let size = m.size as f64;
        let fin = dir.join(m.file);
        let finish = |len: u64| -> bool {
            // exactly the right size and a real GGUF file — never keep an error page or a doubled file as the model
            if len != m.size { return false; }
            let mut head = [0u8; 4];
            let magic: &[u8] = if m.file.ends_with(".gguf") { b"GGUF" } else if m.file.ends_with(".bz2") { b"BZh" } else { b"" };
            let real = std::fs::File::open(&part).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_ok() && head.starts_with(magic);
            if !real { log(&format!("ai: {} is not the right kind of file — removed", m.file)); let _ = std::fs::remove_file(&part); return false; }
            if let Err(e) = std::fs::rename(&part, &fin) { log(&format!("ai: rename failed: {e}")); dl_set(m.id, Some(json!({ "error": "disk" }))); return true; }
            if !m.unpack.is_empty() {
                // voice pack: Windows' own tar.exe unpacks .tar.bz2 into runtime\tts, then the archive goes
                dl_set(m.id, Some(json!({ "f": 1.0, "unpacking": true })));
                let tts = util::runtime().join("tts");
                let tar = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("System32").join("tar.exe");
                let ok = util::hidden(&tar).arg("-xjf").arg(&fin).arg("-C").arg(&tts).status().map_or(false, |s| s.success()) && unpacked(m).join("tokens.txt").exists();
                let _ = std::fs::remove_file(&fin);
                if !ok { log(&format!("ai: unpacking {} failed", m.file)); let _ = std::fs::remove_dir_all(unpacked(m)); dl_set(m.id, Some(json!({ "error": "unpack" }))); return true; }
                log(&format!("ai: {} unpacked", m.file));
            }
            dl_set(m.id, None); log(&format!("ai: {} downloaded", m.file));
            // a voice that needs another file (the Baker voice's vocoder) goes on with it; "done" is told when all is there
            if let Some(n) = m.needs.iter().filter_map(|n| get(n)).find(|x| !have(x)) { download(n.id); return true; }
            if let Some(f) = lock(&ON_DONE).as_ref() { f(m.id); }
            for o in LIST.iter().filter(|o| o.needs.contains(&m.id) && have(o)) { if let Some(f) = lock(&ON_DONE).as_ref() { f(o.id); } }
            true
        };
        // a .part that is already complete (the app closed during the last second) — curl -C would answer 416
        if finish(has) { return; }
        if has > m.size { let _ = std::fs::remove_file(&part); } // broken: start again
        let curl = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("System32").join("curl.exe");
        let mut c = util::hidden(&curl);
        // -C - resumes a half-finished download; --fail = an HTTP error page is never written into the model
        c.args(["-sL", "--fail", "--proto", "=https", "--proto-redir", "=https", "--speed-limit", "1024", "--speed-time", "60", "-C", "-", "--retry", "3", "-o"]).arg(&part).arg(m.url);
        let mut child = match c.spawn() { Ok(ch) => ch, Err(e) => { log(&format!("ai: download spawn failed: {e}")); dl_set(m.id, Some(json!({ "error": "spawn" }))); return; } };
        util::kill_with_us(&child);
        log(&format!("ai: download of {} started", m.file));
        loop {
            if dl_get(m.id).map_or(false, |v| v["cancel"].as_bool() == Some(true)) {
                let _ = child.kill(); let _ = child.wait();
                dl_set(m.id, None); log(&format!("ai: download of {} paused by the user", m.file));
                return;
            }
            if let Ok(Some(st)) = child.try_wait() {
                let len = std::fs::metadata(&part).map(|x| x.len()).unwrap_or(0);
                if finish(len) { return; }
                // curl exit 23 = could not write (disk full); 22 = HTTP error; others = network
                let free = util::free_space(&dir);
                let why = if st.code() == Some(23) || (free > 0 && free < 50_000_000) { "disk" } else { "network" };
                log(&format!("ai: download of {} stopped ({st}) at {len} bytes → {why}", m.file));
                dl_set(m.id, Some(json!({ "error": why, "f": len as f64 / size })));
                return;
            }
            let f = std::fs::metadata(&part).map(|x| x.len() as f64 / size).unwrap_or(0.0);
            dl_set(m.id, Some(json!({ "f": f.min(1.0) })));
            std::thread::sleep(Duration::from_millis(700));
        }
    });
    json!({ "ok": true })
}
/// Pause a download (the .part stays, "download" resumes it).
pub fn pause(id: &str) { if let Some(m) = get(id) { if let Some(mut v) = dl_get(m.id) { if v.get("error").is_none() { v["cancel"] = json!(true); dl_set(m.id, Some(v)); } } } }
/// Remove a downloaded model (and a half-finished download) to free disk space.
pub fn remove(id: &str) -> Value {
    let Some(m) = get(id) else { return json!({ "ok": false }) };
    pause(id);
    std::thread::sleep(Duration::from_millis(800));
    if !m.unpack.is_empty() {
        crate::tts::unload(m.id);
        let a = std::fs::remove_dir_all(unpacked(m)).is_ok();
        for n in m.needs { if !LIST.iter().any(|o| o.id != m.id && o.needs.contains(n) && have_self(o)) { if let Some(x) = get(n) { let _ = std::fs::remove_file(path(x)); } } }
        let _ = std::fs::remove_file(dir().join(format!("{}.part", m.file)));
        dl_set(m.id, None);
        log(&format!("ai: removed voice {}", m.id));
        return json!({ "ok": a });
    }
    let a = std::fs::remove_file(path(m)).is_ok();
    let b = std::fs::remove_file(dir().join(format!("{}.part", m.file))).is_ok();
    dl_set(m.id, None);
    log(&format!("ai: removed {} ({a}/{b})", m.file));
    json!({ "ok": a || b })
}

/// Download state of one model: have | downloading | dlfail | partial | none (+ f = 0..1)
pub fn state(m: &Model) -> Value {
    if have(m) { return json!({ "st": "have", "f": 1.0 }); }
    if have_self(m) { if let Some(n) = m.needs.iter().filter_map(|n| get(n)).find(|x| !have(x)) { let s = state(n); if s["st"] != "none" { return s; } return json!({ "st": "partial", "f": 0.9 }); } }
    if let Some(d) = dl_get(m.id) {
        return json!({ "st": if d.get("error").is_some() { "dlfail" } else { "downloading" }, "f": d["f"].as_f64().unwrap_or(0.0), "error": d["error"] });
    }
    let p = std::fs::metadata(dir().join(format!("{}.part", m.file))).map(|x| x.len()).unwrap_or(0);
    if p > 0 { json!({ "st": "partial", "f": p as f64 / m.size as f64 }) } else { json!({ "st": "none", "f": 0.0 }) }
}
/// Everything the "AI models" dialog needs.
pub fn info() -> Value {
    let h = hw();
    let list: Vec<Value> = LIST.iter().filter(|m| m.kind != "part").map(|m| json!({
        "id": m.id, "kind": m.kind, "size": m.size + m.needs.iter().filter_map(|n| get(n)).map(|x| x.size).sum::<u64>(), "th": m.th, "en": m.en, "fit": fit(m, &h), "slow": m.slow,
        "dl": state(m), "chosen": chosen(m.kind) == m.id, "rec": recommend(m.kind, &h) == m.id,
    })).collect();
    json!({ "gpu": h.gpu, "vram": h.vram, "ram": h.ram, "usable": usable_vram(&h), "list": list,
        "tr": chosen("tr"), "chat": chosen("chat"), "both": both_fit(), "free": util::free_space(&dir()) })
}
