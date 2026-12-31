'use strict';
/**
 * XBOT pairing website server (zero-dependency Node http).
 * Serves public/ and the pairing API. Deploy as a Render Web Service:
 *   Build: npm install    Start: node server.js    (PORT from Render)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const pairing = require('./src/pairing');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.css': 'text/css', '.js': 'text/javascript', '.ico': 'image/x-icon' };

// Simple per-IP rate limit for pairing requests.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 8;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4096) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'xbot-pairing',
        mode: process.env.XBOT_PAIRING_MODE || 'auto' });
    }
    if (url.pathname === '/api/pair' && req.method === 'POST') {
      const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || '?';
      if (rateLimited(ip)) {
        return sendJson(res, 429, { error: 'Too many requests. Wait a few minutes and try again.' });
      }
      const body = JSON.parse((await readBody(req)) || '{}');
      const result = await pairing.requestPairing(body.number);
      return sendJson(res, 200, { ok: true, ...result });
    }
    const statusMatch = url.pathname.match(/^\/api\/status\/(\d{10,15})$/);
    if (statusMatch) {
      return sendJson(res, 200, { ok: true, number: statusMatch[1],
        status: pairing.getStatus(statusMatch[1]) });
    }
    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Not found' });
    }

    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const full = path.join(PUBLIC, path.normalize(file));
    if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(PUBLIC, 'index.html')));
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600' });
    fs.createReadStream(full).pipe(res);
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, () => console.log('[XBOT pairing] listening on :' + PORT));

// Optional: download listener (copies core-loader downloads to Xcloud).
// Enable with XBOT_LISTENER=1; see src/downloadListener.js.
if (process.env.XBOT_LISTENER === '1') {
  require('./src/downloadListener').startDownloadListener();
}
