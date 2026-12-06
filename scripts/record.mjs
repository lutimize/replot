// Records real model readings so the keyless demo can replay them.
// Start the server WITH a key first (npm start with GEMINI_API_KEY set), then:
//   node scripts/record.mjs http://127.0.0.1:8787/ <chrome-executable> [--bench=12]
// Writes public/samples/<id>.json for every bundled sample, public/samples/benchmark.json
// when --bench is given, and lists them in public/samples/index.json.
// Cost: one model call per sample plus one per benchmark chart.
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { SAMPLES } from '../public/lib/core.js';

const [base, executablePath] = process.argv.slice(2);
const benchN = Number((process.argv.find((a) => a.startsWith('--bench=')) || '').slice(8)) || 0;
const dir = new URL('../public/samples/', import.meta.url);

const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage();
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__replot);
if ((await page.textContent('#mode')).trim() !== 'Live') throw new Error('The server is in demo mode. Start it with GEMINI_API_KEY set.');

const recorded = [];
for (const s of SAMPLES) {
  const res = page.waitForResponse((r) => r.url().endsWith('/api/read'), { timeout: 180000 });
  await page.evaluate((id) => { window.__replot.chooseSample(id); return window.__replot.read(); }, s.id);
  const r = await res;
  if (!r.ok()) { console.error(`${s.id}: ${r.status()} ${await r.text()}`); continue; }
  const body = await r.json();
  await writeFile(new URL(`${s.id}.json`, dir), `${JSON.stringify({ reading: body.reading, meta: { ...body.meta, recorded: true } }, null, 2)}\n`);
  recorded.push(s.id);
  console.log(`${s.id}: recorded (${body.meta.model}, ${body.meta.ms} ms)`);
}

let benchmark = false;
if (benchN) {
  const out = await page.evaluate((n) => window.__replot.runBench(n), benchN);
  await writeFile(new URL('benchmark.json', dir), `${JSON.stringify(out, null, 2)}\n`);
  benchmark = true;
  const ok = out.rows.filter((r) => !r.error);
  console.log(`benchmark: ${out.rows.length} charts, ${ok.filter((r) => r.pass).length}/${ok.length} passed`);
}
await writeFile(new URL('index.json', dir), `${JSON.stringify({ recorded, benchmark }, null, 2)}\n`);
await browser.close();
