/* sw.js in a sandbox with a fake service-worker global: every push shows a notification (iOS requires it), bad data gets a safe default, a tap opens or focuses the app. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const SRC = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
function load() {
  const L = {}; const shown = []; const opened = []; const focused = []; let windows = [];
  const self = { addEventListener: (t, f) => { L[t] = f; }, skipWaiting: () => { self.skipped = true; },
    registration: { showNotification: async (title, o) => { shown.push({ title, ...o }); } },
    clients: { claim: async () => { self.claimed = true; }, matchAll: async () => windows, openWindow: async (u) => { opened.push(u); } } };
  vm.runInNewContext(SRC, { self, console });
  const fire = async (type, ev) => { let p; ev.waitUntil = (x) => { p = x; }; L[type](ev); await p; };
  return { L, self, shown, opened, focused, fire, setWindows: (w) => { windows = w; } };
}
const data = (v) => ({ json: () => (typeof v === 'string' ? JSON.parse(v) : v), text: () => String(v) });
test('install/activate take over at once; no fetch handler (the app loads exactly as before)', async () => {
  const s = load(); s.L.install({}); assert.equal(s.self.skipped, true); await s.fire('activate', {}); assert.equal(s.self.claimed, true);
  assert.deepEqual(Object.keys(s.L).sort(), ['activate', 'install', 'notificationclick', 'push']);
});
test('push shows the server text in Hebrew, right-to-left', async () => {
  const s = load(); await s.fire('push', { data: data({ title: 'Iron Log', body: 'האימון של היום מחכה לך.', lang: 'he', tag: 'ironlog-reminder' }) });
  assert.equal(s.shown.length, 1); const n = s.shown[0]; assert.equal(n.body, 'האימון של היום מחכה לך.'); assert.equal(n.dir, 'rtl'); assert.equal(n.lang, 'he'); assert.equal(n.tag, 'ironlog-reminder'); assert.equal(n.icon, '/icon-192.png');
});
test('English, and every kind of missing or broken payload still shows a notification', async () => {
  for (const [d, body] of [[data({ body: 'Time to train.', lang: 'en' }), 'Time to train.'], [null, 'הגיע הזמן להתאמן.'], [{ json() { throw new Error('x'); }, text: () => 'plain text' }, 'plain text'],
    [{ json() { throw new Error('x'); }, text() { throw new Error('y'); } }, 'הגיע הזמן להתאמן.'], [data(42), 'הגיע הזמן להתאמן.'], [data({ title: '', body: '   ' }), 'הגיע הזמן להתאמן.']]) {
    const s = load(); await s.fire('push', { data: d }); assert.equal(s.shown.length, 1); assert.equal(s.shown[0].body, body); assert.equal(s.shown[0].title, 'Iron Log'); }
});
test('long text is cut, not refused', async () => {
  const s = load(); await s.fire('push', { data: data({ title: 'x'.repeat(500), body: 'y'.repeat(900) }) }); assert.equal(s.shown[0].title.length, 80); assert.equal(s.shown[0].body.length, 240);
});
test('tapping the notification focuses an open app, or opens it', async () => {
  let s = load(); let closed = false; const win = { focus: async () => { s.focused.push(1); } }; s.setWindows([win]);
  await s.fire('notificationclick', { notification: { close: () => { closed = true; } } }); assert.equal(closed, true); assert.equal(s.focused.length, 1); assert.equal(s.opened.length, 0);
  s = load(); await s.fire('notificationclick', { notification: { close() {} } }); assert.deepEqual(s.opened, ['/']);
});
