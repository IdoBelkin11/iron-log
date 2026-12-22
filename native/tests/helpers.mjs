/* Shared test helpers for the iPhone app.
 *
 * - Test copies of the web app: ../public is copied to a temp folder and one line is added to index.html that exposes the
 *   app's closure to the test (window.__T). The real files are never changed.
 * - FakeNative: a stand-in for the Swift plugin (IronLogPlugin.swift), run in the test process. Its liveSync follows the same
 *   rules as LiveActivityController.apply(), so the tests check what JavaScript sends AND what the bridge would do with it.
 *   It is a simulation: it does not prove the Swift code compiles or behaves the same on a device. */
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const NATIVE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = join(NATIVE_DIR, '..');
export const PUBLIC = join(REPO, 'public');
export const IOS = join(NATIVE_DIR, 'ios', 'App');

/** Chrome or Chromium for the browser tests: CHROME_PATH, a system Chrome, or Playwright's own download. */
export async function findChrome() {
  const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  try { const { chromium } = await import('playwright-core'); const p = chromium.executablePath(); if (p && existsSync(p)) return p; } catch (e) { /* none */ }
  return null;
}

/** index.html of the live web release (v9.4, or WEB_BASELINE), for side-by-side comparisons. */
export const WEB_BASELINE = process.env.WEB_BASELINE || 'db271dbe82b24617369fc36c363ba49ce11b4d35';
export function committedIndexHtml() {
  try {
    return execFileSync('git', ['-C', REPO, 'show', `${WEB_BASELINE}:public/index.html`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`Web baseline ${WEB_BASELINE} is not in this clone. Run: git fetch --depth=1 origin ${WEB_BASELINE}`);
  }
}

/** A test copy of the web app with the closure hook; `html` defaults to the working copy of public/index.html. */
export function testSite(html) {
  const dir = mkdtempSync(join(tmpdir(), 'ironlog-site-'));
  cpSync(PUBLIC, dir, { recursive: true });
  const src = html ?? readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const tail = '})();\n</script>';
  if (src.split(tail).length !== 2) throw new Error('test hook: closing of the app script not found exactly once');
  writeFileSync(join(dir, 'index.html'), src.replace(tail, 'window.__T = (c) => eval(c);   /* TEST HOOK, test copy only */\n' + tail));
  return dir;
}

/** Several builds side by side on ONE origin (shared localStorage): { folder: html } → a folder per build, each a test copy. */
export function testSites(builds) {
  const root = mkdtempSync(join(tmpdir(), 'ironlog-sites-'));
  for (const [sub, html] of Object.entries(builds)) cpSync(testSite(html), join(root, sub), { recursive: true });
  return root;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
/** Static server on a free port. Resolves { url, close }. */
export function serve(dir) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = join(dir, path.endsWith('/') ? path + 'index.html' : path);
      if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => server.close(r)) }));
  });
}

/** Runs `fn(arg)` inside the app's closure (needs a test copy). */
export const ev = (page, fn, arg) => page.evaluate(([src, a]) => window.__T('(' + src + ')')(a), [fn.toString(), arg === undefined ? null : arg]);

/** Keys the Swift side reads from a liveSync state (IronLogPlugin.swift, LiveWorkoutState.init). */
export function swiftStateContract() {
  const src = readFileSync(join(IOS, 'App', 'IronLogPlugin.swift'), 'utf8');
  const init = src.slice(src.indexOf('init?(json o:'), src.indexOf('// MARK: - Live Activity controller'));
  const top = new Set([...init.matchAll(/\b(?:text|date)\("([a-zA-Z]+)"/g)].map((m) => m[1]));
  if (/o\["rtl"\]/.test(init)) top.add('rtl');
  if (/o\["labels"\]/.test(init)) top.add('labels');
  const labels = new Set([...init.matchAll(/\blabel\("([a-zA-Z]+)"/g)].map((m) => m[1]));
  const methods = new Set([...src.matchAll(/CAPPluginMethod\(name: "([a-zA-Z]+)"/g)].map((m) => m[1]));
  const jsName = (src.match(/jsName = "([^"]+)"/) || [])[1];
  return { top, labels, methods, jsName, required: ['workoutId', 'startedAt'] };
}

/** Stand-in for IronLogPlugin.swift (same rules as LiveActivityController.apply). */
export class FakeNative {
  constructor() {
    this.calls = []; this.activities = []; this.dismissed = new Set(); this.enabled = true; this.backup = null; this.shared = null;
    this.started = 0; this.maxAlive = 0; this.seq = 0; this.now = () => Date.now();
    /* iOS notification center: permission, what the user answers to the prompt, pending and shown notifications */
    this.notif = { status: 'notDetermined', answer: 'granted', prompts: 0, pending: new Map(), delivered: [], settingsOpened: 0, maxPending: 0 };
  }
  remCalls() { return this.calls.filter((c) => c.method.startsWith('reminders')); }
  /** like Reminders.parse in IronLogPlugin.swift: the whole list is refused if one entry is wrong */
  remParse(items) {
    if (!Array.isArray(items) || items.length > 32) throw new Error('INVALID_REMINDERS');
    const seen = new Set();
    for (const o of items) {
      const p = typeof o.date === 'string' ? o.date.split('-').map(Number) : [];
      const ok = o && /^[0-9]{8}-[0-9]{1,2}$/.test(o.id) && !seen.has(o.id) && Number.isInteger(o.hour) && o.hour >= 0 && o.hour <= 23
        && typeof o.title === 'string' && o.title && o.title.length <= 100 && typeof o.body === 'string' && o.body && o.body.length <= 300
        && p.length === 3 && o.id === `${String(p[0]).padStart(4, '0')}${String(p[1]).padStart(2, '0')}${String(p[2]).padStart(2, '0')}-${o.hour}`;
      if (!ok) throw new Error('INVALID_REMINDERS'); seen.add(o.id);
    }
  }
  remStatus() { const st = this.notif.status; return { status: st, granted: ['granted', 'provisional', 'ephemeral'].includes(st) }; }
  remClear() { const n = this.notif.pending.size; this.notif.pending.clear(); this.notif.delivered = []; return n; }
  /** iOS firing what is due, with the app closed (fire time = that date and hour on the phone's clock, given as epoch ms by the test) */
  remFire(isDue) { for (const [id, it] of [...this.notif.pending]) if (isDue(it)) { this.notif.pending.delete(id); this.notif.delivered.push(it); } }
  alive() { return this.activities.filter((a) => a.state === 'active' || a.state === 'stale'); }
  liveCalls() { return this.calls.filter((c) => c.method === 'liveSync'); }
  /** `at`: the page's clock (Date.now() in the page) when the call was made. */
  handle(plugin, method, opts, at) {
    if (typeof at === 'number') this.now = () => at;
    this.calls.push({ plugin, method, opts: JSON.parse(JSON.stringify(opts ?? {})), at });
    if (plugin !== 'IronLog') throw new Error('unknown plugin ' + plugin);
    let out;
    switch (method) {
      case 'liveSync': out = this.sync(opts && opts.state != null ? opts.state : null); break;
      case 'liveStatus': out = { enabled: this.enabled, activities: this.alive().map((a) => ({ workoutId: a.workoutId, state: a.state })) }; break;
      case 'saveBackup': {
        const p = JSON.parse(opts.json); if (p.format !== 'iron-log-export') throw new Error('INVALID_BACKUP');
        const old = this.backup && JSON.parse(this.backup.json);
        if (p.workouts.length === 0 && old && old.workouts.length > 0) { out = { saved: false, reason: 'wouldEmpty' }; break; }
        this.backup = { json: opts.json, workouts: p.workouts.length, savedAt: this.now() }; out = { saved: true, workouts: p.workouts.length };
        if (opts.week != null) { const k = JSON.parse(opts.week); out.weekSaved = k.format === 'iron-log-week'; if (out.weekSaved) this.weekFile = opts.week; }   /* like WeekFile.write */
        break;
      }
      case 'readBackup': out = this.backup ? { ...this.backup } : {}; break;
      case 'shareFile': this.shared = { name: opts.name, text: opts.text }; out = { completed: true }; break;
      case 'remindersStatus': out = this.remStatus(); break;
      case 'remindersRequest': if (this.notif.status === 'notDetermined') { this.notif.prompts++; this.notif.status = this.notif.answer; } out = this.remStatus(); break;
      case 'remindersClear': out = { removed: this.remClear() }; break;
      case 'openSettings': this.notif.settingsOpened++; out = { opened: true }; break;
      case 'haptic': if (!['select', 'light', 'medium', 'success', 'warning'].includes(opts.k)) throw new Error('INVALID_HAPTIC'); (this.haptics = this.haptics || []).push(opts.k); out = {}; break;
      case 'remindersSync': {
        this.remParse(opts.items);
        if (!this.remStatus().granted) { const removed = this.remClear(); out = { scheduled: 0, removed, failed: 0, pending: [], status: this.notif.status }; break; }
        const want = new Set(opts.items.map((x) => x.id)); let removed = 0;
        for (const id of [...this.notif.pending.keys()]) if (!want.has(id)) { this.notif.pending.delete(id); removed++; }
        if (opts.clearDelivered) this.notif.delivered = [];
        for (const it of opts.items) this.notif.pending.set(it.id, { ...it });   /* the same id replaces itself */
        this.notif.maxPending = Math.max(this.notif.maxPending, this.notif.pending.size);
        out = { scheduled: this.notif.pending.size, removed, failed: 0, pending: [...this.notif.pending.keys()].sort(), status: 'granted' }; break;
      }
      default: throw new Error('no method ' + method);
    }
    this.maxAlive = Math.max(this.maxAlive, this.alive().length);
    return out;
  }
  end(a, policy) { a.state = 'ended'; a.policy = policy; }
  sync(state) {
    const all = this.alive();
    if (!state) { all.forEach((a) => this.end(a, 'immediate')); return { action: all.length ? 'ended' : 'none', activities: 0, enabled: this.enabled }; }
    if (typeof state.workoutId !== 'string' || !state.workoutId || typeof state.startedAt !== 'number') throw new Error('INVALID_STATE');
    let current = null;
    for (const a of all) { if (!current && a.workoutId === state.workoutId) current = a; else this.end(a, 'immediate'); }
    if (state.finishedAt != null) {
      if (!current) return { action: 'none', activities: 0, enabled: this.enabled };
      current.content = state; this.end(current, 'after'); return { action: 'finished', activities: 0, enabled: this.enabled };
    }
    if (state.pausedAt == null && this.now() - state.startedAt > 8 * 3600e3) {
      if (current) this.end(current, 'immediate'); return { action: 'expired', activities: 0, enabled: this.enabled };
    }
    const resting = state.restEnd != null && state.pausedAt == null && state.restEnd > this.now();
    const staleDate = resting ? state.restEnd : null;
    if (current) { current.content = state; current.staleDate = staleDate; current.updates++; return { action: 'updated', activities: 1, enabled: this.enabled }; }
    if (!this.enabled) return { action: 'disabled', activities: 0, enabled: false };
    if (this.dismissed.has(state.workoutId)) return { action: 'dismissedByUser', activities: 0, enabled: true };
    this.activities.push({ id: 'a' + (++this.seq), workoutId: state.workoutId, state: 'active', content: state, staleDate, updates: 0 });
    this.started++;
    return { action: 'started', activities: 1, enabled: true };
  }
}

/** Opens a page. native: a FakeNative bound as window.Capacitor (the same object can be reused across pages = app relaunch). */
export async function openApp(browser, url, { context, native, time, lang = 'he', onboard = true, prog = 4 } = {}) {
  const ctx = context || await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);   /* a missing element fails fast instead of hanging the run */
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  /* deterministic randomness: the same ids in every build */
  await page.addInitScript(() => {
    let s = 7; const next = () => (s = (s * 1103515245 + 12345) & 0x7fffffff);
    crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i++) a[i] = next() & 0xff; return a; };
    Math.random = () => (next() % 100000) / 100000;
  });
  if (native) {
    await page.exposeFunction('__nativeCall', (plugin, method, opts, at) => native.handle(plugin, method, opts, at));
    await page.addInitScript(() => {
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios',
        nativePromise: (plugin, method, opts) => window.__nativeCall(plugin, method, opts === undefined ? {} : opts, Date.now()) };
    });
  }
  if (time != null) { await page.clock.install({ time }); await page.clock.pauseAt(time); }
  await page.goto(url, { waitUntil: 'load' });
  for (let i = 0; i < 100; i++) { const ok = await page.evaluate(() => typeof window.__T === 'function').catch(() => false); if (ok) break; await page.waitForTimeout(50); }
  if (time != null) await page.clock.runFor(1500); else await page.waitForTimeout(900);   /* launch screen away */
  if (onboard) {
    await ev(page, ({ lang, prog }) => { S.onboarded = true; S.lang = lang; if (S.prog !== prog) { S.prog = prog; S.queue = 0; } persist(); render(); }, { lang, prog });
  }
  return { page, ctx, errors };
}

/** Advances the page clock (paused clock) and lets timers and promises run. */
export async function tick(page, ms = 50) { await page.clock.runFor(ms); await page.waitForTimeout(20); }
export async function click(page, sel) { await page.locator(sel).first().click(); await tick(page, 60); }
export const appNow = (page) => page.evaluate(() => Date.now());
