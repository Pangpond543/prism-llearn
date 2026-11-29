# Prism LLearn — changelog

- 2026-11-29 — **1.2.0 released; glass dropdowns** (the user: "ปรับแถบ select ที่ไม่ได้ตกแต่งทั้งหมด ให้เหมือนกับ Prism Cam
  แล้วก็ ออกเวอร์ชั่นใหม่"). Prism Cam's `select.js` ported (Settings card, lesson speed / voice speed / subtitle track,
  library sort): the native select stays hidden as the value, a frosted list replaces Windows' popup, light / dark / classic,
  keyboard. The settings card no longer repaints while a list is open (download progress repaints every second). 1.2.0 also
  carries the 1.1.1 fixes, which were committed but never released. Notes: docs/release-notes-1.2.0.md.
- 2026-11-29 — **Ask AI can look into the learner's lessons and cards + chat history** (the user: "ให้ Qwen AI สามารถดูบทเรียนใน
  Prism ได้ทั้งหมด … เข้าบทเรียนนี้ได้ ค้นหาคำนี้ในบทเรียนนี้ เห็นคำในการ์ด" + "ถ้าลบการ์ดก็ต้องมียืนยัน" + "ประวัติการคุยกับ Ai เป็น
  section"). Qwen gets 8 tools (agent.js, run in the page; chat.rs passes `tools` to llama-server and joins the streamed tool-call
  pieces into `calls` on ai:done): find_lessons, search_text, read_lines, open_lesson, find_cards, add_card, delete_card,
  study_stats. Each step shows in the answer ("ค้น 吹牛 ในบทเรียนนี้ → เจอ 2 ที่") with clickable lines; add / delete a card
  shows a confirm box in the chat (delete in red) — nothing changes without the learner's button. Up to 5 tool rounds per
  question. Conversations are saved to `src\_chats.json` (inside backups), history view = clock button in the panel: grouped by
  วันนี้ / เมื่อวาน / 7 วัน / 30 วัน / เก่ากว่านั้น, search, open and continue, delete (asks). Tested first with 20 questions on
  Qwen3.5 9B: 11 / 20 with a plain prompt (it made up streaks, counts and first lines), 20 / 20 with the "you can see nothing
  yourself" rules; ~1 s per tool decision. In the app: search in a lesson / all lessons, open a lesson by name, add (yes),
  delete (no → "ยังไม่ได้ลบ"), stats, reopen a saved chat + "เปิดอันแรก" — TH / EN, light / dark. New test act `ask:<text>`.
- 2026-11-29 — **Downloadable Chinese women's voices: Baker + Melo** (the user, after listening to the samples: "เอามาทั้ง B และ C
  ให้ผู้ใช้สามารถเลือกโหลดได้"). Settings › เสียงจีน lists "เสียงคมชัด (โหลดเพิ่ม)" — picking one asks, downloads (sherpa-onnx GitHub
  releases), unpacks with Windows' tar.exe into runtime\tts\, switches to it and plays a sample. Also in the AI models dialog
  (section "เสียงจีนคมชัด": download / use / delete). Baker = Matcha icefall zh-baker (75 MB) + vocos-22khz vocoder (54 MB, in
  runtime\models, fetched right after); Melo = vits-melo-tts-zh_en (167 MB). Both run on the CPU (tts.rs `open_extra`, Matcha /
  VITS structs). A deleted or broken voice falls back to Kokoro 3. Not pre-installed on the user's PC (they wanted to choose).
  Tested in a separate runtime folder: both downloaded, unpacked, spoke a full sentence (Baker 2.3 s, Melo 4.7 s on first use
  incl. loading), delete removed the folder and the setting fell back. Release staging drops downloaded models / voices.
- 2026-11-29 — **Chinese → English, local AI models picked for this PC, "ask AI" chat** (the user: "translate Chinese into
  English too, adjustable — some people know English better", "a clearer Chinese woman's voice", "TranslateGemma 12B as the
  translator, Qwen as the explain button, a chat about the language", "let Prism work out from the graphics card and RAM what
  this PC can run and recommend it").
  (1) **แปลภาษาจีนเป็น ไทย / อังกฤษ / ทั้งสอง** (Settings, or T in a Chinese lesson cycles ไทย › EN › ไทย+EN › off). Lines keep
  each translation in its own field (`th`, `te`), so switching never re-translates. Word card in English mode: CC-CEDICT senses
  become the main meanings, "ในประโยคนี้" matched against the English sentence. Live subtitles, reading view, notes, export follow.
  (2) **AI models dialog** (Settings › เลือกรุ่น…, gear in the ask panel): graphics card + VRAM (registry qwMemorySize), RAM, free
  disk; every model gets "ไหวสบาย / ช้าลง / CPU / ไม่ไหว", speed vs the fast one, "แนะนำสำหรับเครื่องนี้"; download / pause / resume /
  delete. Translators: TranslateGemma 4B, 12B Q3_K_L (8 GB cards), 12B Q4_K_M (10 GB+). Chat: Qwen3.5 4B / 9B.
  (3) **Ask AI** (dock button, Ctrl+J, Q on a line or in the word card, ✦ on each line / sentence tools): Qwen3.5 in its own
  llama-server (`chat.rs`), thinking off, answers streamed (ai:tok). Knows the sentence / word / translation being looked at.
  (4) **Swap on small cards**: when translator + chat model don't fit together (RX 6600 8 GB), asking unloads the translator and
  translating unloads the chat model (lock order BUSY → GEN); the lesson's background translation waits while the panel is open.
  Measured on the user's RX 6600: 4B 0.4 s / line, 12B Q3_K_L 1.9 s, 12B Q4_K_M 2.4 s; Qwen3.5 9B ~34 tokens/s, loads in 5.7 s.
  12B translates idioms better (别吹牛了 → "stop boasting"; 4B said "don't lie"); its stray "。" / "ครับ/ค่ะ" are removed (`tidy`).
  Qwen3.5 9B chosen over Qwen3 8B (Qwen3 got 吹牛 and 了 wrong). 12B Q3_K_L + Qwen3.5 9B were put in runtime\models for the user.
  (5) Chinese voice samples for the user to choose from: `voice-samples/ฟังเสียงจีน.html` (Kokoro voices + Matcha Baker + MeloTTS)
  — not in the app yet.
- 2026-11-29 — **fixes the user reported + big reading / library update** (the user: words stuck together in subtitles,
  K / S do nothing, a man's voice now and then, "make the web part a big program", "propose many features").
  Fixes:
  (1) **Words glued in YouTube auto captions** ("youknow", "whenyou", "ina"): every json3 caption event's first word has no
  leading space and `fromJson3` joined them as they were. Spaces added (not for Chinese); saved lessons are repaired when
  opened from each word's own timing (`fixGlued` — the user's 2 lessons: 951 + 1,011 lines, 0 left), their Thai re-translated.
  (2) **Shortcuts did nothing with the Thai keyboard on** (K types "า", S "ห", 1 "ๅ"): every shortcut now reads the key's
  position (`keyOf(e)` = e.code) — word card, lesson, review grades, Ctrl+1–6 / L / O. Ctrl+Shift+L was also caught by Ctrl+L.
  (3) **Man's voice**: sherpa-onnx ≥ 2.0 has no espeak — a word missing from the lexicon ("shortcuts") failed the whole clip and the
  page fell back to the first Windows voice (David, a man). Now: English uses Kokoro v1.0 (runtime\tts\kokoro-en, made for
  English, voice Heart by default) fed with our own phonemes (`g2p.rs`: lexicon → numbers / contractions / suffix + prefix / two
  glued words / Wiktionary IPA / acronyms / spelling rules) — every word is spoken; the Windows fallback picks a woman's voice.
  Measured: all test clips 190–230 Hz (female); before, some user clips were 160 Hz. Chinese voice names fixed (ids read from the
  model: "Yunjian (ชาย)" was really a woman).
  New (all picked by the user):
  - **Reading view like a book** for web articles / pasted text: big title, pictures, headings, lists, quotes, Thai under each
    paragraph, read time, progress bar, "continue where you stopped", "finished", contents menu; menu junk filtered on short pages.
  - **Read aloud with karaoke**: the offline voice reads sentence by sentence, the spoken word lights up, next sentences made
    ahead, page follows; voice speed in the bar; click a sentence's ▶ to start there.
  - **Highlights (4 colours), notes, sentence cards** — hover toolbar / right-click; sentence cards in Review (sentence → Thai).
  - **Difficulty + new words first**: "B1 · รู้ 91% · ท้าทาย" chip (CEFR from word frequency / HSK), list of the lesson's new
    words by frequency with meaning, reading, voice, S/K/X/V keys, "I know the rest"; banner on first open; for videos too.
  - **Library page** (Ctrl+5): Discover (VOA Learning English, News in Levels, BBC 6 Minute English podcast → AI subtitles,
    BBC, NPR, Guardian, ScienceDaily, BBC 中文, VOA 中文, DW 中文 + own RSS / site), "know ~n %" per story, random (Simple)
    Wikipedia; Read later (+ clock button on Home); All lessons (search, filter, sort, level, progress); Highlights & notes
    (search, colour filter, export .md).
  - **Translation with context**: 2–3 lines of the same thought translated together, split back by line (falls back to one line).
  - **Stats page** (Ctrl+6): tiles, study minutes/day with goal line, known words + cards over time, reviews/day, 30-day due
    forecast, card strength; review accuracy is recorded from now on (act.rg / act.rb).
  - **Backups**: a zip a day (14 kept) + back up now / export / restore (safety copy first) in Settings.
  - **Review reminder**: daily time in Settings → Windows scheduled task `prism-llearn.exe --remind`; it shows a small card only when
    cards are due / the streak is at risk; when the app is open the inbox brings a toast instead; "review now" opens on Review.
- 2026-11-27 — **bug hunt (fixes for 1.1.1)** — same pass Rec/Code/VoiceOpen got on 11-20. Found and fixed:
  (1) **Data loss**: `write_safe` copied the CURRENT file to `.bak` before every save — a damaged `state.json` (full disk / power cut)
  overwrote the good `.bak` on the next autosave; and when both were bad the page started empty and saved over everything. Now a
  `.json` becomes the `.bak` only if it still parses; `util::read_json_or_bak` (db_load + src_load) falls back to the .bak and keeps
  the damaged file once as `state.broken.json`; the page treats a non-object as damaged. (2) **Translator download**: curl had no
  `--fail` → an HTTP error page was written into the `.part`, and `-C -` then resumed after it → a corrupt 2.5 GB "model" accepted at
  99.9 % size → translator fails for ever. Now `--fail`, `--proto-redir =https`, stall limit (<1 KB/s for 60 s), exact size + "GGUF"
  magic before the rename, a complete `.part` is finished without curl (416), a too-big `.part` is restarted, free space checked first
  (reason `disk`, curl exit 23 = disk) with its own messages on Home. (3) **yt-dlp**: `--socket-timeout 20` (a stalled connection hung
  the "reading video" spinner for ever); missing `yt-dlp.exe` → reason `noruntime` (was an OS error text → generic message); an
  unexplained `-J` failure runs `yt-dlp -U` once per run and retries (YouTube breaks old yt-dlp every few weeks; `PRISM_NOYTUPDATE=1`
  turns it off for tests). Bundled yt-dlp updated 2026.10.26 → 2026.11.23. (4) A failing save toasted every 5 s → once per problem.
  Tested with `llrun.sh` (own AppData): truncated state.json + good .bak → 1 card / 2 lessons back, .bak untouched, broken copy kept;
  runtime without yt-dlp → the new message; a complete sparse `.part` starting "GGUF" → "model downloaded"; real YouTube link → meta in
  4.8 s; `yt-dlp -U` on a copy printed "Updated yt-dlp to stable@2026.11.23" (the text the code looks for).
  Not tested: a real full disk, an HTTP error mid-download, the self-update inside the app on a real outdated failure.
  `llama_share.rs` unchanged. Release: `bash tools/release/prism-release.sh llearn 1.1.1`.

- 2026-11-26 — **v1.1.0, first GitHub release** (`Pangpond543/prism-llearn`). The translator model (2.5 GB) is over GitHub's 2 GB per-file limit, so it is not in the download: Home → "แปลภาษาในเครื่อง" shows **"โหลดตัวแปล (2.5 GB ฟรี)"** → `tr::download` (curl from Hugging Face, resumable `.part`, progress refreshed every second, toast when done; same file / URL as Prism Shot). Everything else ships (Setup 1.23 GB / Portable 1.32 GB, `tools/stage-runtime.sh` + `../tools/release/tauri-release.sh`). `app/prism.config.json` repo set (updater on). Checked in the packaged exe: the button appears without the model, the download starts (296 MB in ~30 s), closing the app stops curl.

## 2026-11-25 — link with Prism Shot
- What: (1) one translator for both apps — `llama_share.rs` (same file as Prism Shot's): if Prism Shot already runs
  llama-server with the same model, LLearn uses it ("tr: using Prism Shot's translator"), touches `llama.used` while doing
  so, starts its own if Shot closes; LLearn's own server now uses `-c 4096` (was 2048) so Shot can borrow it too; each app
  reads the other's translation cache. (2) Inbox: Prism Shot drops words ("keep in LLearn") and texts ("learn in LLearn")
  into `%APPDATA%\com.prism.llearn\inbox\`; `inbox_take` hands them to the page once (then deletes them) at start, on window
  focus and every 4 s. A word → a card (meaning chosen in Shot, sentence + Thai, reading filled from our dictionary) whose
  source is a text lesson of the whole screenshot text (`addTextSource`, not opened); a text → opened as a lesson.
  (3) Test switch `PRISM_OFFSCREEN=1`: the window shows off-screen and never takes focus.
- Why: the user asked Prism Shot to "sync with Prism LLearn" (2026-11-25).
- Verified: test copy with its own AppData imported a card + a lesson from the inbox (word bank shows the card, status
  learning, source lesson present); borrowed a running test Prism Shot's server ("ready in 42 ms") and translated a lesson.
  Installed to `app\bin\prism-llearn.exe` (LLearn was not running). Not opened by the user yet.

## 2026-11-25 — v1.1.0 (phase 2: AI subtitles)
Phase 2 as planned with the user, plus every extra they picked (they asked for "all of it, stable, as many functions as possible").
- **AI subtitles on the PC** (whisper.cpp v1.9.5 Vulkan, large-v3-turbo on the RX 6600 ≈ 14× real time; CPU fallback): YouTube
  videos / video files / other-site videos with no English or Chinese subtitles get them automatically; lines appear while AI listens.
- Long videos: cut into ~90 s pieces at the quietest moment; every piece is cached → cancel / crash / restart continues where it
  stopped; a video is transcribed only once. Progress + time left on the lesson, a queue card on Home (several videos in a row).
- Language detected automatically (or chosen), Chinese always simplified, learner-sized lines (sentence ends, pauses, about 12 words /
  18 characters, never cut inside a Chinese word), word timings → karaoke, dotted underline on words AI was unsure of.
- Modes: Accurate (large-v3-turbo) / Fast (small). Track switcher: YouTube track ↔ "AI on this PC" ↔ the file's own subtitles.
- **Edit subtitles** (E): fix words, split at the cursor (Ctrl+Enter), join, delete, nudge the start ±0.25 s, undo (Ctrl+Z).
- **Hear again**: one line or Shift+click a range → AI listens to just that part again and replaces it.
- Export .srt / .srt with Thai / .vtt / .txt.
- **Other video sites** (Bilibili, TikTok, Facebook, X, TED, Vimeo … anything yt-dlp knows): their subtitles if any, otherwise AI;
  the video is downloaded into Videos\Prism LLearn to play. A web link with no article is tried as a video.
- **Live subtitles from the PC's sound** (Ctrl+Shift+L / dock ear button): floating always-on-top window over Netflix, games, calls;
  English / Chinese lines + Thai, click a word → meaning, voice, keep as card; the session is kept as a reading lesson.
- Fix: yt-dlp downloads from sites that give no percent (Bilibili) now show progress from byte counts.

## 2026-11-24 — v1.0.0 (phase 1)
New app for learning English and Chinese, at the user's request (no paid services; "LLearn" — the first L = language).
- YouTube lessons (yt-dlp subtitles, auto captions rebuilt into lines + karaoke), web articles (Readability), pasted text, video files with
  sibling / dropped / embedded subtitles (ffmpeg), keep YouTube videos for offline.
- Clickable, colour-coded words; word card with offline dictionaries (Wiktionary + VOLUBILIS + CC-CEDICT + HSK), IPA / pinyin,
  "meaning in this sentence", Kokoro voice, phrase look-up by selection.
- Offline Thai translation of every line (TranslateGemma 4B, llama.cpp Vulkan on the RX 6600, CPU fallback, cached).
- Cards with FSRS review, the source clip on the card, listen-and-type practice, placement test.
- Home: streak, daily goal, GitHub-style learning heatmap with day details; word bank with CSV / Anki export.
- Picked by the user: card plays the clip, listen-and-type, local video + subtitles, export cards; video both embedded and downloadable.
- Brand: gold logo with a speech-bubble "A" (tools/brand/logos.js `llearn`), desktop shortcut `Prism LLearn.lnk`.
