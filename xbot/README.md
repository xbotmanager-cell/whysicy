# XBOT

WhatsApp bot (renamed from Squichy, owner permission claimed by Micknella) + Xcloud integration.

## Xcloud API (verified live 2026-12-31)
- Base: https://xcloud.lupinverse.site
- Auth: header `X-API-Key: <key>` (or Authorization Bearer)
- `GET /api/v1/usage`, `GET /api/v1/files?limit=&q=`, `GET /api/v1/folders`
- `POST /api/v1/files/upload` multipart field `file`
- `GET /api/v1/files/:id/download`, `/direct`, `/metadata`
- Providers live: postfile + internet_archive configured (publicOnly), gofile/huggingface not configured. Uploads are public-visibility, so sessions MUST be encrypted before upload (done in src/sessionSync.js AES-256-GCM).

## Rename to XBOT (apply in bot config)
setting/config.js: botName="XBOT", footer="XBOT", packname="XBOT", author="MICKNELLA", thumbnail/gambar = "https://xcloud.lupinverse.site/api/v1/files/file_32a5a3094af9/direct" (black cotton X with Christmas hat, no words/WhatsApp icons; local copy assets/xbot.webp), location="Tanzania".
Bot image (Xcloud): https://xcloud.lupinverse.site/api/v1/files/file_32a5a3094af9/direct
package.json: name="xbot", author="Micknella".

## Core versioning
src/coreVersions.js: checks GATE_URL periodically, hashes, saves changed core to Xcloud as xbot-core-v<N>-<sha>.zip, never overwrites. Choose/reverse by selecting version name.
BLOCKED: rewiring the obfuscated loader to load core from Xcloud instead of gate was NOT done — loader protocol is obfuscated and executing/deobfuscating it was not verified safe/permitted in this environment. Need owner to provide core files/protocol docs, then loader can point to Xcloud version.

## Sessions
src/sessionSync.js: encrypt session folder -> upload xbot-sessions-<time>.json.enc every XBOT_SESSION_SYNC_MINUTES; restore latest on restart.

## Render (Background Worker)
Build: npm install
Start: node xbot/start-bot.js (answers first-run language/number prompts from BOT_LANGUAGE=1 English + BOT_NUMBER env; Render has no terminal)
One service (pairing + bot): node xbot/server.js & node xbot/start-bot.js
Env names only (set values in Render, never commit):
XCLOUD_API_KEY, XCLOUD_BASE_URL, XCLOUD_PROJECT_ID=prj_myas4iqm_x3wjta6z (Project BOT), XBOT_SESSION_SECRET, XBOT_SESSION_SYNC_MINUTES, GATE_URL, XBOT_GATE_CHECK_HOURS, BOT_NUMBER, BOT_LANGUAGE=1, OWNER_NUMBER

## Pairing website (2026-12-31)
- Page: public/index.html (clean modern dark neon, lupinverse family style;
  xmonitor.lupinverse.site is a SPA whose text could not be fetched here,
  so exact style match is unproven - visual check by Micknella needed)
- Server: server.js (zero-dependency Node http, PORT env)
- API: POST /api/pair {number} -> {code}; GET /api/status/:number;
  GET /api/health. Rate limit 8 pair requests / 10 min / IP.
- Pairing: src/pairing.js - REAL Baileys flow when @whiskeysockets/baileys
  installed (per-number auth folder sessions/<number>, requestPairingCode,
  on connect sessions sync encrypted to Xcloud via src/sessionSync.js).
  STUB: if Baileys missing, /api/pair returns 503 (no fake code).
  DEMO: XBOT_PAIRING_MODE=demo returns demo code XBOT2027 (UI preview only).
- Render: Web Service xbot-pairing, Build npm install, Start node xbot/server.js.
  Env: XCLOUD_API_KEY, XCLOUD_BASE_URL, XCLOUD_PROJECT_ID,
  XBOT_SESSION_SECRET, XBOT_PAIRING_MODE=auto. Suggested domain:
  pair.lupinverse.site or xbot.lupinverse.site (CNAME to Render).
- Unproven: real WhatsApp pairing with a live number (not tested here);
  session persistence across Render restarts relies on Xcloud sync/restore.

## Download listener (2026-12-31)
- src/downloadListener.js watches bot folders (default cwd + Squichy,
  allservices, database, setting, core, downloads, tmp; override with
  XBOT_WATCH_DIRS) via fs.watch + polling (XBOT_LISTENER_POLL_MS, 10s).
- New/changed files the core loader downloads are COPIED to Xcloud as
  xbot-dl-<path>-<timestamp>-<sha12>.<ext> — versioned, never overwritten,
  same content deduped by sha256. Originals never moved/deleted/modified;
  bot keeps reading files from the friend's server unchanged.
- Excluded: sessions/auth folders, node_modules, .git, .env, and any
  token/secret/password/credential/session-looking filename, temp files.
- Logs: `[XBOT listener] DETECTED ...`, `UPLOADED OK ... (id ...)`,
  `UPLOAD FAILED ... (will retry)`, `SKIPPED ...`.
- Run: `npm run listener` standalone, or XBOT_LISTENER=1 with server.js.
  Env: XCLOUD_API_KEY (secret, Render only), XCLOUD_PROJECT_ID,
  XBOT_WATCH_DIRS, XBOT_LISTENER_UPLOAD_EXISTING=1 to also upload
  pre-existing files (default baseline only).
- Tested 2026-12-31: dummy core drop DETECTED + UPLOADED OK to Xcloud
  (file_66eac35b477c), changed file uploaded as new version
  (file_196f3c0067ae), token.js + sessions/ excluded, simulated failure
  logged UPLOAD FAILED with retry, original file untouched.
