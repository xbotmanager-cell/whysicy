'use strict';
/**
 * XBOT pairing manager (Baileys pairing-code flow).
 *
 * REAL when @whiskeysockets/baileys is installed (npm install):
 *   - one auth-state folder per number under SESSIONS_DIR/<number>
 *   - requestPairingCode(number) returns the 8-char code for the page
 *   - on connection open, session is marked connected and synced to
 *     Xcloud (encrypted) via src/sessionSync.js when env is configured
 * STUB when Baileys is missing or XBOT_PAIRING_MODE=stub:
 *   - /api/pair returns 503 with a clear message (never a fake code),
 *     unless XBOT_PAIRING_MODE=demo which returns a clearly-demo code
 *     for UI preview only.
 */
const fs = require('fs');
const path = require('path');

const SESSIONS_DIR = process.env.XBOT_SESSIONS_DIR || path.join(__dirname, '..', 'sessions');
const MODE = (process.env.XBOT_PAIRING_MODE || 'auto').toLowerCase(); // auto | stub | demo

const states = new Map(); // number -> { status, sock, updatedAt }
let baileys = null;
let baileysTried = false;

async function loadBaileys() {
  if (baileysTried) return baileys;
  baileysTried = true;
  if (MODE === 'stub' || MODE === 'demo') return null;
  try {
    baileys = await import('@whiskeysockets/baileys');
  } catch (e) {
    console.warn('[XBOT pairing] Baileys not installed:', e.message);
    baileys = null;
  }
  return baileys;
}

function cleanNumber(raw) {
  const n = String(raw || '').replace(/[^0-9]/g, '');
  return n.length >= 10 && n.length <= 15 ? n : null;
}

function getStatus(number) {
  const s = states.get(number);
  if (s) return s.status;
  // Session folder with creds on disk = previously paired.
  const creds = path.join(SESSIONS_DIR, number, 'creds.json');
  return fs.existsSync(creds) ? 'paired' : 'unknown';
}

async function syncSessionsToXcloud() {
  if (!process.env.XCLOUD_API_KEY || !process.env.XBOT_SESSION_SECRET) return;
  try {
    const { saveSessions } = require('./sessionSync');
    await saveSessions(SESSIONS_DIR);
    console.log('[XBOT pairing] sessions synced to Xcloud');
  } catch (e) {
    console.warn('[XBOT pairing] session sync failed:', e.message);
  }
}

async function requestPairing(rawNumber) {
  const number = cleanNumber(rawNumber);
  if (!number) {
    const err = new Error('Enter a valid WhatsApp number with country code, e.g. 255712345678.');
    err.status = 400;
    throw err;
  }

  if (MODE === 'demo') {
    states.set(number, { status: 'waiting', updatedAt: Date.now() });
    return { code: 'XBOT2027', demo: true, number };
  }

  const B = await loadBaileys();
  if (!B) {
    const err = new Error('Pairing service is not ready yet. Please try again later.');
    err.status = 503;
    err.stub = true;
    throw err;
  }

  const existing = states.get(number);
  if (existing && existing.status === 'connected') {
    const err = new Error('This number is already connected to XBOT.');
    err.status = 409;
    throw err;
  }
  if (existing && existing.sock) {
    try { existing.sock.end(undefined); } catch (e) { /* ignore */ }
  }

  const authDir = path.join(SESSIONS_DIR, number);
  fs.mkdirSync(authDir, { recursive: true });
  const { state, saveCreds } = await B.useMultiFileAuthState(authDir);
  const { version } = await B.fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  const sock = B.default({
    version,
    auth: state,
    printQRInTerminal: false,
    browser: B.Browsers ? B.Browsers.ubuntu('Chrome') : undefined,
    logger: { level: 'silent', child: () => ({ level: 'silent' }) },
  });

  const entry = { status: 'waiting', sock, updatedAt: Date.now() };
  states.set(number, entry);
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    if (u.connection === 'open') {
      entry.status = 'connected';
      entry.updatedAt = Date.now();
      console.log('[XBOT pairing] connected:', number);
      syncSessionsToXcloud();
    } else if (u.connection === 'close') {
      if (entry.status !== 'connected') entry.status = 'closed';
      entry.updatedAt = Date.now();
    }
  });

  if (sock.authState.creds.registered) {
    entry.status = 'connected';
    const err = new Error('This number is already connected to XBOT.');
    err.status = 409;
    throw err;
  }

  // Baileys needs the socket to reach the pairing stage first.
  await new Promise((r) => setTimeout(r, 2500));
  const code = await sock.requestPairingCode(number);
  return { code, number };
}

module.exports = { requestPairing, getStatus, cleanNumber, SESSIONS_DIR };
