import {
  SAMPLES, sampleById, makeSample, normalizeReading, scoreReading, dataSentence, checkClaims,
  toCSV, toHTMLTable, sourceAsReading, fmt,
} from './lib/core.js';
import { drawChart, SOURCE_SUBTITLE } from './lib/draw.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const k of kids) n.append(k);
  return n;
};
const KIND = { bar: 'Bar', line: 'Line', grouped_bar: 'Grouped bar', stacked_bar: 'Stacked bar', scatter: 'Scatter', pie: 'Pie', other: 'Other' };

const state = {
  mode: 'demo',
  current: null, // { kind: 'sample', sample, image } | { kind: 'upload', name, image }
  reading: null,
  origin: null, // 'live' | 'recorded' | 'source'
  meta: null,
  issues: [],
  bench: null,
};

// ---------- rendering a sample chart to an image ----------
function renderSampleImage(sample) {
  const c = document.createElement('canvas');
  c.width = 960;
  c.height = 600;
  drawChart(c, sample, { style: sample.style, showLabels: sample.showLabels, subtitle: SOURCE_SUBTITLE });
  return c.toDataURL('image/png');
}

// ---------- status ----------
function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

async function loadMode() {
  try {
    const r = await fetch('api/status');
    const s = await r.json();
    state.mode = s.mode === 'live' ? 'live' : 'demo';
    $('mode').textContent = state.mode === 'live' ? 'Live' : 'Demo mode';
    $('mode').classList.toggle('live', state.mode === 'live');
    $('mode').title = state.mode === 'live' ? `Readings by ${s.model}` : 'No AI key on this server: samples only';
    $('model-name').textContent = state.mode === 'live' ? s.model : 'none (demo mode)';
  } catch {
    // Static hosting (no API server): samples and recorded runs still work.
    state.mode = 'demo';
    $('mode').textContent = 'Demo mode';
  }
  $('drop-hint').textContent = state.mode === 'live'
    ? 'Click, drop, or paste an image (PNG, JPEG, WebP, GIF, up to 5 MB).'
    : 'Demo mode has no AI key, so uploads cannot be read here. Run it with GEMINI_API_KEY set to read your own charts.';
}

// ---------- choosing a chart ----------
function buildSamples() {
  const box = $('samples');
  for (const s of SAMPLES) {
    const sample = sampleById(s.id);
    const b = el('button', { class: 'sample', type: 'button', 'aria-pressed': 'false', 'data-id': s.id },
      el('span', { class: 't' }, sample.title),
      el('span', { class: 'meta' },
        el('span', { class: 'tag' }, KIND[sample.chart_type]),
        el('span', { class: `tag ${sample.showLabels ? 'green' : 'grey'}` }, sample.showLabels ? 'Values printed' : 'Read from grid')));
    b.addEventListener('click', () => chooseSample(s.id));
    box.append(b);
  }
}

function markPressed(id) {
  for (const b of document.querySelectorAll('.sample')) b.setAttribute('aria-pressed', String(b.dataset.id === id));
}

function showOriginal(src, alt) {
  $('original').src = src;
  $('original').alt = alt;
  $('original').hidden = false;
  $('original-empty').hidden = true;
}

function clearResults() {
  state.reading = null;
  $('results').hidden = true;
  $('replot').hidden = true;
  $('replot-empty').hidden = false;
}

function chooseSample(id) {
  const sample = sampleById(id);
  state.current = { kind: 'sample', sample, image: renderSampleImage(sample) };
  markPressed(id);
  showOriginal(state.current.image, `Sample chart: ${sample.title}. Read it with the button to get a description.`);
  clearResults();
  $('read').disabled = false;
  setStatus(`Sample selected: ${sample.title}. The true values are known, so the reading will be scored.`);
}

const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
function chooseFile(file) {
  if (!file) return;
  if (!ALLOWED.includes(file.type)) return setStatus('Use a PNG, JPEG, WebP or GIF image.', true);
  if (file.size > 5 * 1024 * 1024) return setStatus('The image is larger than 5 MB.', true);
  const fr = new FileReader();
  fr.onload = () => {
    state.current = { kind: 'upload', name: file.name || 'pasted image', image: fr.result };
    markPressed(null);
    showOriginal(fr.result, `Uploaded chart: ${state.current.name}`);
    clearResults();
    $('read').disabled = state.mode !== 'live';
    setStatus(state.mode === 'live'
      ? `Uploaded ${state.current.name}. Press Read chart.`
      : 'Demo mode cannot read uploads (no AI key on this server). Try a sample instead.', state.mode !== 'live');
  };
  fr.readAsDataURL(file);
}

function wireDrop() {
  const drop = $('drop');
  drop.addEventListener('click', () => $('file').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  $('file').addEventListener('change', (e) => chooseFile(e.target.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); chooseFile(e.dataTransfer.files[0]); });
  document.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) chooseFile(item.getAsFile());
  });
}

// ---------- reading ----------
async function callRead(image) {
  const r = await fetch('api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || `Request failed (${r.status})`), { code: body.code });
  return body;
}

// Recorded real runs (made with scripts/record.mjs) that demo mode replays.
let recordedIndex = null;
async function loadIndex() {
  if (!recordedIndex) {
    try { const r = await fetch('samples/index.json'); recordedIndex = r.ok ? await r.json() : {}; } catch { recordedIndex = {}; }
  }
  return recordedIndex;
}
async function recordedRun(id) {
  const idx = await loadIndex();
  if (!(idx.recorded || []).includes(id)) return null;
  try {
    const r = await fetch(`samples/${encodeURIComponent(id)}.json`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function read() {
  const cur = state.current; // fixed at click time
  if (!cur) return;
  $('read').disabled = true;
  try {
    let raw;
    let origin;
    let meta = null;
    if (state.mode === 'live') {
      setStatus('Reading the chart… this takes a few seconds.');
      const res = await callRead(cur.image);
      raw = res.reading; meta = res.meta; origin = 'live';
    } else if (cur.kind === 'sample') {
      const rec = await recordedRun(cur.sample.id);
      if (rec) { raw = rec.reading; meta = rec.meta; origin = 'recorded'; } else { origin = 'source'; }
    } else {
      throw new Error('Demo mode cannot read uploads.');
    }
    if (state.current !== cur) return; // the user picked another chart meanwhile
    if (raw && raw.is_chart === false) {
      clearResults();
      setStatus(`That does not look like a chart. ${raw.summary || ''}`.trim(), true);
      return;
    }
    let reading;
    let issues = [];
    if (origin === 'source') {
      reading = sourceAsReading(cur.sample);
    } else {
      const n = normalizeReading(raw);
      if (!n.ok) throw new Error(n.error);
      reading = n.value; issues = n.issues;
    }
    Object.assign(state, { reading, origin, meta, issues });
    showResults();
    setStatus(origin === 'source' ? 'Demo mode: showing the sample’s own data (no model call).' : 'Reading done. Compare the two charts, then check the numbers below.');
  } catch (err) {
    setStatus(err.message || 'Something went wrong.', true);
  } finally {
    $('read').disabled = !(state.current && (state.mode === 'live' || state.current.kind === 'sample'));
  }
}

// ---------- results ----------
function showResults() {
  $('results').hidden = false;
  const note = $('source-note');
  note.className = 'note';
  if (state.origin === 'live') {
    note.classList.add('live');
    note.textContent = `Live reading by ${state.meta?.model || 'the model'} in ${((state.meta?.ms || 0) / 1000).toFixed(1)} s.`;
  } else if (state.origin === 'recorded') {
    note.textContent = `Demo mode: a recorded reading by ${state.meta?.model || 'the model'} (${(state.meta?.at || '').slice(0, 10)}), replayed without a new model call. Edit values to see the checks react.`;
  } else {
    note.textContent = 'Demo mode, no model was called. The table below is this sample’s source data, so it is exactly right and there is no model summary. Change a value to watch the replot and the score react; run with an API key for real readings.';
  }
  const v = state.reading.values_source;
  $('values-source').textContent = v === 'printed_labels' ? 'Copied from printed values' : v === 'estimated_from_axis' ? 'Estimated from gridlines' : 'Partly estimated';
  $('values-source').className = `tag ${v === 'printed_labels' ? 'green' : 'yellow'}`;
  const cav = $('caveats');
  cav.replaceChildren();
  if (state.reading.caveats.length) {
    cav.append(el('p', { class: 'caveats-title' }, 'The model was unsure about'),
      el('ul', { class: 'caveats' }, ...state.reading.caveats.map((c) => el('li', {}, c))));
  }
  buildTable();
  refresh();
}

function renderSummary() {
  const p = $('summary');
  p.replaceChildren();
  const text = state.reading.summary;
  const claims = checkClaims(text, state.reading);
  let at = 0;
  for (const c of claims) {
    p.append(text.slice(at, c.index));
    const m = el('mark', { class: c.status }, c.text);
    m.title = c.status === 'match' ? 'Found in the table' : c.status === 'label' ? 'A category name' : 'Not in the table';
    p.append(m);
    at = c.index + c.text.length;
  }
  p.append(text.slice(at));
  $('claim-legend').hidden = !claims.length;
  return claims;
}

function altText() {
  return [state.reading.summary, dataSentence(state.reading)].filter(Boolean).join(' ');
}

function refresh() {
  const rd = state.reading;
  const canvas = $('replot');
  drawChart(canvas, rd, { style: 'replot', showLabels: rd.series.length * rd.categories.length <= 24 });
  canvas.setAttribute('aria-label', altText());
  canvas.hidden = false;
  $('replot-empty').hidden = true;
  renderSummary();
  $('data-sentence').textContent = dataSentence(rd);

  const issues = $('issues');
  issues.replaceChildren(...state.issues.map((i) => el('li', {}, i)));

  const box = $('score');
  if (state.current?.kind === 'sample') {
    const s = scoreReading(state.current.sample, rd);
    const pct = (x) => (x === null ? 'n/a' : `${x.toFixed(1)} %`);
    box.replaceChildren(
      el('div', {}, el('b', {}, pct(s.meanErrPct)), el('span', {}, 'mean error')),
      el('div', {}, el('b', {}, pct(s.maxErrPct)), el('span', {}, 'worst value')),
      el('div', {}, el('b', {}, `${s.totalCats * s.totalSeries - s.missing}/${s.totalCats * s.totalSeries}`), el('span', {}, s.pass ? 'values matched, pass' : 'values matched')),
    );
    box.hidden = false;
    // Show the true value under each input, red when it is more than 2 % off.
    for (const t of document.querySelectorAll('[data-pos]')) { t.textContent = 'no true value'; t.classList.add('off'); }
    for (const cell of s.cells) {
      if (cell.readSeries < 0 || cell.readCat < 0) continue;
      const t = document.querySelector(`[data-pos="${cell.readSeries}:${cell.readCat}"]`);
      if (t) {
        t.textContent = `true ${fmt(cell.truth)}`;
        t.classList.toggle('off', cell.errPct === null || cell.errPct > 2);
      }
    }
  } else {
    box.hidden = true;
  }
}

function buildTable() {
  const rd = state.reading;
  const tbl = $('table');
  const head = el('tr', {}, el('th', { scope: 'col' }, rd.x_label || 'Category'), ...rd.series.map((s) => el('th', { scope: 'col' }, s.name)));
  const body = rd.categories.map((c, ci) => el('tr', {},
    el('th', { scope: 'row' }, c),
    ...rd.series.map((s, si) => {
      const input = el('input', { type: 'text', inputmode: 'decimal', value: s.values[ci] === null ? '' : String(s.values[ci]), 'aria-label': `${s.name}, ${c}` });
      input.addEventListener('input', () => {
        const txt = input.value.trim().replace(/,/g, '');
        const num = txt === '' ? null : Number(txt);
        const bad = txt !== '' && !Number.isFinite(num);
        input.classList.toggle('bad', bad);
        if (bad) return;
        rd.series[si].values[ci] = num;
        refresh();
      });
      const cell = el('td', {}, input);
      if (state.current?.kind === 'sample') cell.append(el('span', { class: 'truth', 'data-pos': `${si}:${ci}` }));
      return cell;
    })));
  tbl.replaceChildren(el('thead', {}, head), el('tbody', {}, ...body));
}

async function copy(kind) {
  const rd = state.reading;
  if (!rd) return;
  const text = kind === 'alt' ? altText() : kind === 'csv' ? toCSV(rd) : toHTMLTable(rd);
  try {
    await navigator.clipboard.writeText(text);
    $('copy-status').textContent = kind === 'alt' ? 'Alt text copied.' : kind === 'csv' ? 'CSV copied.' : 'HTML table copied.';
  } catch {
    $('copy-status').textContent = 'Copy is blocked in this browser. Select the text above instead.';
  }
}

// ---------- benchmark ----------
const BENCH_KINDS = ['bar', 'line', 'grouped_bar'];
async function runBench(n, onRow = () => {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const sample = makeSample(1000 + i, BENCH_KINDS[i % 3]);
    const image = renderSampleImage(sample);
    let row = { seed: sample.seed, kind: sample.chart_type, printed: sample.showLabels, title: sample.title };
    try {
      const res = await callRead(image);
      const nrm = normalizeReading(res.reading);
      if (!nrm.ok) throw new Error(nrm.error);
      const s = scoreReading(sample, nrm.value);
      row = { ...row, typeOk: s.typeOk, meanErrPct: s.meanErrPct, maxErrPct: s.maxErrPct, missing: s.missing, pass: s.pass, ms: res.meta.ms, model: res.meta.model, reading: res.reading };
    } catch (err) {
      row = { ...row, error: err.message };
      if (err.code === 'budget' || err.code === 'no_key' || err.code === 'demo_mode') { rows.push(row); onRow(rows); break; }
    }
    rows.push(row);
    onRow(rows);
  }
  return rows;
}

function benchSummary(rows) {
  const ok = rows.filter((r) => !r.error); // read by the model, whether or not it passed
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
  const group = (f) => ok.filter((r) => f(r) && r.meanErrPct !== null).map((r) => r.meanErrPct);
  return {
    charts: rows.length, read: ok.length, passed: ok.filter((r) => r.pass).length,
    typeOk: ok.filter((r) => r.typeOk).length,
    medianPrinted: med(group((r) => r.printed)), medianGrid: med(group((r) => !r.printed)),
  };
}

function renderBench(rows, label = '') {
  const s = benchSummary(rows);
  const pct = (x) => (x === null ? 'n/a' : `${x.toFixed(1)} %`);
  $('bench-summary').replaceChildren(
    el('div', {}, el('b', {}, `${s.passed}/${s.read}`), el('span', {}, 'charts passed (mean error at most 2 %, worst at most 5 %, nothing missing)')),
    el('div', {}, el('b', {}, `${s.typeOk}/${s.read}`), el('span', {}, 'chart type named correctly')),
    el('div', {}, el('b', {}, pct(s.medianPrinted)), el('span', {}, 'median error, values printed')),
    el('div', {}, el('b', {}, pct(s.medianGrid)), el('span', {}, 'median error, read from gridlines')),
  );
  const head = el('tr', {}, ...['Seed', 'Chart', 'Values', 'Type', 'Mean error', 'Worst', 'Missing', 'Result'].map((h) => el('th', { scope: 'col' }, h)));
  const body = rows.map((r) => el('tr', {},
    el('td', {}, String(r.seed)), el('td', {}, r.title), el('td', {}, r.printed ? 'printed' : 'gridlines'),
    el('td', {}, r.error ? '' : r.typeOk ? 'right' : 'wrong'),
    el('td', {}, r.error ? '' : pct(r.meanErrPct)), el('td', {}, r.error ? '' : pct(r.maxErrPct)),
    el('td', {}, r.error ? '' : String(r.missing)),
    el('td', {}, r.error ? el('span', { class: 'tag red' }, r.error.slice(0, 60)) : el('span', { class: `tag ${r.pass ? 'green' : 'red'}` }, r.pass ? 'pass' : 'fail'))));
  $('bench-table').replaceChildren(el('thead', {}, head), el('tbody', {}, ...body));
  if (label) $('bench-status').textContent = label;
}

async function startBench() {
  const n = Number($('bench-n').value);
  $('bench-run').disabled = true;
  $('bench-save').hidden = true;
  $('bench-status').textContent = `Reading ${n} new charts…`;
  const rows = await runBench(n, (r) => { renderBench(r); $('bench-status').textContent = `Read ${r.length} of ${n}…`; });
  state.bench = { at: new Date().toISOString(), rows };
  renderBench(rows, `Done: ${rows.length} charts.`);
  $('bench-run').disabled = false;
  $('bench-save').hidden = false;
}

function saveBench() {
  const blob = new Blob([JSON.stringify(state.bench, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'replot-benchmark.json' });
  document.body.append(a);
  a.click();
  a.remove();
}

async function initBench() {
  $('bench-run').addEventListener('click', startBench);
  $('bench-save').addEventListener('click', saveBench);
  if (state.mode === 'live') return;
  $('bench-run').disabled = true;
  let rec = null;
  if ((await loadIndex()).benchmark) {
    try { const r = await fetch('samples/benchmark.json'); if (r.ok) rec = await r.json(); } catch { /* none */ }
  }
  if (rec?.rows?.length) {
    renderBench(rec.rows, `Demo mode: showing a recorded run of ${rec.rows.length} charts (${String(rec.at).slice(0, 10)}, ${rec.rows.find((r) => r.model)?.model || 'model'}). Run it live with an API key.`);
  } else {
    $('bench-status').textContent = 'Demo mode: the benchmark needs a model, so it only runs with an API key.';
  }
}

// ---------- tabs ----------
function wireTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = (t) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute('aria-selected', String(on));
      x.tabIndex = on ? 0 : -1;
      $(x.getAttribute('aria-controls')).hidden = !on;
    }
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      const next = tabs[(i + d + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });
}

// ---------- start ----------
buildSamples();
wireDrop();
wireTabs();
$('read').addEventListener('click', read);
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', () => copy(b.dataset.copy));
await loadMode();
await initBench();

// Hooks for scripts/record.mjs (recording real runs for demo mode) and the capture script.
window.__replot = {
  chooseSample,
  read,
  state,
  runBench: async (n) => ({ at: new Date().toISOString(), rows: await runBench(n) }),
};
