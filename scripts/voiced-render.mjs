// One Studio Web — GitHub Actions voiced render (Finance).
// Runs in the `voiced-render` workflow only. It is NOT run on the
// build machine (no Chromium, no key there); the first real run
// happens in GitHub Actions. Every failure exits non-zero with a
// plain message naming the step.
//
// Inputs (environment, set by the workflow):
//   GEMINI_API_KEY  — repo secret, ONLY ever read from the secret.
//                     Never printed, never written to any file.
//   INPUT_PAYLOAD   — the dispatch payload JSON copied from the
//                     Finance section (itemsUr, itemsEn, channel).
//   INPUT_LANGUAGE  — 'ur' or 'en': which set to render.
//   INPUT_CHANNEL   — channel name for the video footer.
//
// What it does:
//   1. Calls Gemini TTS (same endpoint + model as js/gemini.js) once
//      per question and once per answer, with the secret key.
//   2. Serves this repo on http://127.0.0.1:8000 and opens it in
//      headless Chromium (Playwright).
//   3. Hands the pre-made WAVs to the page via window.__financeAudio
//      (the page's own automation hook — it decodes those instead of
//      calling Gemini from the browser, so no key ever enters the
//      page), clicks "Make Finance Video", and waits for
//      window.__financeRenderDone.
//   4. Writes the finished WebM to out/finance-video.webm, which the
//      workflow uploads as an artifact.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'out');
const OUT_FILE = path.join(OUT_DIR, 'finance-video.webm');
const PORT = 8000;

const TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const TTS_VOICE = 'Kore'; // same default voice as the browser path
const SAMPLE_RATE = 24000;

function fail(message) {
  console.error('voiced-render: FAILED — ' + message);
  process.exit(1);
}

// Gemini returns 16-bit PCM mono at 24000 Hz (base64). Wrap it in a
// WAV container, exactly like js/gemini.js pcmToWavBlob does.
function pcmToWav(base64) {
  const pcm = Buffer.from(base64, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function synthesize(text, apiKey) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(TTS_MODEL) + ':generateContent?key=' + encodeURIComponent(apiKey);
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } } }
      }
    })
  });
  if (!resp.ok) throw new Error('Gemini HTTP ' + resp.status);
  const json = await resp.json();
  const parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
  let audio = null;
  for (const p of parts) if (p.inlineData && p.inlineData.data) audio = p.inlineData.data;
  if (!audio) throw new Error('Gemini returned no audio');
  return pcmToWav(audio);
}

// Same speech text as js/finance.js — question, then answer+reason.
// (Duplicated here on purpose: this script runs in Actions, not in
// the page, so it cannot import the page's code.)
function questionSpeech(item, lang, index) {
  const prefix = lang === 'ur' ? 'Sawal ' + (index + 1) + '. ' : 'Question ' + (index + 1) + '. ';
  return prefix + item.question;
}
function answerSpeech(item, lang) {
  if (lang === 'ur') return 'Jawab: ' + item.number + '. ' + item.reason;
  return 'The answer is ' + item.number + '. ' + item.reason;
}

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.csv': 'text/csv', '.png': 'image/png'
};

function serveSite() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        if (urlPath === '/') urlPath = '/index.html';
        const file = path.join(SITE_ROOT, urlPath);
        if (!file.startsWith(SITE_ROOT)) { res.writeHead(403); res.end(); return; }
        const data = await readFile(file);
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      } catch (e) {
        res.writeHead(404); res.end('not found');
      }
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    fail('No Gemini key. Create the repo secret GEMINI_API_KEY first: ' +
      'repo > Settings > Secrets and variables > Actions > New repository secret, ' +
      'name GEMINI_API_KEY, value = your Gemini API key. Then re-run the workflow.');
  }
  let payload;
  try {
    payload = JSON.parse(process.env.INPUT_PAYLOAD || '');
  } catch (e) {
    fail('The payload input is not valid JSON. Copy it again from the Finance section (Copy payload) and re-dispatch.');
  }
  const lang = process.env.INPUT_LANGUAGE === 'en' ? 'en' : 'ur';
  const channel = (process.env.INPUT_CHANNEL || '').trim() || payload.channel || 'One Studio';
  const items = lang === 'en' ? (payload.itemsEn || []) : (payload.itemsUr || []);
  if (!items.length) fail('No finance items for language "' + lang + '" in the payload. Fill in that language set on the page first.');
  if (items.length < 8) console.log('voiced-render: warning — only ' + items.length + ' items (a video usually has 8–10). Rendering anyway.');
  console.log('voiced-render: ' + items.length + ' items, language ' + lang + ', channel "' + channel + '"');

  // 1. Voice: one Gemini call per question + one per answer.
  const audio = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    console.log('voiced-render: voice ' + (i + 1) + '/' + items.length + ' …');
    let qWav, aWav;
    try {
      qWav = await synthesize(questionSpeech(item, lang, i), apiKey);
    } catch (e) {
      fail('Gemini TTS failed on question ' + (i + 1) + ': ' + e.message +
        ' (check the key and the model; the secret itself is never printed).');
    }
    try {
      aWav = await synthesize(answerSpeech(item, lang), apiKey);
    } catch (e) {
      fail('Gemini TTS failed on answer ' + (i + 1) + ': ' + e.message);
    }
    audio.push({ question: qWav.toString('base64'), answer: aWav.toString('base64') });
  }
  console.log('voiced-render: voice done (' + audio.length * 2 + ' TTS calls)');

  // 2. Serve the site and render headlessly.
  const server = await serveSite();
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 480, height: 960 } });
    page.on('console', (msg) => { if (msg.type() === 'error') console.log('page error:', msg.text()); });
    await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => document.getElementById('finMakeBtn'), { timeout: 30000 });

    // Fill the Finance section from the payload (the same state the
    // page saves in localStorage), then hand over the pre-made voice.
    await page.evaluate(({ payload, lang, channel }) => {
      const toText = (list) => (list || []).map((it) => it.question + ' | ' + it.number + ' | ' + it.reason).join('\n');
      const state = {
        lang,
        channel,
        textUr: toText(payload.itemsUr),
        textEn: toText(payload.itemsEn)
      };
      localStorage.setItem('one-studio-web-finance-v1', JSON.stringify(state));
    }, { payload, lang, channel });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('finMakeBtn'), { timeout: 30000 });
    // Re-attach the voice after reload (page state does not survive it).
    await page.evaluate((audio) => { window.__financeAudio = audio; }, audio);
    // Select the right language tab, then render.
    await page.evaluate((lang) => {
      document.querySelectorAll('[data-fin-lang]').forEach((b) => {
        if (b.getAttribute('data-fin-lang') === lang) b.click();
      });
    }, lang);
    await page.evaluate(() => document.getElementById('finMakeBtn').click());
    console.log('voiced-render: rendering in headless Chromium …');
    await page.waitForFunction(() => window.__financeRenderDone, { timeout: 600000 });
    const done = await page.evaluate(() => window.__financeRenderDone);
    if (!done || !done.ok) fail('The in-page render failed: ' + ((done && done.error) || 'unknown error'));
    console.log('voiced-render: render done — ' + done.items + ' items, ' +
      (done.durationMs / 1000).toFixed(1) + 's video, finalized by ' + done.finalizedBy);
    const b64 = await page.evaluate(async () => {
      const buf = await window.__financeBlob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
      }
      return btoa(bin);
    });
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(OUT_FILE, Buffer.from(b64, 'base64'));
    console.log('voiced-render: wrote ' + OUT_FILE);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((e) => fail(e.message || String(e)));
