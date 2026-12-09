# One Studio Web — v1

A free, static, plain HTML/CSS/JS version of One Studio. No build step, no
server, no paid service. Runs from any static host (Cloudflare Pages free /
GitHub Pages) and from a local file server (`python3 -m http.server`).

## Run it

```
python3 -m http.server 8000
# open http://localhost:8000/
```

## What v1 does

- **New Video screen** — same simple design as the approved app mock
  (v0.16.51): subject field, grouped card (Topic / Questions / Design
  Template), collapsed "More settings" (format, narration switches),
  Preview + Make Video. English UI.
- **Question bank** — CSV import (same header as the app CSVs) + a built-in
  sample set of 10 Class 9 Chemistry questions, so it works with no import.
  Bank is saved in the browser (localStorage).
- **Voice** — Gemini TTS key field in Settings. The key stays in the browser
  only and is sent to Google only when making a voice. Same narration rules
  as the app: question + options by name + answer; formula names spoken,
  never raw formulas; bond options spoken as names (C-C → carbon-carbon,
  Cl-Cl → chlorine-chlorine, O-O → oxygen-oxygen, F-F → fluorine-fluorine).
- **Render in browser** — canvas frames + voice, joined into a downloadable
  video (MediaRecorder WebM). 1080×1920 vertical, question card, options,
  countdown, correct-answer highlight. Progress shown during render; render
  time measured and reported.
- **Preview** — play the rendered video in the page before download.

## Files

- `index.html` — the whole UI (New Video, Bank, Settings).
- `css/style.css` — styles, follows the approved mock.
- `js/bank.js` — CSV import/export, bank storage, sample set.
- `js/narration.js` — spoken-text rules (formula names, bonds, math) ported
  from the app's FormulaBox/NarrationGuard.
- `js/gemini.js` — Gemini TTS client (model chain, key check, PCM decode).
- `js/render.js` — canvas renderer + MediaRecorder/WebCodecs recorder.
- `js/app.js` — wiring: pickers, settings, render flow.
- `samples/chem9-sample.csv` — the sample set as a CSV, for import testing.

## Limits (v1)

- English UI only (Urdu quiz labels are kept where the bank has them).
- No Gemini key on the build machine, so the voice path is code-reviewed +
  request-shaped, not live-tested here; videos render video-only when no key
  is set (no silent audio track — FIX2 below), and the report says so plainly.
- Render is real-time (canvas capture runs at 1x speed): a 1-question video
  (~12.6s long) rendered in ~13.2s in the stubbed-DOM harness on the build
  machine; a 10-question video takes roughly 2.5–3 minutes. Real-browser
  numbers (Chrome, with a Gemini key) are still to be measured by Cooper.
- WebM only (MediaRecorder). No MP4 in v1 — the browser has no MP4 muxer.
- 2026-12-09 phone-browser fix (FIX-WEB-RENDER-EMPTY-FILE): Cooper's live
  test on the owner's phone in-app browser (1 question, silent, ~16s)
  rendered a 0-byte file that the app reported as "Video ready". Cause:
  the render canvas was detached from the document, so the browser
  captured no frames and the encoder emitted no chunks. Fixed: canvas
  attached to the DOM while recording, warm-up frame, AudioContext
  resume (video-only + wall clock if suspended), wider mimeType
  fallbacks, 4-second no-data watchdog, and an empty-blob guard that
  rejects instead of reporting success. Harness 4/4 pass; live
  phone-browser re-test still pending with Cooper.
- 2026-12-10 phone-browser fix (FIX2-WEB-RENDER-HANGS-AT-END): Cooper's
  live re-test of the empty-file fix hit a new symptom — the render
  reached "Rendering question 1 of 1 — answer (16s / 16s)", progress bar
  full, then hung forever; the recorder's onstop never fired in the
  owner's phone browser. Fixed: requestData() before stop(), a guarded
  stop(), an 8s finalize fallback that settles from the chunks that
  arrived, a hard overall deadline (video length + 30s) so the page never
  hangs silently, live diagnostics in the progress line (chunks, KB,
  recorder state), and video-only recording when there is no voice (a
  silent audio track appears to stall the muxer in that browser). Harness
  7/7 pass; live phone-browser re-test still pending with Cooper.
- No headless browser on the build machine, so the render was verified in a
  stubbed-DOM harness (`/tmp/test-one-studio-web.js` pattern), not in real
  Chrome. Open `index.html` in Chrome/Firefox and press Preview to check it.
