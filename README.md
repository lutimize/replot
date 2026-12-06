# Replot

**Chart descriptions you can check.**

Charts reach people as pictures: a screenshot in a slide deck, a figure in a PDF, an image in a news story. A screen-reader user gets nothing from them unless someone wrote alt text, and anyone who needs the numbers behind a chart has to squint at gridlines. Vision models can now read a chart into a table, but a reading you cannot check is risky: a model that misreads one bar writes a confident, wrong description.

Replot makes the reading checkable.

1. **Read.** Gemini reads the chart image into a fixed schema: chart type, title, axis labels, unit, categories, one value per category per series, whether the values were printed on the chart or estimated from gridlines, a short summary and caveats.
2. **Replot.** The table is drawn again, in a plain style, next to the original. A misread bar or a missing series is visible at a glance.
3. **Describe.** The alt text has two parts. The model writes the summary (what the chart is about, the main pattern). Code writes the data sentence from the table, so it always matches the numbers on screen.
4. **Check.** Every number in the summary is looked up in the table. Numbers that are not there are marked, because they may be totals, differences, or misreadings. Edit any value and the replot, data sentence and marks update at once.
5. **Measure.** Sample charts and the benchmark are drawn by code from random data, so the true values are known. Each reading is scored against them (error as a share of the tallest value).

Export: copy the alt text, CSV (spreadsheet formulas neutralised), or an accessible HTML `<table>` with caption and header scopes.

## Run it

```bash
npm install
npm start              # http://127.0.0.1:8787, demo mode (no key, no model calls)
npm test               # 26 tests, no network
```

Live mode reads any chart you upload, drop, or paste:

```bash
echo GEMINI_API_KEY=... > .env   # free key from aistudio.google.com; never commit this file
npm start
```

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Turns on live mode. Without it the server never calls a model. |
| `REPLOT_MODEL` | `gemini-3.5-flash-lite` | Model used for readings. |
| `REPLOT_DAILY_LIMIT` | `150` | Readings per day for the whole server (protects a public demo key). |
| `REPLOT_PER_IP_HOUR` | `30` | Readings per address per hour. |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Use `HOST=0.0.0.0` on a host such as Render. |

### Demo mode

Without a key, the six sample charts still work. If real readings have been recorded (below), demo mode replays them, clearly labelled with the model and date. If not, it shows the sample's own source data, labelled "no model was called", so the replot, table editing, number marks and scoring can still be tried.

Record real readings once with a key (one call per sample, plus one per benchmark chart):

```bash
npm start   # with GEMINI_API_KEY set
node scripts/record.mjs http://127.0.0.1:8787/ "<path to chrome or chrome-headless-shell>" --bench=12
```

This writes `public/samples/<id>.json`, `public/samples/benchmark.json` and `public/samples/index.json`.

## Recorded results (2026-12-06, `gemini-3.5-flash-lite`, free tier)

- Six samples: all read correctly; the worst single value was 0.4 % off (bus riders, read from gridlines).
- In-app benchmark, 12 charts: 12/12 passed, chart type right 12/12, median error 0.0 % both with printed values and from gridlines, worst value 0.8 %, 1.9 to 3.0 s per chart.
- These charts are clean and their values sit on a 0.5 or 1 step, so the benchmark is easy. `scripts/stress.py` draws three harder charts with matplotlib (no gridlines, 24 thin bars, two overlapping lines, values with one decimal) and reads them through `/api/read`:
  - no gridlines, ticks only at 0/50/100: mean error 1.0 %, worst 1.9 % (88.3 read as 90; the model rounded to whole numbers and said so in a caveat)
  - 24 bars: mean 0.1 %, worst 0.3 %
  - two overlapping lines: 0.0 %
- Results and images: `public/samples/stress/`.
- Larger Gemini models (`gemini-3.8-flash`, `gemini-3.5-flash`) did not answer within 90 s on the free tier on the recording day, so the recordings use Flash-Lite.

## How it is built

```
browser                                         server (Node, no framework)             Gemini
-------                                         ---------------------------             ------
sample chart drawn on <canvas> from known data
or uploaded image  --- {image: data URL} --->   check type/size, budget
                                                generateContent + JSON schema --->  reading
                                                (answer checked again with Zod)
normalizeReading(): caps, aligns, flags  <----  reading + model/time
replot, data sentence, number check, score (all in public/lib/core.js)
```

- `public/lib/core.js`: synthetic chart generator (seeded), `normalizeReading`, `scoreReading`, `dataSentence`, `checkClaims`, CSV / HTML export. Runs in the browser and in Node tests.
- `public/lib/draw.js`: canvas renderer for source charts (two styles) and the replot.
- `server/ai.js`: the single Gemini call (`@google/genai`, JSON-schema structured output, answer validated again with Zod; safety blocks are reported as refusals).
- `server/handler.js`: `GET /api/status`, `POST /api/read` (PNG/JPEG/WebP/GIF data URLs up to 5 MB, 7 MB body cap, per-IP and daily budget).
- `server/dev.js`: static files + API, CSP and security headers.
- `scripts/capture.mjs`: headless checks and screenshots (1280 px and 375 px; overflow, console errors, edit reactions). `--fake-live` swaps in a hand-made test reading to exercise the live path without a key; those screenshots are test fixtures, not model output.

## Limits

- Values without printed labels are estimates; accuracy depends on gridline spacing.
- Pie, stacked and scatter charts are read but replotted as bars or lines.
- Log scales, broken axes and dual y-axes are noticed only if the model notices them.
- The number check finds numbers, not claims: "rose sharply" is not checked. A correct total or difference is marked too, because it is not a value in the table.
- Uploaded images go to Google's Gemini API to be read; on the free tier Google may use inputs to improve its products. The app stores nothing.
- Sample and benchmark charts are synthetic and drawn by this app; real-world charts are messier.

## Credits

- Model: Gemini (`gemini-3.5-flash-lite`, Gemini API) via `@google/genai`. Schema validation: `zod`. Headless checks: `playwright-core`.
- No datasets: all sample data is generated by `makeSample()`.
- AI assistance: the code and copy were written with Claude Code (AI coding assistant) during the event.

## License

MIT
