// Headless checks and screenshots of the running app.
//   node scripts/capture.mjs <base-url> <out-dir> <chrome-executable> [--fake-live]
// --fake-live replaces /api/status and /api/read with a hand-made test reading
// (deliberately one value wrong and one number in the summary not in the table)
// so the live code path can be checked without a key. Those screenshots are
// test fixtures: never use them as evidence of what the model does.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const [base, outDir, executablePath] = process.argv.slice(2);
const fakeLive = process.argv.includes('--fake-live');
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); };

async function run(viewport, tag) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: 'light', locale: 'en-US' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  if (fakeLive) {
    await page.route('**/api/status', (r) => r.fulfill({ json: { mode: 'live', model: 'TEST-FIXTURE' } }));
    await page.route('**/api/read', (r) => r.fulfill({ json: {
      reading: {
        is_chart: true, chart_type: 'bar', title: 'Library visits by weekday', x_label: 'Day', y_label: 'Visits', unit: 'visits', log_scale: false,
        categories: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        series: [{ name: 'Visits', values: null }], values_source: 'printed_labels',
        summary: '', caveats: ['TEST FIXTURE, not model output.'],
      },
      meta: { model: 'TEST-FIXTURE', ms: 1234, at: new Date().toISOString() },
    } }));
  }
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__replot);
  if (fakeLive) {
    // Build the fixture from the sample's true values, then break one value and add a stray number.
    await page.unroute('**/api/read');
    await page.route('**/api/read', async (r) => {
      const s = await page.evaluate(() => window.__replot.state.current.sample);
      const vals = [...s.series[0].values];
      vals[2] = Math.round(vals[2] * 0.8);
      const hi = Math.max(...vals);
      const day = s.categories[vals.indexOf(hi)];
      await r.fulfill({ json: {
        reading: {
          is_chart: true, chart_type: s.chart_type, title: s.title, x_label: s.x_label, y_label: s.y_label, unit: s.unit, log_scale: false,
          categories: s.categories, series: [{ name: s.series[0].name, values: vals }], values_source: 'printed_labels',
          summary: `TEST FIXTURE. Visits peak on ${day} at ${hi} and the week totals 1234.`, caveats: ['TEST FIXTURE, not model output.'],
        },
        meta: { model: 'TEST-FIXTURE', ms: 1234, at: new Date().toISOString() },
      } });
    });
  }
  await page.screenshot({ path: `${outDir}/${tag}-1-start.png`, fullPage: false });

  await page.click('.sample[data-id="weekday-visits"]');
  await page.click('#read');
  await page.waitForSelector('#results:not([hidden])');
  await page.waitForTimeout(200);
  const score1 = await page.textContent('#score');
  check(`${tag}: results shown`, true, score1);
  const origin = await page.evaluate(() => window.__replot.state.origin);
  if (origin === 'source') check(`${tag}: demo source data scores 0.0 %`, /0\.0 %/.test(score1), score1);
  await page.screenshot({ path: `${outDir}/${tag}-2-read.png`, fullPage: true });

  // Edit one value: the score and replot must react.
  const first = page.locator('#table tbody input').first();
  await first.fill('999');
  await page.waitForTimeout(100);
  const score2 = await page.textContent('#score');
  check(`${tag}: editing a value changes the score`, score2 !== score1, `${score1} -> ${score2}`);
  const off = await page.locator('.truth.off').count();
  check(`${tag}: edited cell is marked off`, off >= 1, String(off));
  if (fakeLive) {
    const marks = await page.$$eval('#summary mark', (ms) => ms.map((m) => `${m.textContent}:${m.className}`));
    check(`${tag}: stray number flagged`, marks.includes('1234:check'), marks.join(' '));
  }
  await page.screenshot({ path: `${outDir}/${tag}-3-edited.png`, fullPage: true });

  // Other sample types render without errors.
  for (const id of ['bus-riders', 'recycling', 'energy']) {
    await page.click(`.sample[data-id="${id}"]`);
    await page.click('#read');
    await page.waitForSelector('#results:not([hidden])');
  }
  await page.screenshot({ path: `${outDir}/${tag}-4-grouped.png`, fullPage: true });

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${tag}: no horizontal overflow`, overflow <= 0, String(overflow));

  for (const t of ['bench', 'how']) {
    await page.click(`#tab-${t}`);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${outDir}/${tag}-5-${t}.png`, fullPage: true });
    const of2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${tag}: ${t} tab no overflow`, of2 <= 0, String(of2));
  }
  check(`${tag}: no console errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

await run({ width: 1280, height: 800 }, 'desktop');
await run({ width: 375, height: 812 }, 'mobile');
await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  [${r.detail}]` : ''}`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
