import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHandler, parseImage, Budget } from '../server/handler.js';
import { AiError, Reader, ReadingSchema } from '../server/ai.js';

const PNG = `data:image/png;base64,${Buffer.alloc(300, 7).toString('base64')}`;
const GOOD = {
  is_chart: true, chart_type: 'bar', title: 'T', x_label: 'X', y_label: 'Y', unit: '', log_scale: false,
  categories: ['A'], series: [{ name: 'S', values: [1] }], values_source: 'printed_labels', summary: 'A is 1.', caveats: [],
};

async function serve(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}
const post = (base, body, headers = { 'content-type': 'application/json' }) => fetch(`${base}/api/read`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('demo mode reports itself and never calls a reader', async () => {
  let called = false;
  const h = createHandler({ live: false, getReader: () => { called = true; } });
  await serve(h, async (base) => {
    assert.deepEqual(await (await fetch(`${base}/api/status`)).json(), { mode: 'demo', model: null });
    const r = await post(base, { image: PNG });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).code, 'demo_mode');
  });
  assert.equal(called, false);
});

test('live mode passes the decoded image to the reader and returns the reading', async () => {
  let got;
  const reader = { read: async (img) => { got = img; return { result: GOOD, model: 'm', usage: { input_tokens: 5, output_tokens: 6 } }; } };
  await serve(createHandler({ live: true, model: 'm', getReader: () => reader }), async (base) => {
    const r = await post(base, { image: PNG });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(body.reading, GOOD);
    assert.equal(body.meta.model, 'm');
  });
  assert.equal(got.mediaType, 'image/png');
  assert.ok(!got.data.startsWith('data:'));
});

test('bad input is rejected before any model call', async () => {
  let calls = 0;
  const reader = { read: async () => { calls += 1; return { result: GOOD }; } };
  await serve(createHandler({ live: true, getReader: () => reader }), async (base) => {
    assert.equal((await post(base, { image: 'data:image/svg+xml;base64,AAAA' })).status, 400);
    assert.equal((await post(base, { image: 'http://example.com/x.png' })).status, 400);
    assert.equal((await post(base, '{nope')).status, 400);
    assert.equal((await post(base, { image: PNG }, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await fetch(`${base}/api/read`)).status, 405);
  });
  assert.equal(calls, 0);
});

test('oversized images are refused', () => {
  const big = `data:image/png;base64,${'A'.repeat(Math.ceil((5 * 1024 * 1024 + 10) / 3) * 4)}`;
  assert.equal(parseImage(big).ok, false);
  assert.equal(parseImage(PNG).ok, true);
});

test('reader errors keep their code and status; unknown errors do not leak', async () => {
  const fail = (err) => ({ read: async () => { throw err; } });
  await serve(createHandler({ live: true, getReader: () => fail(new AiError('busy', 503, 'busy')) }), async (base) => {
    const r = await post(base, { image: PNG });
    assert.equal(r.status, 503);
    assert.equal((await r.json()).code, 'busy');
  });
  for (const secret of ['sk-ant-xyz', 'AIzaSyFAKEKEY123']) {
    await serve(createHandler({ live: true, getReader: () => fail(new Error(`secret detail ${secret}`)) }), async (base) => {
      const r = await post(base, { image: PNG });
      assert.equal(r.status, 500);
      assert.ok(!(await r.text()).includes(secret));
    });
  }
});

test('budget caps readings per IP per hour and per day', () => {
  let now = Date.UTC(2026, 11, 1, 10);
  const b = new Budget({ perDay: 3, perIpHour: 2, now: () => now });
  assert.ok(b.take('a').ok);
  assert.ok(b.take('a').ok);
  assert.equal(b.take('a').ok, false); // hour cap
  assert.ok(b.take('b').ok);
  assert.equal(b.take('c').ok, false); // day cap
  now += 24 * 3600_000;
  assert.ok(b.take('c').ok); // new day
});

test('the budget is spent only on requests that reach the model', async () => {
  const budget = new Budget({ perDay: 1, perIpHour: 1 });
  const reader = { read: async () => ({ result: GOOD, model: 'm' }) };
  await serve(createHandler({ live: true, getReader: () => reader, budget }), async (base) => {
    assert.equal((await post(base, { image: 'bad' })).status, 400);
    assert.equal((await post(base, { image: PNG })).status, 200);
    assert.equal((await post(base, { image: PNG })).status, 429);
  });
});

const gemini = (answer, seen = {}) => ({ models: { generateContent: async (p) => { seen.params = p; return answer; } } });

test('Reader sends the image with the JSON schema and maps a safety block to a refusal', async () => {
  const seen = {};
  const reader = new Reader({ client: gemini({ candidates: [{ finishReason: 'SAFETY' }] }, seen), model: 'gemini-3.8-flash' });
  await assert.rejects(reader.read({ mediaType: 'image/png', data: 'AAAA' }), (e) => e.code === 'refused' && e.status === 422);
  const p = seen.params;
  assert.equal(p.model, 'gemini-3.8-flash');
  assert.deepEqual(p.contents[0].parts[0], { inlineData: { mimeType: 'image/png', data: 'AAAA' } });
  assert.equal(p.config.responseMimeType, 'application/json');
  assert.equal(p.config.responseJsonSchema.type, 'object');
  assert.equal(p.config.responseJsonSchema.$schema, undefined);
  assert.deepEqual(p.config.responseJsonSchema.properties.series.items.properties.values.items.type, ['number', 'null']);
  await assert.rejects(new Reader({ client: gemini({ promptFeedback: { blockReason: 'OTHER' } }) }).read({ mediaType: 'image/png', data: 'AAAA' }), (e) => e.code === 'refused');
  await assert.rejects(new Reader({ client: gemini({ candidates: [{ finishReason: 'MAX_TOKENS' }] }) }).read({ mediaType: 'image/png', data: 'AAAA' }), (e) => e.code === 'too_long');
});

test('Reader returns the parsed reading on success', async () => {
  const answer = { text: JSON.stringify(GOOD), candidates: [{ finishReason: 'STOP' }], modelVersion: 'gemini-3.8-flash', usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 9 } };
  const out = await new Reader({ client: gemini(answer) }).read({ mediaType: 'image/png', data: 'AAAA' });
  assert.deepEqual(out.result, GOOD);
  assert.equal(out.model, 'gemini-3.8-flash');
  assert.deepEqual(out.usage, { input_tokens: 7, output_tokens: 9 });
});

test('Reader rejects an answer in the wrong shape and maps HTTP errors', async () => {
  const { series, ...bad } = GOOD;
  await assert.rejects(new Reader({ client: gemini({ text: JSON.stringify(bad), candidates: [{ finishReason: 'STOP' }] }) }).read({ mediaType: 'image/png', data: 'AAAA' }), (e) => e.code === 'bad_shape');
  await assert.rejects(new Reader({ client: gemini({ text: 'not json', candidates: [{ finishReason: 'STOP' }] }) }).read({ mediaType: 'image/png', data: 'AAAA' }), (e) => e.code === 'bad_shape');
  const thrower = (status) => ({ models: { generateContent: async () => { const e = new Error('x'); e.status = status; throw e; } } });
  const codes = {};
  for (const s of [429, 403, 400, 500]) {
    try { await new Reader({ client: thrower(s) }).read({ mediaType: 'image/png', data: 'AAAA' }); } catch (e) { codes[s] = e.code; }
  }
  assert.deepEqual(codes, { 429: 'busy', 403: 'no_key', 400: 'bad_image', 500: 'ai_failed' });
});

test('the schema rejects a reading without series', () => {
  const { series, ...bad } = GOOD;
  assert.equal(ReadingSchema.safeParse(bad).success, false);
  assert.equal(ReadingSchema.safeParse(GOOD).success, true);
});
