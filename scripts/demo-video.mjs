// Records the demo film from a real headless browser session of Replot.
// Run against a LIVE server (npm start with GEMINI_API_KEY): every reading in the
// film is a real model call. Captions and title cards are drawn into the page.
//   node scripts/demo-video.mjs <base-url> <out-dir> <chrome-executable>
// Output: <out-dir>/frames/*.jpg and <out-dir>/frames.txt (ffmpeg concat list).
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const [base, outDir, executablePath] = process.argv.slice(2);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const framesDir = path.join(outDir, 'frames');
await rm(framesDir, { recursive: true, force: true });
await mkdir(framesDir, { recursive: true });

const browser = await chromium.launch({ headless: true, executablePath });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2, colorScheme: 'light', locale: 'en-US', bypassCSP: true }); // only for the overlay captions
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__replot);
if ((await page.textContent('#mode')).trim() !== 'Live') throw new Error('Start the server in live mode.');

await page.addStyleTag({ content: `
  html { scroll-behavior: smooth; }
  #demo-cap { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 9000; max-width: 1300px; width: max-content;
    background: rgb(24 24 27 / .93); color: #f4f4f5; font: 500 23px/1.4 "Segoe UI", system-ui, sans-serif; padding: 12px 26px; border-radius: 10px;
    box-shadow: 0 10px 30px rgb(0 0 0 / .22); transition: opacity .25s ease; text-align: center; }
  #demo-cap:empty { opacity: 0; }
  #demo-card { position: fixed; inset: 0; z-index: 9500; background: #18181b; color: #f4f4f5; display: flex; flex-direction: column; justify-content: center;
    padding: 0 150px; font-family: Georgia, "Times New Roman", serif; transition: opacity .45s ease; }
  #demo-card h1 { color: #f4f4f5 !important; font-size: 84px; letter-spacing: -0.03em; margin: 0 0 22px; font-weight: 500; line-height: 1.05; }
  #demo-card h1 em { font-style: italic; color: #fbbf77; }
  #demo-card p, #demo-card li { font: 30px/1.45 "Segoe UI", system-ui, sans-serif; color: #c9c9cf; margin: 0 0 14px; max-width: 1250px; }
  #demo-card ul { padding-left: 30px; margin: 8px 0 0; }
  #demo-card .big { font-size: 44px; color: #f4f4f5; }
  #demo-card .mono { font-family: Consolas, monospace; color: #fbbf77; }
  #demo-ptr { position: fixed; z-index: 9200; width: 26px; height: 26px; border-radius: 50%; background: rgb(217 119 6 / .22); border: 2.5px solid #b45309;
    transform: translate(-50%, -50%); pointer-events: none; transition: left .6s cubic-bezier(.2,.8,.2,1), top .6s cubic-bezier(.2,.8,.2,1); left: 800px; top: 450px; }
` });
await page.evaluate(() => {
  document.body.append(Object.assign(document.createElement('div'), { id: 'demo-cap' }));
  document.body.append(Object.assign(document.createElement('div'), { id: 'demo-ptr' }));
});

const cdp = await ctx.newCDPSession(page);
const frames = [];
let n = 0;
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  const file = path.join(framesDir, `f${String(n++).padStart(5, '0')}.jpg`);
  frames.push({ file, t: metadata.timestamp });
  await writeFile(file, Buffer.from(data, 'base64'));
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

const wait = (ms) => page.waitForTimeout(ms);
const cap = (text) => page.evaluate((t) => { document.getElementById('demo-cap').textContent = t; }, text);
async function card(html, ms) {
  await page.evaluate((h) => { const c = document.createElement('div'); c.id = 'demo-card'; c.innerHTML = h; document.body.append(c); }, html);
  await wait(ms);
  await page.evaluate(() => { const c = document.getElementById('demo-card'); c.style.opacity = '0'; setTimeout(() => c.remove(), 500); });
  await wait(600);
}
async function scrollTo(sel, offset = 90) {
  await page.evaluate(({ s, o }) => { const el = document.querySelector(s); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - o, behavior: 'smooth' }); }, { s: sel, o: offset });
  await wait(900);
}
async function pointTo(sel, click = false) {
  const box = await page.locator(sel).first().boundingBox();
  if (!box) return;
  await page.evaluate(({ x, y }) => { const p = document.getElementById('demo-ptr'); p.style.left = `${x}px`; p.style.top = `${y}px`; }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await wait(700);
  if (click) await page.locator(sel).first().click();
}
async function readNow() {
  await pointTo('#read');
  const res = page.waitForResponse((r) => r.url().endsWith('/api/read'), { timeout: 120000 });
  await page.locator('#read').click();
  const r = await res;
  if (!r.ok()) throw new Error(`read failed: ${r.status()}`);
  await page.waitForFunction(() => !document.getElementById('results').hidden, null, { timeout: 20000 });
  await wait(500);
}

// 1. title and problem
await card('<h1>Re<em>plot</em></h1><p class="big">Chart descriptions you can check.</p><p>Gemini reads a chart image into a table. Replot shows you whether to trust that table.</p>', 5500);
await card(`<p>Charts usually arrive as pictures: a slide, a PDF figure, a screenshot in a post.</p>
  <p>A screen-reader user gets nothing from them unless someone writes alt text.</p>
  <p>A vision model can write it, but if it misreads one bar, it writes a confident, wrong description, and nobody can tell.</p>`, 10000);

// 2. live reading of a sample without printed values
await page.evaluate(() => window.scrollTo(0, 0));
await cap('Live mode: every reading in this video is a real Gemini call (gemini-3.5-flash-lite). This chart has no printed values.');
await pointTo('.sample[data-id="bus-riders"]', true);
await wait(2200);
await readNow();
await scrollTo('#original', 150);
await cap('Gemini reads the chart into a fixed table. Replot draws that table again, next to the original.');
await pointTo('#original');
await wait(2500);
await pointTo('#replot');
await cap('If a point were misread, the two pictures would disagree. You can see it without reading a single number.');
await wait(5000);

// 3. alt text and number check
await scrollTo('.card.desc', 110);
await cap('Alt text in two parts: the model writes the summary; code writes the data sentence from the table, so it cannot drift.');
await pointTo('#summary');
await wait(4500);
await pointTo('#data-sentence');
await wait(3500);
await cap('Every number in the summary is looked up in the table. Green: found. Red: not in the table.');
await pointTo('#summary mark');
await wait(4000);

// 4. truth and editing
const meanErr = await page.textContent('#score div:first-child b');
await cap(`Sample charts are drawn by the app, so the true values are known. This reading: mean error ${meanErr}.`);
await pointTo('#score');
await wait(4500);
const sep = page.locator('#table input[aria-label$=", Sep"]');
const before = await sep.inputValue();
const after = String(Math.round((Number(before) + 10) * 10) / 10);
const inSummary = (await page.textContent('#summary')).includes(before);
await pointTo('#table input[aria-label$=", Sep"]');
await cap(`Now break it on purpose: change September from ${before} to ${after}.`);
await sep.click();
await sep.fill('');
await sep.pressSequentially(after, { delay: 120 });
await wait(1200);
await cap(inSummary
  ? `The score drops, the cell is marked, and "${before}" in the summary turns red: it is no longer in the table.`
  : 'The score drops and the cell is marked; any summary number that no longer matches the table turns red.');
await pointTo('#score');
await wait(3000);
await pointTo('#summary');
await wait(3500);
await scrollTo('#replot', 150);
await cap('The replot moves too: the September point now sits far above the original.');
await wait(4500);

// 5. an uploaded chart that is harder
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await wait(900);
await cap('A harder chart, made with matplotlib: no gridlines, ticks only at 0, 50 and 100.');
await pointTo('#drop');
await page.setInputFiles('#file', path.join(root, 'public/samples/stress/bars_no_grid.png'));
await wait(1500);
await readNow();
await scrollTo('#original', 150);
const truth = [65.1, 88.3, 77.9, 31.1, 37.5]; // drawn by scripts/stress.py (seed 7)
const got = await page.$$eval('#table input', (xs) => xs.map((x) => Number(x.value)));
const worst = Math.max(...truth.map((t, i) => Math.abs((got[i] ?? NaN) - t) / Math.max(...truth) * 100));
await cap(`True values: ${truth.join(', ')}. Gemini read: ${got.join(', ')}. Worst value ${worst.toFixed(1)} % off.`);
await wait(6500);
const hasCaveat = await page.$eval('#caveats', (e) => e.textContent.trim().length > 0);
await scrollTo(hasCaveat ? '#caveats' : '#summary', 200);
await cap(hasCaveat
  ? 'And it says so itself: the caveats show it estimated from the axis. Uncertainty is shown, not hidden.'
  : 'Without the true values, the side-by-side replot is how you would spot this.');
await pointTo('#caveats');
await wait(5500);

// 6. benchmark, live
await page.evaluate(() => window.scrollTo(0, 0));
await cap('The benchmark draws fresh charts from random data and scores every reading. Here, 6 charts, live.');
await pointTo('#tab-bench', true);
await wait(1500);
await page.selectOption('#bench-n', '6');
await pointTo('#bench-run', true);
await page.waitForFunction(() => /Done/.test(document.getElementById('bench-status').textContent), null, { timeout: 240000 });
await wait(1000);
await pointTo('#bench-summary');
const passed = await page.textContent('#bench-summary b');
await cap(`This run: ${passed} passed. The recorded 12-chart run: 12/12. Clean charts are easy; the no-gridline chart above is where it slips.`);
await wait(6500);

// 7. how it works
await cap('');
await pointTo('#tab-how', true);
await wait(1500);
await cap('How it works and known limits are written into the app: estimates, pie and stacked charts, log scales, claims vs numbers.');
await wait(6000);
await cap('');

// 8. close
await card(`<h1>Don't trust the reading.<br><em>Check it.</em></h1>
  <ul><li>Gemini reads the chart into a schema-checked table</li>
  <li>Replot redraws it beside the original</li>
  <li>Alt text from the table; summary numbers checked against it</li>
  <li>Copy alt text, CSV or an accessible HTML table</li></ul>
  <p style="margin-top:30px" class="mono">replot-one.vercel.app &nbsp;·&nbsp; github.com/lutimize/replot</p>`, 8500);

await cdp.send('Page.stopScreencast');
await wait(300);
const lines = [];
for (let i = 0; i < frames.length; i++) {
  const dur = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - frames[i].t) : 0.5;
  lines.push(`file '${path.basename(frames[i].file)}'`, `duration ${dur.toFixed(4)}`);
}
lines.push(`file '${path.basename(frames.at(-1).file)}'`);
await writeFile(path.join(framesDir, 'frames.txt'), lines.join('\n'));
console.log(JSON.stringify({ frames: frames.length, seconds: Math.round(frames.at(-1).t - frames[0].t), errors }));
await browser.close();
