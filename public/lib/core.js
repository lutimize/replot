// Pure logic shared by the browser and the Node tests: the synthetic chart
// generator, reading validation, scoring against known data, the data
// sentence, the number check, and CSV / HTML export. No DOM, no network.

export const CHART_TYPES = ['bar', 'grouped_bar', 'stacked_bar', 'line', 'scatter', 'pie', 'other'];
export const LIMITS = { categories: 40, series: 8, label: 80, title: 160, text: 1200, caveats: 8 };

// ---------- seeded random ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

// ---------- synthetic charts with known values ----------
// Every topic is invented sample data; the chart says so in its subtitle.
const TOPICS = {
  bar: [
    { title: 'Library visits by weekday', x: 'Day', y: 'Visits', unit: 'visits', cats: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], base: [80, 400], step: 1 },
    { title: 'Bike-share trips by station', x: 'Station', y: 'Trips per day', unit: 'trips', cats: ['Harbor', 'Market', 'Campus', 'Station Sq.', 'Riverside', 'Old Town'], base: [20, 160], step: 1 },
    { title: 'Average commute time by line', x: 'Line', y: 'Minutes', unit: 'min', cats: ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5'], base: [18, 62], step: 1 },
    { title: 'Share of students who cycle to school', x: 'Grade', y: 'Percent', unit: '%', cats: ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'], base: [4, 38], step: 0.5 },
  ],
  line: [
    { title: 'Average daily bus riders', x: 'Month', y: 'Riders (thousands)', unit: 'thousand riders', cats: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], base: [30, 90], step: 0.5, series: ['2025'] },
    { title: 'Weekly study hours', x: 'Week', y: 'Hours', unit: 'h', cats: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'], base: [4, 22], step: 0.5, series: ['Group A', 'Group B'] },
    { title: 'Monthly rainfall', x: 'Month', y: 'Rainfall (mm)', unit: 'mm', cats: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'], base: [10, 260], step: 5, series: ['Coast', 'Inland'] },
  ],
  grouped_bar: [
    { title: 'Recycling collected by district', x: 'District', y: 'Tonnes', unit: 't', cats: ['North', 'East', 'South', 'West'], base: [12, 70], step: 1, series: ['2024', '2025'] },
    { title: 'Club sign-ups by term', x: 'Club', y: 'Students', unit: 'students', cats: ['Robotics', 'Choir', 'Debate', 'Football', 'Art'], base: [6, 48], step: 1, series: ['Spring', 'Fall'] },
    { title: 'Energy use by building', x: 'Building', y: 'MWh', unit: 'MWh', cats: ['Library', 'Gym', 'Lab A', 'Lab B'], base: [40, 220], step: 5, series: ['Q1', 'Q2', 'Q3'] },
  ],
};

export function makeSample(seed, kind, topic) {
  const r = rng(seed);
  const k = kind || pick(r, ['bar', 'line', 'grouped_bar']);
  const drawn = pick(r, TOPICS[k]); // always drawn, so a fixed topic does not shift the random stream
  const t = TOPICS[k][topic] || drawn;
  const [lo, hi] = t.base;
  const snap = (v) => Math.round(v / t.step) * t.step;
  const names = t.series || [t.y];
  const n = k === 'line' ? t.cats.length - int(r, 0, 3) : t.cats.length;
  const categories = t.cats.slice(0, n);
  const series = names.map((name) => {
    let v = lo + r() * (hi - lo);
    const values = categories.map(() => {
      // Lines wander; bars jump. Both stay inside the topic's range.
      v = k === 'line' ? v + (r() - 0.5) * (hi - lo) * 0.25 : lo + r() * (hi - lo);
      v = Math.min(hi, Math.max(lo, v));
      return Number(snap(v).toFixed(2));
    });
    return { name, values };
  });
  return {
    seed,
    chart_type: k,
    title: t.title,
    x_label: t.x,
    y_label: t.y,
    unit: t.unit,
    categories,
    series,
    // About half the charts print their values; the rest must be read off the gridlines.
    showLabels: r() < 0.5,
    style: pick(r, ['ledger', 'press']),
  };
}

// Bundled samples: fixed seeds, chosen to cover each chart type with and without printed values.
export const SAMPLES = [
  { id: 'weekday-visits', seed: 2, kind: 'bar', topic: 0 },
  { id: 'bus-riders', seed: 3, kind: 'line', topic: 0 },
  { id: 'recycling', seed: 9, kind: 'grouped_bar', topic: 0 },
  { id: 'commute', seed: 4, kind: 'bar', topic: 2 },
  { id: 'study-hours', seed: 7, kind: 'line', topic: 1 },
  { id: 'energy', seed: 1, kind: 'grouped_bar', topic: 2 },
];
export const sampleById = (id) => {
  const s = SAMPLES.find((x) => x.id === id);
  return s ? { id: s.id, ...makeSample(s.seed, s.kind, s.topic) } : null;
};

// ---------- axis ticks ----------
export function niceTicks(min, max, count = 5) {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return { lo, hi, step, ticks };
}

// ---------- reading validation ----------
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Takes whatever the model (or a hand-edited table) produced and returns a
// reading the rest of the app can trust: known chart type, every series as
// long as the category list, values finite or null. Problems become issues
// the UI shows, not silent fixes.
export function normalizeReading(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'No reading.' };
  const issues = [];
  const categories = (Array.isArray(raw.categories) ? raw.categories : [])
    .slice(0, LIMITS.categories).map((c) => clip(c, LIMITS.label));
  if (!categories.length) return { ok: false, error: 'The reading has no categories or x positions.' };
  const series = (Array.isArray(raw.series) ? raw.series : []).slice(0, LIMITS.series).map((s, i) => {
    const vals = Array.isArray(s?.values) ? s.values : [];
    if (vals.length !== categories.length) {
      issues.push(`Series "${clip(s?.name, 40) || i + 1}" has ${vals.length} values for ${categories.length} categories.`);
    }
    const values = categories.map((_, j) => {
      const v = vals[j];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    });
    return { name: clip(s?.name, LIMITS.label) || `Series ${i + 1}`, values };
  });
  if (!series.length) return { ok: false, error: 'The reading has no data series.' };
  const type = CHART_TYPES.includes(raw.chart_type) ? raw.chart_type : 'other';
  const missing = series.reduce((n, s) => n + s.values.filter((v) => v === null).length, 0);
  if (missing) issues.push(`${missing} value${missing > 1 ? 's' : ''} could not be read.`);
  return {
    ok: true,
    value: {
      chart_type: type,
      title: clip(raw.title, LIMITS.title),
      x_label: clip(raw.x_label, LIMITS.label),
      y_label: clip(raw.y_label, LIMITS.label),
      unit: clip(raw.unit, 40),
      categories,
      series,
      values_source: ['printed_labels', 'estimated_from_axis', 'mixed'].includes(raw.values_source) ? raw.values_source : 'mixed',
      log_scale: raw.log_scale === true,
      summary: clip(raw.summary, LIMITS.text),
      caveats: (Array.isArray(raw.caveats) ? raw.caveats : []).slice(0, LIMITS.caveats).map((c) => clip(c, 300)).filter(Boolean),
    },
    issues,
  };
}

// ---------- scoring against the known source data ----------
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Error is measured as a share of the largest true value (bars start at zero),
// so a 2 % error means "two percent of the tallest bar".
export function scoreReading(truth, reading) {
  const catIndex = new Map(reading.categories.map((c, i) => [norm(c), i]));
  const catMap = truth.categories.map((c) => (catIndex.has(norm(c)) ? catIndex.get(norm(c)) : -1));
  const matchedCats = catMap.filter((i) => i >= 0).length;
  const used = new Set();
  const seriesMap = truth.series.map((ts, i) => {
    let j = truth.series.length === 1 && reading.series.length >= 1 ? 0 : reading.series.findIndex((rs) => norm(rs.name) === norm(ts.name));
    if (j < 0 && reading.series.length === truth.series.length && !used.has(i)) j = i;
    if (j >= 0) used.add(j);
    return j;
  });
  const scale = Math.max(...truth.series.flatMap((s) => s.values.map(Math.abs)), 1e-9);
  const cells = [];
  truth.series.forEach((ts, si) => {
    ts.values.forEach((tv, ci) => {
      const rs = seriesMap[si] >= 0 ? reading.series[seriesMap[si]] : null;
      const rv = rs && catMap[ci] >= 0 ? rs.values[catMap[ci]] : null;
      cells.push({
        series: ts.name, category: truth.categories[ci], truth: tv, read: rv,
        readSeries: rs ? seriesMap[si] : -1, readCat: catMap[ci],
        errPct: rv === null ? null : (Math.abs(rv - tv) / scale) * 100,
      });
    });
  });
  const errs = cells.filter((c) => c.errPct !== null).map((c) => c.errPct);
  const mean = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : null;
  const max = errs.length ? Math.max(...errs) : null;
  const missing = cells.filter((c) => c.read === null).length;
  const typeOk = reading.chart_type === truth.chart_type;
  const pass = missing === 0 && matchedCats === truth.categories.length && mean !== null && mean <= 2 && max <= 5;
  return {
    typeOk, matchedCats, totalCats: truth.categories.length,
    matchedSeries: seriesMap.filter((j) => j >= 0).length, totalSeries: truth.series.length,
    meanErrPct: mean, maxErrPct: max, missing, cells, pass,
  };
}

// ---------- text ----------
export const fmt = (v) => (v === null || v === undefined ? 'unreadable'
  : Number.isInteger(v) ? v.toLocaleString('en-US') : Number(v.toFixed(2)).toLocaleString('en-US'));

const TYPE_WORDS = { bar: 'Bar chart', grouped_bar: 'Grouped bar chart', stacked_bar: 'Stacked bar chart', line: 'Line chart', scatter: 'Scatter plot', pie: 'Pie chart', other: 'Chart' };

// The data sentence is written by code from the table, never by the model,
// so it always matches the numbers the reader can see and edit.
export function dataSentence(rd) {
  const unit = rd.unit ? ` (${rd.unit})` : '';
  const head = `${TYPE_WORDS[rd.chart_type] || 'Chart'}${rd.title ? `: ${rd.title}` : ''}.`;
  const parts = rd.series.map((s) => {
    const list = rd.categories.map((c, i) => `${c} ${fmt(s.values[i])}`).join(', ');
    return rd.series.length > 1 ? `${s.name}: ${list}.` : `${list}.`;
  });
  return `${head} Values${unit}: ${parts.join(' ')}`;
}

// Finds every number in the model's summary and says whether it appears in the
// table (or among the category names, e.g. years). A number that does not is
// marked "check": it may be a sum or difference, or a misreading.
export function checkClaims(text, rd) {
  const known = [];
  rd.series.forEach((s) => s.values.forEach((v) => { if (v !== null) known.push(v); }));
  // Category and series names ("2024", "Q3 2025") are labels, not values.
  const catNums = [...rd.categories, ...rd.series.map((s) => s.name)].map((c) => Number(String(c).replace(/[^0-9.\-]/g, ''))).filter((n) => Number.isFinite(n) && String(n) !== '0');
  const out = [];
  // Thousands separators are allowed; "W1" or "Q3" are names, not numbers.
  const re = /(?<![\p{L}\d.])-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gu;
  let m;
  while ((m = re.exec(text))) {
    const n = Number(m[0].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    const near = (v) => Math.abs(v - n) <= Math.max(0.5, Math.abs(v) * 0.02);
    const inTable = known.some(near);
    const isCategory = catNums.some((v) => v === n);
    out.push({ text: m[0], index: m.index, value: n, status: inTable ? 'match' : isCategory ? 'label' : 'check' });
  }
  return out;
}

// ---------- export ----------
const csvCell = (v) => {
  const s = String(v ?? '');
  // Leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function toCSV(rd) {
  const head = [rd.x_label || 'Category', ...rd.series.map((s) => s.name)];
  const rows = rd.categories.map((c, i) => [c, ...rd.series.map((s) => s.values[i] ?? '')]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function toHTMLTable(rd) {
  const cap = esc(rd.title || 'Chart data') + (rd.unit ? ` (${esc(rd.unit)})` : '');
  const head = `<tr><th scope="col">${esc(rd.x_label || 'Category')}</th>${rd.series.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr>`;
  const body = rd.categories.map((c, i) => `<tr><th scope="row">${esc(c)}</th>${rd.series.map((s) => `<td>${esc(s.values[i] ?? '')}</td>`).join('')}</tr>`).join('\n');
  return `<table>\n<caption>${cap}</caption>\n<thead>${head}</thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

// What demo mode shows when there is no API key and no recorded run: the
// sample's own source data, marked so nobody mistakes it for a model reading.
export function sourceAsReading(sample) {
  return normalizeReading({
    chart_type: sample.chart_type, title: sample.title, x_label: sample.x_label, y_label: sample.y_label,
    unit: sample.unit, categories: sample.categories, series: sample.series,
    values_source: sample.showLabels ? 'printed_labels' : 'estimated_from_axis',
    summary: '', caveats: [],
  }).value;
}
