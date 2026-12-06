// Local server: static files from public/ plus the API.
//   npm start                      -> http://127.0.0.1:8787 (demo mode without a key)
//   GEMINI_API_KEY=... npm start    -> live mode (Gemini API)
// HOST=0.0.0.0 for a hosted deploy (Render, Railway, a VM).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler, Budget } from './handler.js';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const live = Boolean(process.env.GEMINI_API_KEY);
let reader = null;
const handler = createHandler({
  live,
  model: process.env.REPLOT_MODEL || 'gemini-3.5-flash-lite',
  getReader: () => reader,
  budget: new Budget({
    perDay: Number(process.env.REPLOT_DAILY_LIMIT) || 150,
    perIpHour: Number(process.env.REPLOT_PER_IP_HOUR) || 30,
  }),
});
if (live) {
  const { Reader } = await import('./ai.js');
  reader = new Reader();
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  const path = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  if (path.startsWith('/api/')) return handler(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const file = normalize(root + (path.endsWith('/') ? `${path}index.html` : path).replace(/^\/+/, ''));
  if (!file.startsWith(root.replace(/[\\/]$/, '') + sep) && file !== root) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`Replot on http://${host}:${port} (${live ? 'live' : 'demo'} mode)`));
