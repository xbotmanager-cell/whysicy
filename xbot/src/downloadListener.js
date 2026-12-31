'use strict';
/**
 * XBOT download listener.
 *
 * Watches the bot folders for files the core loader downloads at runtime
 * (new or changed). Every detected file is COPIED to Xcloud under a
 * versioned, never-overwriting name. The original file is never moved,
 * deleted or modified — the bot keeps reading it exactly as before,
 * from the friend's server / local disk, unchanged.
 *
 * Logs (Render logs / terminal):
 *   [XBOT listener] DETECTED <path> (<bytes> bytes, sha256 <12>)
 *   [XBOT listener] UPLOADED OK <xcloud-name> (id <id>, <bytes> bytes)
 *   [XBOT listener] UPLOAD FAILED <path>: <reason> (will retry)
 *   [XBOT listener] SKIPPED <path>: <reason>
 *
 * Env (values set in Render, never in code):
 *   XCLOUD_API_KEY            required for upload (secret)
 *   XCLOUD_BASE_URL           default https://xcloud.lupinverse.site
 *   XCLOUD_PROJECT_ID         default prj_myas4iqm_x3wjta6z (Project BOT)
 *   XBOT_WATCH_DIRS           comma-separated dirs to watch
 *                             (default: bot folders under cwd, see below)
 *   XBOT_LISTENER_POLL_MS     poll interval, default 10000
 *   XBOT_LISTENER_UPLOAD_EXISTING=1  also upload files present at startup
 *                             (default: baseline only, upload new/changed)
 *   XBOT_LISTENER_STATE       state file path (hashes already uploaded)
 *   XBOT_LISTENER_MAX_MB      skip files larger than this, default 100
 *
 * Run standalone:  node src/downloadListener.js [dir ...]
 * Or in-process:   require('./src/downloadListener').startDownloadListener()
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const xc = require('./xcloud');

const TAG = '[XBOT listener]';
const log = (...a) => console.log(TAG, ...a);
const logErr = (...a) => console.error(TAG, ...a);

// Folders the Squichy/XBOT core loader is known to write into, plus cwd
// itself so a core file dropped anywhere in the bot root is caught.
// Exclusions below keep sessions/secrets/dependencies out.
const DEFAULT_DIRS = ['.', 'Squichy', 'allservices', 'database', 'setting', 'core', 'downloads', 'tmp'];

const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', 'sessions', 'session', 'auth', 'auth_info',
  'auth_info_baileys', '.wwebjs_auth', 'creds', 'credentials', '.cache',
]);
// Name patterns that must never leave the machine (secrets / sessions).
const EXCLUDED_FILE = /(^\.env($|\.)|token|secret|password|passwd|credential|creds|api[-_]?key|private[-_]?key|\.pem$|\.key$|\.enc$|session)/i;
const TEMP_FILE = /(\.tmp$|\.part$|\.partial$|\.crdownload$|~$|^\.#)/i;

function isExcluded(relPath) {
  const parts = relPath.split(path.sep);
  if (parts.some((p) => EXCLUDED_DIRS.has(p.toLowerCase()))) return 'excluded folder (sessions/secrets/node_modules)';
  const base = parts[parts.length - 1];
  if (base === '.xbot-listener-state.json') return 'listener state file';
  if (EXCLUDED_FILE.test(base)) return 'secret/session-looking filename';
  if (TEMP_FILE.test(base)) return 'temporary/partial download';
  return null;
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function versionedName(relPath, sha) {
  const ext = path.extname(relPath);
  const stem = path.basename(relPath, ext).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'file';
  const dirPart = path.dirname(relPath).split(path.sep)
    .filter((p) => p && p !== '.')
    .join('-').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  // Unique per content + time: a later version never overwrites an older one.
  return `xbot-dl-${dirPart ? dirPart + '-' : ''}${stem}-${stamp}-${sha.slice(0, 12)}${ext}`;
}

function walk(dir, base, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (e.isDirectory()) {
      if (EXCLUDED_DIRS.has(e.name.toLowerCase())) continue;
      walk(full, base, out);
    } else if (e.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

class DownloadListener {
  constructor(opts = {}) {
    this.dirs = (opts.dirs && opts.dirs.length ? opts.dirs
      : (process.env.XBOT_WATCH_DIRS ? process.env.XBOT_WATCH_DIRS.split(',').map((s) => s.trim()).filter(Boolean)
        : DEFAULT_DIRS)).map((d) => path.resolve(opts.cwd || process.cwd(), d));
    this.pollMs = Number(opts.pollMs || process.env.XBOT_LISTENER_POLL_MS || 10000);
    this.uploadExisting = opts.uploadExisting ?? process.env.XBOT_LISTENER_UPLOAD_EXISTING === '1';
    this.maxBytes = Number(process.env.XBOT_LISTENER_MAX_MB || 100) * 1024 * 1024;
    this.statePath = path.resolve(opts.cwd || process.cwd(),
      process.env.XBOT_LISTENER_STATE || '.xbot-listener-state.json');
    this.upload = opts.upload || ((name, buf) => xc.uploadBuffer(name, buf));
    this.listRemote = opts.listRemote || ((q) => xc.list(q));
    this.known = new Map();      // relPath -> {sha, size, mtimeMs}
    this.uploadedShas = new Set();
    this.pending = new Map();    // relPath -> {sha, attempts, nextTry}
    this.busy = false;
    this.stateDirty = false;
    this.watchDebounce = null;
    this.timer = null;
    this.watchers = [];
    this.loadState();
  }

  loadState() {
    try {
      const s = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
      for (const sha of s.uploadedShas || []) this.uploadedShas.add(sha);
      for (const [rel, v] of Object.entries(s.known || {})) this.known.set(rel, v);
    } catch { /* first run */ }
  }

  saveState() {
    if (!this.stateDirty) return; // avoid watch->scan->write loop
    this.stateDirty = false;
    try {
      fs.writeFileSync(this.statePath, JSON.stringify({
        updatedAt: new Date().toISOString(),
        uploadedShas: [...this.uploadedShas].slice(-5000),
        known: Object.fromEntries(this.known),
      }));
    } catch (e) { logErr('state save failed:', e.message); }
  }

  collect() {
    const seen = new Map();
    for (const dir of this.dirs) {
      if (!fs.existsSync(dir)) continue;
      const base = path.dirname(dir) === dir ? dir : (dir === process.cwd() ? dir : path.dirname(dir));
      for (const f of walk(dir, process.cwd(), [])) {
        if (!seen.has(f.full)) seen.set(f.full, f);
      }
      void base;
    }
    return [...seen.values()];
  }

  async alreadyOnXcloud(sha) {
    if (this.uploadedShas.has(sha)) return true;
    try {
      const d = await this.listRemote(sha.slice(0, 12));
      return (d.items || []).some((x) => String(x.name).includes(sha.slice(0, 12)));
    } catch { return false; } // listing failure must not block upload
  }

  async handleFile({ full, rel }, buf, sha) {
    const name = versionedName(rel, sha);
    try {
      const res = await this.upload(name, buf);
      const item = (res && (res.item || res.file || res)) || {};
      this.uploadedShas.add(sha); this.stateDirty = true;
      this.pending.delete(rel);
      log(`UPLOADED OK ${name} (id ${item.id || 'unknown'}, ${buf.length} bytes) <- ${rel}`);
      this.saveState();
      return true;
    } catch (e) {
      const prev = this.pending.get(rel) || { attempts: 0 };
      const attempts = prev.attempts + 1;
      this.pending.set(rel, { sha, attempts, nextTry: Date.now() + Math.min(attempts * 30000, 300000) });
      logErr(`UPLOAD FAILED ${rel} -> ${name}: ${e.message} (attempt ${attempts}, will retry)`);
      return false;
    }
  }

  /** One scan. Returns {detected, uploaded, failed, skipped}. */
  async scanOnce({ baseline = false } = {}) {
    const stats = { detected: 0, uploaded: 0, failed: 0, skipped: 0 };
    for (const f of this.collect()) {
      const why = isExcluded(f.rel);
      let st;
      try { st = fs.statSync(f.full); } catch { continue; }
      if (why) { stats.skipped++; continue; }
      if (st.size === 0) continue;
      if (st.size > this.maxBytes) {
        log(`SKIPPED ${f.rel}: larger than ${Math.round(this.maxBytes / 1048576)} MB`);
        stats.skipped++; continue;
      }
      const prev = this.known.get(f.rel);
      const unchanged = prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs;
      const retryDue = this.pending.has(f.rel) && this.pending.get(f.rel).nextTry <= Date.now();
      if (unchanged && !retryDue) continue;

      // Wait for the download to finish: size/mtime must be stable.
      await new Promise((r) => setTimeout(r, 400));
      let st2;
      try { st2 = fs.statSync(f.full); } catch { continue; }
      if (st2.size !== st.size || st2.mtimeMs !== st.mtimeMs) {
        log(`DETECTED (still downloading, waiting) ${f.rel} (${st2.size} bytes)`);
        continue; // next poll picks it up once stable
      }

      let buf;
      try { buf = fs.readFileSync(f.full); } catch (e) {
        logErr(`UPLOAD FAILED ${f.rel}: cannot read (${e.message})`);
        stats.failed++; continue;
      }
      const sha = sha256(buf);
      this.known.set(f.rel, { sha, size: st2.size, mtimeMs: st2.mtimeMs }); this.stateDirty = true;

      if (baseline && !this.uploadExisting) { stats.skipped++; continue; }
      if (prev && prev.sha === sha && !retryDue) continue;

      stats.detected++;
      log(`DETECTED ${f.rel} (${buf.length} bytes, sha256 ${sha.slice(0, 12)})`);
      if (await this.alreadyOnXcloud(sha)) {
        log(`SKIPPED ${f.rel}: same content already on Xcloud (sha256 ${sha.slice(0, 12)})`);
        this.uploadedShas.add(sha); this.stateDirty = true;
        this.pending.delete(f.rel);
        stats.skipped++;
        continue;
      }
      const ok = await this.handleFile(f, buf, sha);
      if (ok) stats.uploaded++; else stats.failed++;
    }
    this.saveState();
    return stats;
  }

  async start() {
    log(`watching: ${this.dirs.filter((d) => fs.existsSync(d)).join(', ') || '(no existing dirs)'}`);
    log(`poll every ${this.pollMs} ms; originals are copied only, never moved/deleted`);
    const base = await this.scanOnce({ baseline: true });
    log(`baseline done (${this.known.size} files known, ${base.skipped} pre-existing not uploaded` +
      `${this.uploadExisting ? ' — upload-existing ON' : ''})`);
    const tick = async () => {
      if (this.busy) return;
      this.busy = true;
      try { await this.scanOnce(); } catch (e) { logErr('scan error:', e.message); }
      this.busy = false;
    };
    this.timer = setInterval(tick, this.pollMs);
    this.timer.unref?.();
    // fs.watch for instant detection where supported; polling is the guarantee.
    for (const dir of this.dirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        const w = fs.watch(dir, { recursive: true }, (ev, name) => {
          if (name && String(name).endsWith('.xbot-listener-state.json')) return;
          clearTimeout(this.watchDebounce);
          this.watchDebounce = setTimeout(tick, 500);
        });
        w.on('error', () => {});
        this.watchers.push(w);
      } catch { /* polling still covers it */ }
    }
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    for (const w of this.watchers) try { w.close(); } catch {}
  }
}

function startDownloadListener(opts) {
  const listener = new DownloadListener(opts);
  listener.start().catch((e) => logErr('start failed:', e.message));
  return listener;
}

if (require.main === module) {
  const dirs = process.argv.slice(2);
  const listener = new DownloadListener(dirs.length ? { dirs } : {});
  listener.start().then(() => log('listener running (Ctrl+C to stop)'));
  process.on('SIGINT', () => { listener.stop(); process.exit(0); });
}

module.exports = { DownloadListener, startDownloadListener, isExcluded, versionedName };
