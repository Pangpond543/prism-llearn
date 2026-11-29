#!/usr/bin/env bash
# Copies app/bin/runtime next to the exe for a release (called by ../tools/release/tauri-release.sh with the target
# folder) — WITHOUT the translator model (models/*.gguf, 2.5 GB: over GitHub's 2 GB per-file limit; the app downloads it
# from Hugging Face when the user presses "โหลดตัวแปล" on Home, see tr::download). Everything else ships:
# yt-dlp, ffmpeg, llama.cpp, Kokoro voices, dictionaries, whisper.cpp + its models.
set -euo pipefail
OUT="$1"
mkdir -p "$OUT"
cp -r app/bin/runtime/. "$OUT/"
rm -f "$OUT"/models/*.gguf "$OUT"/models/*.part "$OUT/whisper/whisper-cli.exe"
# AI models and the extra Chinese voices are downloaded by the app (models.rs) — never shipped, even when this PC has them
rm -f "$OUT"/models/*.onnx "$OUT"/models/*.bz2
rm -rf "$OUT/tts/matcha-icefall-zh-baker" "$OUT/tts/vits-melo-tts-zh_en"
du -sh "$OUT"
