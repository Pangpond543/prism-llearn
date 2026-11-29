// Looking after the learner's data and habit:
//  - backups: state.json + src\*.json zipped (Windows' own tar.exe) into %APPDATA%\com.prism.llearn\backups —
//    one per day automatically (14 kept), "back up now", export to a file, restore (with a safety copy first)
//  - reminders: a daily Windows scheduled task runs "prism-llearn.exe --remind" at the time the learner picked; that
//    run reads state.json, and only if cards are due / the streak is at risk shows a small window (or, when the app
//    is already open, drops a note in the inbox so the open app shows it)
use crate::util::{self, log};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn tar() -> PathBuf { PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("System32").join("tar.exe") }
pub fn bdir() -> PathBuf { let d = util::data_dir().join("backups"); let _ = std::fs::create_dir_all(&d); d }

/// local date "YYYY-MM-DD" and minutes since midnight
pub fn local_now() -> (String, u32, u32) {
    let t = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    (format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay), t.wHour as u32 * 60 + t.wMinute as u32, t.wSecond as u32)
}

/* ------------------------------------------------------------ backups */
fn zip_to(dest: &Path) -> bool {
    let d = util::data_dir();
    let mut items = vec![];
    if d.join("state.json").exists() { items.push("state.json"); }
    if d.join("src").is_dir() { items.push("src"); }
    if items.is_empty() { return false; }
    let tmp = dest.with_extension("part");
    let _ = std::fs::remove_file(&tmp);
    let ok = util::hidden(&tar()).arg("-a").arg("-c").arg("-f").arg(&tmp).arg("-C").arg(&d).args(&items).status().map(|s| s.success()).unwrap_or(false);
    ok && std::fs::rename(&tmp, dest).is_ok()
}
fn trim() {
    let mut auto: Vec<PathBuf> = std::fs::read_dir(bdir()).into_iter().flatten().flatten().map(|e| e.path())
        .filter(|p| p.file_name().map_or(false, |n| { let n = n.to_string_lossy(); n.starts_with("llearn-20") && n.ends_with(".zip") })).collect();
    auto.sort();
    while auto.len() > 14 { let _ = std::fs::remove_file(auto.remove(0)); }
    // safety copies made before a restore, and "back up now" files: the newest 5 / 20
    for (pre, keep) in [("before-restore-", 5usize), ("manual-", 20)] {
        let mut v: Vec<PathBuf> = std::fs::read_dir(bdir()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.file_name().map_or(false, |n| n.to_string_lossy().starts_with(pre))).collect();
        v.sort();
        while v.len() > keep { let _ = std::fs::remove_file(v.remove(0)); }
    }
}
/// today's backup if there is none yet (called a little after start)
pub fn auto() -> Value {
    let (day, _, _) = local_now();
    let f = bdir().join(format!("llearn-{day}.zip"));
    if f.exists() { return json!({ "ok": true, "made": false }); }
    let ok = zip_to(&f);
    log(&format!("backup: auto {day} ok={ok}"));
    trim();
    json!({ "ok": ok, "made": ok })
}
pub fn now() -> Value {
    let (day, m, s) = local_now();
    let f = bdir().join(format!("manual-{day}-{:02}{:02}{:02}.zip", m / 60, m % 60, s));
    let ok = zip_to(&f);
    trim();
    log(&format!("backup: now ok={ok}"));
    json!({ "ok": ok, "name": f.file_name().map(|n| n.to_string_lossy().to_string()) })
}
pub fn list() -> Value {
    let mut v: Vec<(String, u64, u64)> = std::fs::read_dir(bdir()).into_iter().flatten().flatten().filter_map(|e| {
        let n = e.file_name().to_string_lossy().to_string();
        if !n.ends_with(".zip") { return None; }
        let m = e.metadata().ok()?;
        let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
        Some((n, m.len(), t))
    }).collect();
    v.sort_by(|a, b| b.2.cmp(&a.2));
    json!({ "dir": bdir(), "list": v.into_iter().map(|(n, s, t)| json!({ "name": n, "size": s, "t": t })).collect::<Vec<_>>() })
}
pub fn export(dest: &str) -> Value {
    if dest.is_empty() { return json!({ "ok": false }); }
    let ok = zip_to(Path::new(dest));
    log(&format!("backup: export {dest} ok={ok}"));
    json!({ "ok": ok })
}
/// {name} (a file in backups) or {path} (any zip) → replaces state.json + src after a safety copy
pub fn restore(a: &Value) -> Value {
    let src = if let Some(n) = a["name"].as_str().filter(|n| !n.contains(['/', '\\'])) { bdir().join(n) } else { PathBuf::from(a["path"].as_str().unwrap_or("")) };
    if !src.is_file() { return json!({ "ok": false, "reason": "nofile" }); }
    let d = util::data_dir();
    let tmp = d.join("restore-tmp");
    let _ = std::fs::remove_dir_all(&tmp);
    let _ = std::fs::create_dir_all(&tmp);
    let ok = util::hidden(&tar()).arg("-x").arg("-f").arg(&src).arg("-C").arg(&tmp).status().map(|s| s.success()).unwrap_or(false);
    let state = std::fs::read_to_string(tmp.join("state.json")).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let valid = ok && state.as_ref().map_or(false, |v| v.is_object() && (v.get("cards").is_some() || v.get("words").is_some()));
    if !valid { let _ = std::fs::remove_dir_all(&tmp); log("backup: restore refused (not a Prism LLearn backup)"); return json!({ "ok": false, "reason": "bad" }); }
    // a copy of what is there now, so a wrong restore can be undone
    let (day, m, s) = local_now();
    let _ = zip_to(&bdir().join(format!("before-restore-{day}-{:02}{:02}{:02}.zip", m / 60, m % 60, s)));
    let text = std::fs::read(tmp.join("state.json")).unwrap_or_default();
    if !util::write_safe(&d.join("state.json"), &text) { let _ = std::fs::remove_dir_all(&tmp); return json!({ "ok": false, "reason": "write" }); }
    if tmp.join("src").is_dir() {
        let old = d.join(format!("src.old-{}", util::now_ms()));
        let had = d.join("src").exists() && std::fs::rename(d.join("src"), &old).is_ok();
        if std::fs::rename(tmp.join("src"), d.join("src")).is_ok() { if had { let _ = std::fs::remove_dir_all(&old); } } else if had { let _ = std::fs::rename(&old, d.join("src")); }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    trim();
    log(&format!("backup: restored from {}", src.display()));
    json!({ "ok": true })
}

/* ------------------------------------------------------------ reminders */
const TASK: &str = "Prism LLearn reminder";
const TASK_LATER: &str = "Prism LLearn reminder (later)";
fn schtasks() -> std::process::Command { util::hidden(&PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("System32").join("schtasks.exe")) }
fn exe() -> String { std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default() }
/// {on, time: "HH:MM"} → the daily task is created / replaced / removed
pub fn remind_set(a: &Value) -> Value {
    if std::env::var("PRISM_NOTASK").is_ok() { return json!({ "ok": true, "test": true }); } // tests never touch the user's Task Scheduler
    let on = a["on"].as_bool().unwrap_or(false);
    if !on {
        let _ = schtasks().args(["/delete", "/tn", TASK, "/f"]).output();
        let _ = schtasks().args(["/delete", "/tn", TASK_LATER, "/f"]).output();
        log("remind: off");
        return json!({ "ok": true });
    }
    let t = a["time"].as_str().unwrap_or("20:00");
    let t = if t.len() == 5 && t.as_bytes()[2] == b':' { t } else { "20:00" };
    let o = schtasks().args(["/create", "/tn", TASK, "/sc", "daily", "/st", t, "/f", "/tr"]).arg(format!("\"{}\" --remind", exe())).output();
    let ok = o.as_ref().map(|o| o.status.success()).unwrap_or(false);
    log(&format!("remind: daily {t} ok={ok} {}", o.map(|o| String::from_utf8_lossy(&o.stderr).trim().to_string()).unwrap_or_default()));
    json!({ "ok": ok })
}
/// one more reminder in `min` minutes (today only)
pub fn remind_later(min: u32) -> bool {
    let (_, now, _) = local_now();
    let at = now + min;
    if at >= 24 * 60 { return false; }
    let st = format!("{:02}:{:02}", at / 60, at % 60);
    schtasks().args(["/create", "/tn", TASK_LATER, "/sc", "once", "/st", &st, "/f", "/tr"]).arg(format!("\"{}\" --remind", exe())).status().map(|s| s.success()).unwrap_or(false)
}
/// what there is to remind about, from state.json: {due, fresh, streak, today (studied today), min}
pub fn remind_check() -> Option<Value> {
    let s = util::read_json_or_bak(&util::data_dir().join("state.json"))?;
    let v: Value = serde_json::from_str(&s).ok()?;
    let now = util::now_ms() as f64;
    let (day, _, _) = local_now();
    let act = &v["act"];
    let score = |a: &Value| a["m"].as_f64().unwrap_or(0.0) / 60.0 + a["r"].as_f64().unwrap_or(0.0) * 0.35 + a["n"].as_f64().unwrap_or(0.0) * 0.8 + a["d"].as_f64().unwrap_or(0.0) * 0.5 + a["l"].as_f64().unwrap_or(0.0) * 0.15;
    let today = score(&act[&day]) >= 1.0;
    let cards: Vec<&Value> = v["cards"].as_array().map(|a| a.iter().filter(|c| c["known"] != true).collect()).unwrap_or_default();
    let due = cards.iter().filter(|c| c["srs"]["st"].as_i64().unwrap_or(0) != 0 && c["srs"]["due"].as_f64().unwrap_or(0.0) <= now).count();
    let fresh_all = cards.iter().filter(|c| c["srs"]["st"].as_i64().unwrap_or(0) == 0).count();
    let per_day = v["set"]["newPerDay"].as_u64().unwrap_or(30) as usize;
    let done_new = act[&day]["nr"].as_u64().unwrap_or(0) as usize;
    let fresh = fresh_all.min(per_day.saturating_sub(done_new));
    // streak up to yesterday (days with score ≥ 1, counted back)
    let mut streak = 0;
    let mut t = std::time::SystemTime::now() - std::time::Duration::from_secs(86_400);
    for _ in 0..3650 {
        let k = local_day(t);
        if score(&act[&k]) >= 1.0 { streak += 1; t -= std::time::Duration::from_secs(86_400); } else { break; }
    }
    let goal = v["goal"]["min"].as_f64().unwrap_or(15.0);
    let min = act[&day]["m"].as_f64().unwrap_or(0.0) / 60.0;
    Some(json!({ "due": due, "fresh": fresh, "streak": streak, "today": today, "min": min.round(), "goal": goal, "worth": due + fresh > 0 || (!today && streak > 0) || min < goal }))
}
fn local_day(t: std::time::SystemTime) -> String {
    use windows::Win32::Foundation::{FILETIME, SYSTEMTIME};
    use windows::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
    let ft100 = t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() / 100).unwrap_or(0) as u64 + 116_444_736_000_000_000;
    let ft = FILETIME { dwLowDateTime: ft100 as u32, dwHighDateTime: (ft100 >> 32) as u32 };
    unsafe {
        let mut u = SYSTEMTIME::default(); let mut l = SYSTEMTIME::default();
        if FileTimeToSystemTime(&ft, &mut u).is_err() || SystemTimeToTzSpecificLocalTime(None, &u, &mut l).is_err() { return String::new(); }
        format!("{:04}-{:02}-{:02}", l.wYear, l.wMonth, l.wDay)
    }
}
/// the open app: a note in the inbox (the page shows it)
pub fn remind_inbox(info: &Value) {
    let d = util::data_dir().join("inbox");
    let _ = std::fs::create_dir_all(&d);
    let mut v = info.clone();
    v["type"] = json!("remind");
    let _ = std::fs::write(d.join(format!("remind-{}.json", util::now_ms())), v.to_string());
}
