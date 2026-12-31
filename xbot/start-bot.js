'use strict';
/*
 * XBOT Render starter.
 * The bot's first run asks two terminal questions (language 1-4, then
 * WhatsApp number). Render has no terminal, so this wrapper spawns the
 * bot, watches its output for those prompts, and answers them from env:
 *   BOT_LANGUAGE  1=English (default), 2=French, 3=Spanish, 4=Haitian Creole
 *   BOT_NUMBER    digits only, e.g. 2557xxxxxxxx
 * If .squichy.json already has a registration key, the bot skips the
 * questions itself and nothing is fed. Stdin is kept open afterwards so
 * the bot's readline does not see EOF and exit.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const stateFile = path.join(root, '.squichy.json');

let alreadyRegistered = false;
try {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8') || '{}');
  alreadyRegistered = Boolean(state && state.key);
} catch (_) { /* no state yet: first run */ }

const language = /^[1-4]$/.test(String(process.env.BOT_LANGUAGE || '').trim())
  ? String(process.env.BOT_LANGUAGE).trim()
  : '1';
const number = String(process.env.BOT_NUMBER || '').replace(/\D/g, '');

const child = spawn(process.execPath, [path.join(root, 'index.js')], {
  cwd: root,
  env: process.env,
  stdio: ['pipe', 'pipe', 'pipe'],
});

let sentLanguage = alreadyRegistered;
let sentNumber = alreadyRegistered;
let buffer = '';

function maybeAnswer(chunk) {
  if (sentLanguage && sentNumber) return;
  buffer += chunk;
  if (!sentLanguage && /Type the number \(1-4\)|Choisissez|Elige|Chwazi/i.test(buffer)) {
    child.stdin.write(language + '\n');
    console.log('[XBOT starter] language answered from BOT_LANGUAGE=' + language);
    sentLanguage = true;
    buffer = '';
    return;
  }
  if (sentLanguage && !sentNumber && /WhatsApp number|Numéro WhatsApp|Número de WhatsApp|Nimewo WhatsApp/i.test(buffer)) {
    if (!number) {
      console.error('[XBOT starter] BOT_NUMBER env is missing — set it on Render (digits only) and redeploy.');
      return;
    }
    child.stdin.write(number + '\n');
    console.log('[XBOT starter] bot number answered from BOT_NUMBER env');
    sentNumber = true;
    buffer = '';
  }
}

child.stdout.on('data', (d) => { process.stdout.write(d); maybeAnswer(d.toString()); });
child.stderr.on('data', (d) => { process.stderr.write(d); maybeAnswer(d.toString()); });

// Fallback: if prompt wording changes, answer after a short wait.
if (!alreadyRegistered) {
  setTimeout(() => {
    if (!sentLanguage) { child.stdin.write(language + '\n'); sentLanguage = true; console.log('[XBOT starter] language answered (fallback)'); }
    setTimeout(() => {
      if (!sentNumber && number) { child.stdin.write(number + '\n'); sentNumber = true; console.log('[XBOT starter] bot number answered (fallback)'); }
    }, 3000);
  }, 8000);
}

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { try { child.kill(sig); } catch (_) {} });
}
child.on('exit', (code, signal) => {
  console.error('[XBOT starter] bot exited code=' + code + ' signal=' + signal);
  process.exit(code == null ? 1 : code);
});
