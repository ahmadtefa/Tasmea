# Tasmea full rebuild — working notes (for the build agent)

This file is the persistent state of the full-feature rebuild. The user asked for
ONE final release only when everything is done (no interim builds, no user pings).
Release discipline and the full feature list live in the parent task message; keep
this file updated at every commit so any future run can resume without re-discovery.

## Repo / release facts
- Push: git over HTTPS, credential helper reads /home/sandbox/.vault/github-token-2ddc96/password
  (vault login "GitHub token", sandbox access pre-approved).
- Live: https://khaledabdelsame84-create.github.io/Tasmea/ (Pages from main, root index.html).
- CI (.github/workflows/android.yml) triggers only on android_app/**, windows_installer/**,
  workflow changes -> index.html commits do NOT trigger builds and do not notify anyone.
  Final release: touch android_app (e.g. bump a version comment) so CI rebuilds APK+setup.exe+release.
- sw.js CACHE name must be bumped with every shipped index.html change.
- Icon is FINAL (ornate green mushaf + headphones, theme #0a3026). Do not change.

## Design decision (user-delegated, then user-amended)
- THREE selectable themes in Settings, shared DOM/logic, CSS-class skins:
  A "ورقة المصحف" (warm mushaf paper, gold ayah numbers), B "ليل الفجر" (night-green,
  glowing current word, gold mic), C "المسار" (default: green header, per-ayah progress
  strip, accuracy ring, white ayah card, big primary mic button, bottom tabs).
- Bottom tabs: تسميع / تقدّمي / اختبار / إعدادات. Theme choice persists (localStorage).
- Settings screen also carries the qira'a selector (Hafs/Warsh), per user.

## Feature list (from parent brief, all required before release)
1. Redesign keeping ALL existing logic (recognition, surah auto-fill range, auto-advance, khatma msg).
2. Comprehensive settings (riwaya, theme, reciter, offline downloads, session options,
   mistake-review options, reset/clear data).
3. Test mode: hide text until asked, repeat missed ayahs.
4. Mistake log persisted across sessions + spaced-repetition review.
5. Session report (ayahs recited, mistakes, score) + browsable history.
6. Self-correcting error feedback (said vs correct + how to fix, Husary replay for that spot).
7. Grading: numeric score + percentage per surah and per session.
8. Mutashabihat test (data: build/mutashabihat.json, 1413 pairs, generated from the
   embedded Hafs text by word-overlap >= 50% on content words; verify samples before ship).
9. Final test over chosen surah/scope.
10. Progress evaluation over time + personalized suggestions from mistake history.
11. Qira'at: Hafs (default; Husary audio + word timings) and Warsh (data READY, see below).
    Other riwayat: list as "قريبًا" only. UI must note listen-from-word unavailable for Warsh.
12. Offline mode: download Al-Husary per-ayah audio per surah; app fully offline
    (everyayah sends CORS *, so Cache API works; sw must serve cached cross-origin audio).
13. Tajweed/tashkeel prototype: honest, experimental label; compare timing patterns vs
    Husary word timings (no audio DSP); never present guesses as rulings.

## Warsh data (DONE, verified 2026-12-03)
Sources:
- Text + numbering map: github.com/kmbenjel/musammi data/riwayat/warsh/{data.json,to_hafs.json}
  (6214 Madani-numbered ayahs; to_hafs.json maps "s:a" (Madani) -> global Kufi ayah id 1..6236).
  NOTE: machine-generated Warsh orthography (contains U+06D2 ے etc.), NOT the Madani mushaf
  print. Known limitation found: writes نُنشِرُهَا at 2:259 where classical Warsh reads
  نُنْشِزُهَا. ملك يوم الدين (1:4 Kufi) and مُصَيْطِرٍ (88:22) are correct. Treat as good
  beta-quality text; flag in final report.
- Audio: everyayah.com/data/warsh/ three reciters. Numbering verified by per-surah file
  counts for ALL 114 surahs + faster-whisper transcription of samples:
  - warsh_ibrahim_aldosary_128kbps: Kufi numbering, all 114 counts match Hafs counts.
    001001=basmala, 001004 = "ملك يوم الدين" (whisper). USE DIRECT Kufi file numbers.
  - warsh_yassin_al_jazaery_64kbps: Kufi numbering, all 114 match. 001004 = ملك (whisper).
  - warsh_Abdul_Basit_128kbps: MADANI numbering except surahs 26 and 67 (Kufi there).
    001001 = الحمد (no basmala), 001003 = ملك يوم الدين (whisper). Use build/ab_map.json:
    kufi ayah -> his file number (0 = no separate file: Fatiha 1:1 basmala).
- Cross-check passed: whisper of aldosary 002259 == Abdul Basit 002258 (same ayah content),
  exactly the Kufi/Madani offset to_hafs.json predicts (Madani 2:258 = Kufi 2:259).
- build/warsh.json: complete Kufi-numbered Warsh text, 114 surahs, 6236 ayahs, no holes
  (80 Kufi-only split ayahs rebuilt by DP word-alignment; basmala of Al-Fatiha = Hafs text).
- build/ab_map.json: per surah {kufi_ayah: madani_file_number} for Abdul Basit.
- Cross-source text agreement: musammi data.json == Tanzil-parsed Warsh (Yousr-Allah repo).
- Husary Hafs audio: everyayah.com/data/Husary_64kbps/SSSAAA.mp3 (CORS *, cacheable).
- Word timings TM[] (Husary, from quran.com API v4 recitation 6) exist ONLY for Hafs.

## Build layout (planned; builder assembles root index.html)
- build/hafs.json (Q), build/timings.json (TM), build/warsh.json, build/ab_map.json,
  build/mutashabihat.json — data, done.
- build/src/*.js|css|html + build/build.py — app source (WIP), assembles single-file
  index.html (same delivery shape as v15). Old engine (norm/wlev/step/handleErr/
  pause-resume/wake-lock) ports over unchanged where possible — see git history v15.

## Status / next steps
- [x] Warsh verification + data assets
- [x] Mutashabihat dataset
- [ ] App rewrite (structure + themes + all features) — IN PROGRESS
- [ ] sw.js offline-audio support + cache bump
- [ ] Browser verification (phone size screenshots, light/night/all 3 themes, each feature)
- [ ] Final: bump sw cache, trigger CI, verify release build-7 APK+exe, final report
