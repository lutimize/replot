import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSample, SAMPLES, sampleById, normalizeReading, scoreReading, dataSentence, checkClaims,
  toCSV, toHTMLTable, sourceAsReading, niceTicks,
} from '../public/lib/core.js';

const reading = (over = {}) => normalizeReading({
  chart_type: 'bar', title: 'Visits', x_label: 'Day', y_label: 'Visits', unit: 'visits',
  categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Visits', values: [100, 200, 50] }],
  values_source: 'printed_labels', summary: 'Tuesday is highest at 200.', caveats: [], ...over,
});

test('generator is deterministic and stays in range', () => {
  for (const kind of ['bar', 'line', 'grouped_bar']) {
    for (let seed = 1; seed < 60; seed++) {
      const a = makeSample(seed, kind);
      assert.deepEqual(a, makeSample(seed, kind));
      assert.equal(a.chart_type, kind);
      for (const s of a.series) {
        assert.equal(s.values.length, a.categories.length);
        assert.ok(s.values.every((v) => Number.isFinite(v) && v > 0));
      }
    }
  }
});

test('bundled samples cover every type with and without printed values', () => {
  const all = SAMPLES.map((s) => sampleById(s.id));
  assert.equal(new Set(all.map((s) => s.chart_type)).size, 3);
  assert.ok(all.some((s) => s.showLabels) && all.some((s) => !s.showLabels));
  assert.equal(sampleById('nope'), null);
});

test('normalizeReading pads short series, drops non-numbers, and reports both', () => {
  const r = normalizeReading({ chart_type: 'weird', categories: ['A', 'B', 'C'], series: [{ name: 'S', values: [1, 'x'] }] });
  assert.ok(r.ok);
  assert.equal(r.value.chart_type, 'other');
  assert.deepEqual(r.value.series[0].values, [1, null, null]);
  assert.equal(r.issues.length, 2);
  assert.equal(normalizeReading({ categories: [], series: [] }).ok, false);
  assert.equal(normalizeReading(null).ok, false);
});

test('normalizeReading caps sizes from a hostile or broken answer', () => {
  const r = normalizeReading({ categories: Array.from({ length: 500 }, (_, i) => `c${i}`), series: Array.from({ length: 50 }, () => ({ name: 'x'.repeat(5000), values: [] })), summary: 'y'.repeat(9000) });
  assert.equal(r.value.categories.length, 40);
  assert.equal(r.value.series.length, 8);
  assert.ok(r.value.series[0].name.length <= 80);
  assert.ok(r.value.summary.length <= 1200);
});

test('a perfect reading of the source data scores zero error and passes', () => {
  for (const s of SAMPLES) {
    const sample = sampleById(s.id);
    const score = scoreReading(sample, sourceAsReading(sample));
    assert.equal(score.meanErrPct, 0);
    assert.equal(score.missing, 0);
    assert.ok(score.pass, s.id);
  }
});

test('score measures error against the tallest true value and fails a misread bar', () => {
  const truth = { chart_type: 'bar', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Visits', values: [100, 200, 50] }] };
  const r = reading({ series: [{ name: 'Visits', values: [100, 180, 50] }] }).value;
  const s = scoreReading(truth, r);
  assert.equal(s.maxErrPct, 10); // 20 off out of 200
  assert.ok(!s.pass);
});

test('score matches categories by name, not position, and counts missing ones', () => {
  const truth = { chart_type: 'bar', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'V', values: [1, 2, 3] }] };
  const r = reading({ categories: ['wed', 'MON'], series: [{ name: 'V', values: [3, 1] }] }).value;
  const s = scoreReading(truth, r);
  assert.equal(s.matchedCats, 2);
  assert.equal(s.missing, 1);
  assert.equal(s.meanErrPct, 0);
  assert.ok(!s.pass);
});

test('multi-series scoring matches series by name even when reordered', () => {
  const truth = { chart_type: 'grouped_bar', categories: ['N', 'S'], series: [{ name: '2024', values: [10, 20] }, { name: '2025', values: [30, 40] }] };
  const r = reading({ chart_type: 'grouped_bar', categories: ['N', 'S'], series: [{ name: '2025', values: [30, 40] }, { name: '2024', values: [10, 20] }] }).value;
  const s = scoreReading(truth, r);
  assert.equal(s.meanErrPct, 0);
  assert.equal(s.cells.find((c) => c.series === '2024').readSeries, 1);
});

test('data sentence is written from the table', () => {
  const r = reading().value;
  assert.equal(dataSentence(r), 'Bar chart: Visits. Values (visits): Mon 100, Tue 200, Wed 50.');
  r.series[0].values[1] = null;
  assert.match(dataSentence(r), /Tue unreadable/);
});

test('number check: table values match, category numbers are labels, others are flagged', () => {
  const r = reading({ categories: ['2023', '2024', '2025'], summary: 'In 2025 visits reached 50, down 150 from 200.' }).value;
  const c = checkClaims(r.summary, r);
  assert.deepEqual(c.map((x) => [x.text, x.status]), [['2025', 'label'], ['50', 'match'], ['150', 'check'], ['200', 'match']]);
});

test('years used as series names are labels, not misreadings', () => {
  // Recorded reading of the "recycling" sample: the legend is 2024 / 2025.
  const r = reading({
    categories: ['North', 'East'],
    series: [{ name: '2024', values: [20, 60] }, { name: '2025', values: [65, 20] }],
    summary: 'North rose from 20 in 2024 to 65 in 2025; 99 is not in the table.',
  }).value;
  assert.deepEqual(checkClaims(r.summary, r).map((x) => [x.text, x.status]),
    [['20', 'match'], ['2024', 'label'], ['65', 'match'], ['2025', 'label'], ['99', 'check']]);
});

test('number check reacts to an edited table', () => {
  const r = reading().value;
  assert.equal(checkClaims(r.summary, r)[0].status, 'match');
  r.series[0].values[1] = 240; // user corrects a misread value
  assert.equal(checkClaims(r.summary, r)[0].status, 'check');
});

test('CSV neutralises formula injection and quotes commas', () => {
  const r = reading({ categories: ['=HYPERLINK("x")', 'a,b', '-5'] }).value;
  const csv = toCSV(r).split('\n');
  assert.equal(csv[1].split(',')[0], `"'=HYPERLINK(""x"")"`);
  assert.equal(csv[2].startsWith('"a,b"'), true);
  assert.equal(csv[3].startsWith('-5'), true);
});

test('HTML table escapes text from the image', () => {
  const r = reading({ title: '<script>x</script>', categories: ['<b>', 'Tue', 'Wed'] }).value;
  const html = toHTMLTable(r);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;b&gt;'));
});

test('niceTicks covers the range with round steps', () => {
  const t = niceTicks(0, 237, 5);
  assert.equal(t.lo, 0);
  assert.ok(t.hi >= 237);
  assert.equal(t.step, 50);
});
