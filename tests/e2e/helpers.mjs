/* Browser test helpers for the web app (public/index.html), run in a real Chrome through playwright-core.
 *
 * - Test copies only: public/ is copied to a temp folder and one line is added to index.html that exposes the app's closure to
 *   the test (window.__T). The real files are never changed.
 * - playwright-core is not a dependency of the site (Netlify never installs it). Before running: npm i --no-save playwright-core
 *   then: npm run test:e2e   (Chrome/Chromium: CHROME_PATH, a system Chrome, or Playwright's own download). */
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PUBLIC = join(REPO, 'public');

export async function loadPlaywright() { try { return await import('playwright-core'); } catch (e) { return null; } }
export async function findChrome(pw) {
  const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  try { const p = pw && pw.chromium.executablePath(); if (p && existsSync(p)) return p; } catch (e) { /* none */ }
  return null;
}

/** index.html of the previous production release (v9.5, 90e839b) for before/after comparisons. A fixed commit, never HEAD. */
export const PREV_RELEASE = process.env.PREV_RELEASE || '90e839b';
export function previousIndexHtml() {
  return execFileSync('git', ['-C', REPO, 'show', `${PREV_RELEASE}:public/index.html`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const hook = (src) => {
  const tail = '})();\n</script>';
  if (src.split(tail).length !== 2) throw new Error('test hook: closing of the app script not found exactly once');
  return src.replace(tail, 'window.__T = (c) => eval(c);   /* TEST HOOK, test copy only */\n' + tail);
};
/** A test copy of the site; `builds` = { folder: html } puts several builds side by side on ONE origin (shared localStorage). */
export function testSite(builds) {
  const dir = mkdtempSync(join(tmpdir(), 'ironlog-web-'));
  const all = builds || { '': readFileSync(join(PUBLIC, 'index.html'), 'utf8') };
  for (const [sub, html] of Object.entries(all)) { const d = join(dir, sub); mkdirSync(d, { recursive: true }); cpSync(PUBLIC, d, { recursive: true }); writeFileSync(join(d, 'index.html'), hook(html)); }
  return dir;
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.glb': 'model/gltf-binary' };
export function serve(dir) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (path.endsWith('/')) path += 'index.html';
      const file = join(dir, path);
      if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => server.close(r)) }));
  });
}

/** Runs `fn(arg)` inside the app's closure (test copies only). */
export const ev = (page, fn, arg) => page.evaluate(([src, a]) => window.__T('(' + src + ')')(a), [fn.toString(), arg === undefined ? null : arg]);
export async function tick(page, ms = 50) { await page.clock.runFor(ms); await page.waitForTimeout(20); }
export const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);   /* Israel, winter time */

/** Opens the app at `url` with a fake clock; onboarded, 4-day program, English unless asked. */
export async function openApp(ctx, url, { time, lang = 'en', prog = 4, onboard = true, fresh = true } = {}) {
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  if (time != null) { await page.clock.install({ time }); await page.clock.pauseAt(time); }
  await page.goto(url, { waitUntil: 'load' });
  for (let i = 0; i < 100; i++) { if (await page.evaluate(() => typeof window.__T === 'function').catch(() => false)) break; await page.waitForTimeout(50); }
  if (time != null) await page.clock.runFor(1500); else await page.waitForTimeout(900);   /* launch screen away */
  if (onboard) await ev(page, ({ lang, prog, fresh }) => { S.onboarded = true; S.lang = lang; if (fresh && S.prog !== prog) switchProgram(S, prog); persist(); render(); }, { lang, prog, fresh });
  return { page, errors };
}
