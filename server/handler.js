// HTTP API: GET /api/status, POST /api/read. Static files are served by dev.js.
// Without GEMINI_API_KEY the server runs in demo mode and never calls a model.

import { AiError } from './ai.js';

const MAX_BODY = 7 * 1024 * 1024; // a 5 MB image grows by a third in base64
const MAX_IMAGE = 5 * 1024 * 1024; // API limit per image
const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;

export function parseImage(dataUrl) {
  if (typeof dataUrl !== 'string') return { ok: false, error: 'Send the image as a data URL.' };
  const m = DATA_URL.exec(dataUrl);
  if (!m) return { ok: false, error: 'Only PNG, JPEG, WebP or GIF images are supported.' };
  const bytes = Math.floor((m[2].length * 3) / 4) - (m[2].endsWith('==') ? 2 : m[2].endsWith('=') ? 1 : 0);
  if (bytes > MAX_IMAGE) return { ok: false, error: 'The image is larger than 5 MB.' };
  if (bytes < 100) return { ok: false, error: 'The image is empty.' };
  return { ok: true, value: { mediaType: m[1], data: m[2] } };
}

// A public demo should not let one visitor spend the whole key.
export class Budget {
  constructor({ perDay = 150, perIpHour = 30, now = () => Date.now() } = {}) {
    Object.assign(this, { perDay, perIpHour, now, day: '', dayCount: 0, ips: new Map() });
  }
  take(ip) {
    const t = this.now();
    const day = new Date(t).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.dayCount = 0; this.ips.clear(); }
    const hits = (this.ips.get(ip) || []).filter((x) => t - x < 3600_000);
    if (this.dayCount >= this.perDay) return { ok: false, error: 'This demo has used its readings for today. Try again tomorrow, or run it locally with your own key.' };
    if (hits.length >= this.perIpHour) return { ok: false, error: 'Too many readings from this address in the last hour.' };
    hits.push(t);
    this.ips.set(ip, hits);
    this.dayCount += 1;
    return { ok: true };
  }
}

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new AiError('The request is too large.', 413, 'too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// getReader is a function so the SDK client is only built when a key exists.
export function createHandler({ live, model, getReader, budget = new Budget() }) {
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    if (url.pathname === '/api/status' && req.method === 'GET') {
      return send(res, 200, { mode: live ? 'live' : 'demo', model: live ? model : null });
    }
    if (url.pathname === '/api/read') {
      if (req.method !== 'POST') return send(res, 405, { code: 'method', error: 'Use POST.' });
      if (!live) return send(res, 409, { code: 'demo_mode', error: 'Demo mode: this server has no AI key, so it cannot read new images.' });
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
        return send(res, 415, { code: 'content_type', error: 'Send JSON.' });
      }
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        if (err instanceof AiError) return send(res, err.status, { code: err.code, error: err.message });
        return send(res, 400, { code: 'bad_json', error: 'The request is not valid JSON.' });
      }
      const img = parseImage(body?.image);
      if (!img.ok) return send(res, 400, { code: 'bad_image', error: img.error });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
      const allowed = budget.take(ip);
      if (!allowed.ok) return send(res, 429, { code: 'budget', error: allowed.error });
      const started = Date.now();
      try {
        const { result, model: used, usage } = await getReader().read(img.value);
        return send(res, 200, {
          reading: result,
          meta: { model: used, ms: Date.now() - started, inputTokens: usage?.input_tokens ?? null, outputTokens: usage?.output_tokens ?? null, at: new Date().toISOString() },
        });
      } catch (err) {
        if (err instanceof AiError) return send(res, err.status, { code: err.code, error: err.message });
        console.error('read failed:', err?.name || 'Error');
        return send(res, 500, { code: 'server', error: 'Something went wrong on the server.' });
      }
    }
    return send(res, 404, { code: 'not_found', error: 'Not found.' });
  };
}
