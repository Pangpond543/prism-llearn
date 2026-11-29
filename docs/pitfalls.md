# Prism LLearn — pitfalls

- **YouTube in the app**: don't load YouTube's iframe_api script (CSP is `script-src 'self'`). The embed is driven with the
  postMessage protocol it uses internally: send `{"event":"listening","id":1,"channel":"widget"}` until `onReady`, then
  `{"event":"command","func":"playVideo"|"seekTo"|…}`; time comes from `infoDelivery` (interpolate between messages).
  `cc_load_policy=0` is not enough when the viewer's YouTube setting turns captions on → `unloadModule captions` + `cc` on ready / first play.
- YouTube auto-translated caption tracks (e.g. `th`) return HTTP 429 quickly — don't use them; translate with TranslateGemma.
  `yt.rs info()` hides auto tracks that are machine translations of the spoken language.
- yt-dlp warns "No supported JavaScript runtime" (deno) — metadata, subtitles and the ≤720p mp4 download still work (tested 2026-11-24).
  If YouTube breaks downloads later, bundling deno is the fix.
- **TranslateGemma prompt**: the GGUF chat template needs `content` as a list with `source_lang_code` / `target_lang_code`; llama-server's
  OpenAI endpoint won't pass those. Send the template's text raw to `/completion` (see `tr.rs`). Marking a word with [brackets] to get
  its translation inside a sentence is unreliable (kept 2 of 7) — the word card matches dictionary meanings against the sentence's translation instead.
- Translating each subtitle line alone loses context ("long trunks" → shorts). Accepted for now (ideas: translate groups).
- **sherpa-onnx C API**: the `#[repr(C)]` structs in `tts.rs` must match `c-api.h` of the bundled version (v2.0.3: vits, num_threads, debug,
  provider, matcha, kokoro{…, lang}, kitten, zipvoice, pocket, supertonic). Upgrading the DLL without updating them = crash / garbage.
  Load `onnxruntime.dll` by full path first. "kokoro-data-dir is deprecated" on stderr is harmless.
- `sherpa-onnx-offline-tts.exe` takes ~4.5 s per call (model load) and mangles Chinese in argv → use the C API, keep the model loaded.
- Kokoro v1.1 speaker ids: 0 af_maple, 1 af_sol, 2 bf_vale (English), 3+ Chinese voices (`VOICES` in words.js).
- **Dictionary forms**: Wiktionary has a page for some forms ("ran" = yarn) → `lookup_en` shows the lemma when the form's own page has no Thai.
- Readability is a classic script (`vendor/Readability.js` defines global `Readability`) — load it with a plain `<script>` before the module.
- Inline `onerror=` handlers are blocked by the CSP — attach listeners in JS (thumbnails).
- ffmpeg stream lines: the language is in `Stream #0:2(eng):` — parse only the part before the first `": "`, or "(srt)" becomes the language.
- Synthetic `KeyboardEvent` passed straight to a handler has `target = null` (`.closest` throws) — the `key:` test hook dispatches on `document.body`.
- `util::video_dir()` must not create the folder (about_info calls it every start → an empty `Videos\Prism LLearn` for users who never download).
- Downloads from my shell land in the user's real Videos folder (only AppData is virtualised) — clean up after tests.
- The page autosaves activity every 5 s while learning (state.json is small; keep it that way: lesson data goes to src\<id>.json).
- **whisper-server is shared by name with Prism VoiceOpen** — never `taskkill /IM whisper-server.exe` in tests; stop only processes under `prism-llearn` (PowerShell `Get-Process | ? Path -like '*prism-llearn*'`).
- whisper on the RX 6600: turbo ≈ 8× realtime; small is NOT faster; DTW (needs -nfa) and built-in VAD (CPU) are both slow — details in phase2-plan.md.
- **whisper speed on the RX 6600 (2026-11-25)**: turbo q5_0 ≈ 8–14× real time, small is NOT faster on the card (per-window cost
  dominates; turbo has only 4 decoder layers). DTW timestamps need flash-attn off → 3× slower; built-in silero VAD runs on the CPU
  (+8 s per 120 s); beam 5 = same speed but lost punctuation. → greedy, flash-attn on, our own loudness check skips quiet pieces.
  CPU (-ng): turbo ≈ 1× real time (the dialog says so; Fast mode ~3× quicker).
- whisper-server `verbose_json` "words" are BPE tokens, not words: a token starting with a space starts a new English word; Chinese
  tokens start a word at a CJK character. Token timestamps of the first word after music are often the piece start (no DTW).
- Server default `no_context=true` → pass the previous lines as `prompt` (Chinese: "以下是普通话的句子。" + previous → simplified).
- Live: `audio_ctx = seconds×50 + 96` makes an 8 s phrase ~0.5 s instead of ~2 s (whisper pads to 30 s otherwise).
- **Creating a WebviewWindow inside a synchronous Tauri command deadlocks on Windows** → `live_open` is `#[tauri::command(async)]`.
- A transparent window captured with PrintWindow shows black where it is see-through (test screenshots only).
- **Testing live subtitles must not listen to what the user plays**: `PRISM_LIVE_WAV=<16 kHz wav>` feeds a file instead (the speaker
  device is only opened and closed). Never play test sound through the speakers.
- **Never `taskkill /IM whisper-server.exe`**: Prism VoiceOpen runs one too. Our servers die with us (job object).
- yt-dlp `progress._percent_str` is "N/A" on Bilibili → the template also prints downloaded/total bytes (`util::dl_frac`).
- Bilibili downloads are slow (rate-limited); search (`bilisearch`) returns HTTP 412; some old BV links are geo-blocked.
- Bilibili thumbnails are `http://` → turned into https (CSP `img-src https:`).
- Opening a lesson before the queue resumed (2.5 s after start) showed saved partial AI lines + the re-sent pieces twice → the page
  asks Rust (`asr:result`) whenever a job is unfinished (`S.asrQ`) and resyncs if it doesn't know which piece comes next.
- **Don't patch JS regexes with sed**: a sed edit produced `/^http:///i` → the `//` became a comment and the whole page stopped
  loading. Use the Edit tool / Python, then `node --check` every file.

## Prism Shot link (2026-11-25)
- `src-tauri/src/llama_share.rs` is the same file in prism-shot — change both. Keep `-c` = `share::CTX` (a server with a
  smaller context is never borrowed).
- Testing: `PrismLLearnBuild\test\llrun.sh` (test copy in `app\bin-test\`, own AppData under `test\tenv\`,
  `PRISM_OFFSCREEN=1`). The old `run.sh` uses the real AppData path (virtualised in Claude's shell) and shows the window on
  the user's screen — prefer llrun.sh. `LL_LOCAL=<dir>` shares LOCALAPPDATA with Prism Shot's test env (shared-translator test).

- **GitHub Releases refuse files over 2 GB** → the translator GGUF (2.5 GB) is never in the release; `tools/stage-runtime.sh` drops `models/*.gguf` and the app downloads it (`tr::download`). Keep each release file under 2 GB (now ~1.3 GB).

## Bug hunt 2026-11-27
- **Never copy the current file to .bak blindly** before a save: if it is damaged, the good backup is gone after one autosave.
  `util::write_safe` only keeps a `.json` as .bak when it parses; loads go through `util::read_json_or_bak`.
- **curl downloads need `--fail`**, or a 4xx/5xx page is saved as the file — with `-C -` resume it becomes the first bytes of a
  "model". Check exact size + magic (`GGUF`) before accepting a model. (Prism Shot downloads the same model — check its code too.)
- **yt-dlp goes stale**: YouTube changes break old versions within weeks. `yt.rs` runs `yt-dlp -U` once per run on an unexplained
  failure; a successful update prints "Updated yt-dlp to …". Tests: `PRISM_NOYTUPDATE=1` so a test never changes the user's runtime.
- yt-dlp without `--socket-timeout` can wait for ever on a stalled connection (the page spinner never ends).
- `llrun.sh` needs `app/bin-test/` (exe + WebView2Loader.dll copied from app/bin) — it is NOT in .gitignore: delete it after tests.

## 2026-11-29 (voice, shortcuts, captions, reading)
- **sherpa-onnx ≥ 2.0 has no espeak-ng**: a word not in the lexicon is skipped ("OOV word skipped"), and a clip that is only
  that word FAILS → the page used to fall back to the first Windows voice = David (a man). English now goes through `g2p.rs` →
  `SherpaOnnxOfflineTtsGenerateWithConfig` with `phoneme_codepoints` (struct `GenCfg` must match c-api.h v2.0.3).
  Kokoro symbols: A=eɪ I=aɪ W=aʊ Y=ɔɪ O=oʊ, ᵊ ᵻ ɾ; stress mark right before the vowel. Only symbols in tokens.txt.
- Kokoro speaker ids: read them from the model (`speaker_names` / `id2speaker` strings inside model.onnx) — v1.1-zh: 0–2 English,
  3–57 zf (women), 58–102 zm (men). The old list called sid 50 a man; it is zf_086.
- Kokoro v1.0 on the CPU: ~3–4 s for a 130-letter sentence (4 threads) — read-aloud prepares the next 2 sentences ahead.
- runtime\tts\kokoro-en is +367 MB in the release (stage-runtime copies all of runtime) — keep every release file < 2 GB.
- **Shortcuts must use `keyOf(e)` (e.code), never e.key**: with the Thai layout K = "า", S = "ห", 1 = "ๅ", - = "ข".
  Test with `keycode:KeyK|า` (PRISM_ACT), not only `key:k`.
- YouTube json3 auto captions: the first seg of every event has no leading space — join with a space (not Chinese).
- `.lr.reading .cue.sent { display: flex }` (old reading list) beat `.book .cue.sent` — the book rules are `.lr .book …`.
- A dialog wider than 430 px needs `.modal-card:has(.x) { width: auto }`.
- Restoring a backup: the page must stop saving first (`lockSaves(true)`), or the next autosave writes the old state back.
- Reminder runs (`--remind`) never take the single-instance mutex (they only `OpenMutexW` to see if the app runs) and the main
  window is created in code (`"create": false` in tauri.conf.json), so a reminder never loads the app. Tests: `PRISM_NOTASK=1`
  (no Task Scheduler changes) + `PRISM_OFFSCREEN=1` (the card is off-screen).
- PRISM_ACT acts run again after a page reload — a restore test loops until the runner kills it (expected).
- Feeds: The Guardian marks pictures as `<media:content url width>` with no type; VOA puts them in `<enclosure type=image>`.

## Local AI models (2026-11-29)
- **Backslash escapes in `python - <<'EOF'` patches came out as real newlines** (`'\\n'` → a line break inside a JS string /
  regex and a Rust string) — write patch scripts with the Write tool (raw strings) or use Edit for anything with `
`; then
  `node --check` (copy to a .mjs first) / cargo check.
- VRAM: WMI `AdapterRAM` stops at 4 GB — read `HardwareInformation.qwMemorySize` under the display class key (models.rs `hw()`).
  Show it in GiB (8 GB card = 8176 MB; decimal shows "8.6 GB"). `PRISM_HW=<vram GB>,<ram GB>` pretends to be another PC.
- llama.cpp b12651: `-fit on -fitt 512` (no -ngl) keeps on the card what fits; `-rea off` + `chat_template_kwargs.enable_thinking=false`
  stops Qwen3.5 from thinking. The server log at default verbosity does not say how many layers were offloaded.
- Two llama-servers share the card: tr.rs `BUSY` and chat.rs `GEN` are always taken in the order BUSY → GEN (chat asks the
  translator to leave *before* locking GEN; the translator asks the chat model to leave before locking `SRV`, because `tr_state`
  is a sync command and must never wait for an answer).
- Hugging Face downloads stall now and then and curl exits 0 with a short file — always check the exact size (models.rs does).
- `sherpa-onnx-offline-tts.exe` garbles Chinese in argv (prints "??") — make voice samples with the Python package of the same
  version (venv in `%USERPROFILE%\PrismLLearnBuild\ttsenv`, sherpa-onnx 2.0.3).
- Voice packs are `.tar.bz2` — `%SystemRoot%\System32\tar.exe -xjf` unpacks them (no extra tool); check the "BZh" magic first.
  Baker's dataset (data-baker) is for non-commercial use only — fine for this free app, say so if the app is ever sold.
- Test downloads into a separate runtime: a folder with copies of the tts DLLs + directory junctions (`mklink /J`) to the real
  llama / dict / whisper / kokoro folders, `PRISM_RUNTIME` pointing there. **Remove the junctions with `rmdir` before deleting
  the folder** — `rm -rf` through a junction can delete the real files.
- Ask-AI tools (Qwen3.5 9B, llama.cpp b12651 — jinja is on by default, `tools` just works, also streamed as `delta.tool_calls`
  pieces): with a plain prompt the model answered questions about the learner's data from its imagination ("เรียนต่อเนื่องมา
  14 วัน"). The rules in agent.js `RULES` ("you can SEE NOTHING … any number you write without a tool result is made up")
  fixed it (20 / 20). Keep tools taking a *word*, not an id (it passed "apple" as card_id), and tell it to call add / delete
  straight away (it asked "ต้องการให้เพิ่มไหม" itself instead). Re-run a question set after changing RULES or the model.
- Lesson text from web pages reaches the model through tool results — treat it as untrusted: every tool that changes data
  must go through `ui.confirm` (the learner's button), never straight from the model.
- `extract.mjs` lists Thai strings that exist in *another* app's lang-en.js under "reuse" — those are still missing here
  ("บรรทัด {}", "หยุด" were Thai in the English UI). Add them too.
- select.js (from Prism Cam) listens for keys on `window` in the capture phase: call `startSelects()` BEFORE the app adds its
  own capture handlers, and use `stopImmediatePropagation`, or Esc / space reach the app too. A panel that rebuilds on a timer
  closes the open list — check `selectOpen()` first.
