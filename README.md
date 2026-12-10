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

## Finance "Number Questions" (2026-12-10)

- **Finance section** — one video = 8–10 short questions, each a
  different topic; question → big number → one line reason. Two
  language sets, same template: Urdu/Roman + rupees and English +
  dollars (switchable). Navy bg #0a2346, gold #f0b428, white text.
  Top pill "Sawal 1/8" / "Question 1/8", question screen, answer
  screen with the HUGE number, reason line below, channel name footer
  (editable field). Input is one `question | number | reason` line
  per item, per language set. Silent preview works without a key;
  with a Gemini key the voice reads question then answer+reason.
  Design upgraded 2026-12-10 (owner: NOT plain): radial gold glow,
  dot pattern, double gold frame with corner ornaments, gradient pill,
  progress dots, gold-framed number card with a gradient number —
  same navy/gold/white palette, same structure.
  This is the template only — the first video's 8 questions are a
  separate step; no questions are invented here.
- **Voiced render (GitHub Actions)** — the browser preview is silent
  without a key, and the key must NEVER live in the browser, in chat,
  or in code. It lives ONLY as a GitHub Actions secret in this repo:
  1. Owner, once: repo → Settings → Secrets and variables → Actions
     → New repository secret → name `GEMINI_API_KEY`, value = your
     Gemini API key.
  2. On the page, fill in the finance items and press "Copy payload".
  3. Actions tab → "Voiced render (Gemini TTS)" → Run workflow,
     paste the payload, pick the language set and channel name, Run.
  4. The job calls Gemini TTS with the secret (one call per question
     + one per answer), renders the video headlessly in Chromium with
     that voice, and uploads the WebM as an artifact named
     `finance-video`. The workflow reads the secret only as
     `${{ secrets.GEMINI_API_KEY }}`. See `.github/workflows/voiced-render.yml`
     and `scripts/voiced-render.mjs`. The first run happens in GitHub
     Actions — it was not run end-to-end on the build machine (no
     Chromium, no key there).

## Top 100 long-list MCQ template (2026-12-10)

- **"Top 100" template** — the long-list MCQ format of the owner's
  "Top 100 Most Repeated Pakistan Study Questions" video (format only,
  NOT its questions/content): one video of 50–100 questions, a
  full-width header bar with an editable video title, a gold
  "Q n/100" counter pill, a long-list progress bar, stacked options,
  and the same FAST_GREEN correct-answer reveal as the other
  templates. Question count now goes to 100 (was 50). Works with CSV
  import and the existing bank; Urdu and English questions render
  unchanged; narration uses the existing path. How it differs from the
  other quiz templates: the header bar + counter + long-list progress
  are structural, not just colours — the other templates show
  "Question N of M" in a plain top bar and are built for ~10
  questions, while Top 100 is built for a 50–100 question run.

## Files

- `index.html` — the whole UI (New Video, Bank, Settings).
- `css/style.css` — styles, follows the approved mock.
- `js/bank.js` — CSV import/export, bank storage, sample set.
- `js/finance.js` — Finance "Number Questions" items (parse, labels,
  speech text) — navy #0a2346 / gold #f0b428 template, Urdu+English sets.
- `.github/workflows/voiced-render.yml` — GitHub Actions voiced render
  (Gemini TTS with the `GEMINI_API_KEY` repo secret → WebM artifact).
- `scripts/voiced-render.mjs` + `scripts/package.json` — the Actions
  render script (TTS calls, headless Chromium render, artifact file).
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
