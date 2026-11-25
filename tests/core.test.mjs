import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { handleRegister, runSend, memoryStore, localParts, hashSecret, checkSchedule, payloadFor, PREFIX } from '../netlify/lib/push-core.mjs';

const b64u = (n) => randomBytes(n).toString('base64url');
const NOW = Date.parse('2026-11-25T10:00:00Z');   /* Wednesday, Israel winter time (UTC+2) */
const sub = (host = 'web.push.apple.com') => ({ endpoint: `https://${host}/QH${b64u(40)}`, keys: { p256dh: b64u(65), auth: b64u(16) } });
const sched = (start = '2026-11-25', yes = [true, false, true, false, true, false, false]) => yes.map((n, k) => { const d = new Date(Date.parse(start + 'T12:00:00Z') + k * 864e5); return { d: d.toISOString().slice(0, 10), n }; });
const call = (store, body, o = {}) => handleRegister({ method: o.method || 'POST', headers: { 'content-type': o.type || 'application/json', origin: o.origin ?? 'https://dev.example' }, text: typeof body === 'string' ? body : JSON.stringify(body) },
  { store, now: () => o.now ?? NOW, allowedOrigins: ['https://dev.example'], maxDevices: o.max });
const dev = () => ({ id: b64u(16), secret: b64u(32), subscription: sub() });

test('register stores only the subscription, a hash of the secret, the yes/no list and the language', async () => {
  const s = memoryStore(); const d = dev();
  const r = await call(s, { action: 'register', ...d, schedule: sched(), lang: 'he' }); assert.equal(r.status, 200);
  const rec = await s.get(PREFIX + d.id);
  assert.deepEqual(Object.keys(rec).sort(), ['created', 'lang', 'lastSent', 'schedule', 'secretHash', 'sub', 'updated', 'v']);
  assert.equal(rec.secretHash, hashSecret(d.secret)); assert.ok(!JSON.stringify(rec).includes(d.secret), 'the secret itself is never stored');
  assert.deepEqual(rec.sub, d.subscription);
});
test('extra fields are refused: a schedule entry may hold only a date and yes/no', async () => {
  const s = memoryStore(); const d = dev();
  const bad = sched(); bad[0].session = 'Upper A';
  assert.equal((await call(s, { action: 'register', ...d, schedule: bad })).status, 400);
  const bad2 = sched(); bad2[1].n = 'yes';
  assert.equal((await call(s, { action: 'register', ...d, schedule: bad2 })).status, 400);
  assert.equal((await call(s, { action: 'register', ...d, schedule: sched('2027-03-01') })).status, 400, 'far-future dates refused');
  assert.equal((await call(s, { action: 'register', ...d, schedule: [...sched(), ...sched('2026-12-02')] })).status, 400, 'more than 8 days refused');
  assert.equal(s.m.size, 0);
});
test('a different secret cannot read, change or delete another phone\'s record', async () => {
  const s = memoryStore(); const d = dev(); await call(s, { action: 'register', ...d, schedule: sched() });
  const other = b64u(32);
  assert.equal((await call(s, { action: 'update', id: d.id, secret: other, schedule: sched('2026-11-25', [false, false, false, false, false, false, false]) })).status, 403);
  assert.equal((await call(s, { action: 'unregister', id: d.id, secret: other })).status, 403);
  assert.equal((await call(s, { action: 'register', id: d.id, secret: other, subscription: sub(), schedule: sched() })).status, 403, 'cannot take over an id');
  const rec = await s.get(PREFIX + d.id); assert.equal(rec.schedule[0].n, true); assert.deepEqual(rec.sub, d.subscription);
  const r = await call(s, { action: 'update', id: d.id, secret: other, schedule: sched() });
  assert.ok(!('schedule' in r.body) && !('sub' in r.body), 'nothing is ever returned about a record');
});
test('update and unregister with the right secret; unknown id is 404; malformed id or secret is 400', async () => {
  const s = memoryStore(); const d = dev(); await call(s, { action: 'register', ...d, schedule: sched() });
  assert.equal((await call(s, { action: 'update', id: d.id, secret: d.secret, schedule: sched('2026-11-25', [false, true, false, true, false, true, false]), lang: 'en' })).status, 200);
  const rec = await s.get(PREFIX + d.id); assert.equal(rec.schedule[0].n, false); assert.equal(rec.lang, 'en');
  assert.equal((await call(s, { action: 'unregister', id: d.id, secret: d.secret })).status, 200); assert.equal(s.m.size, 0);
  assert.equal((await call(s, { action: 'update', id: d.id, secret: d.secret, schedule: sched() })).status, 404, 'expired / deleted');
  assert.equal((await call(s, { action: 'update', id: 'short', secret: d.secret, schedule: sched() })).status, 400);
  assert.equal((await call(s, { action: 'update', id: d.id, secret: 'x'.repeat(10), schedule: sched() })).status, 400);
});
test('same id and secret can re-register a renewed subscription; the same subscription under a new id replaces the old record', async () => {
  const s = memoryStore(); const d = dev(); await call(s, { action: 'register', ...d, schedule: sched() });
  const renewed = sub(); assert.equal((await call(s, { action: 'register', id: d.id, secret: d.secret, subscription: renewed, schedule: sched() })).status, 200);
  assert.deepEqual((await s.get(PREFIX + d.id)).sub, renewed); assert.equal(s.m.size, 1);
  const d2 = { id: b64u(16), secret: b64u(32), subscription: renewed };
  assert.equal((await call(s, { action: 'register', ...d2, schedule: sched() })).status, 200);
  assert.equal(s.m.size, 1, 'no double notification'); assert.ok(await s.get(PREFIX + d2.id));
  const spoof = { id: b64u(16), secret: b64u(32), subscription: { endpoint: renewed.endpoint, keys: { p256dh: renewed.keys.p256dh, auth: b64u(16) } } };
  await call(s, { action: 'register', ...spoof, schedule: sched() });
  assert.ok(await s.get(PREFIX + d2.id), 'the endpoint alone (without its auth secret) cannot remove someone');
});
test('origin, method, content type, size, push host and device cap are enforced', async () => {
  const s = memoryStore(); const d = dev(); const body = { action: 'register', ...d, schedule: sched() };
  assert.equal((await call(s, body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(s, body, { origin: '' })).status, 403);
  assert.equal((await call(s, body, { method: 'GET' })).status, 405);
  assert.equal((await call(s, body, { type: 'text/plain' })).status, 415);
  assert.equal((await call(s, JSON.stringify({ ...body, pad: 'x'.repeat(5000) }))).status, 413);
  assert.equal((await call(s, '{not json')).status, 400);
  assert.equal((await call(s, { ...body, subscription: sub('evil.example') })).status, 400, 'push host allowlist');
  assert.equal((await call(s, { ...body, subscription: { ...d.subscription, endpoint: 'http://web.push.apple.com/x' } })).status, 400);
  for (let i = 0; i < 3; i++) assert.equal((await call(s, { action: 'register', ...dev(), schedule: sched() }, { max: 3 })).status, 200);
  assert.equal((await call(s, { action: 'register', ...dev(), schedule: sched() }, { max: 3 })).status, 503);
});
test('Israel local time across both 2026 daylight-saving changes', () => {
  const at = (iso) => localParts(Date.parse(iso));
  assert.deepEqual(at('2026-03-26T17:00:00Z'), { date: '2026-03-26', hour: 19 });   /* Thu, still winter (UTC+2) */
  assert.deepEqual(at('2026-03-26T16:00:00Z'), { date: '2026-03-26', hour: 18 });
  assert.deepEqual(at('2026-03-27T16:00:00Z'), { date: '2026-03-27', hour: 19 });   /* Fri, summer time started that night (UTC+3) */
  assert.deepEqual(at('2026-03-27T17:00:00Z'), { date: '2026-03-27', hour: 20 });
  assert.deepEqual(at('2026-10-24T16:00:00Z'), { date: '2026-10-24', hour: 19 });   /* Sat, last summer day */
  assert.deepEqual(at('2026-10-25T16:00:00Z'), { date: '2026-10-25', hour: 18 });   /* Sun, winter again */
  assert.deepEqual(at('2026-10-25T17:00:00Z'), { date: '2026-10-25', hour: 19 });
  assert.deepEqual(at('2026-11-25T21:59:00Z'), { date: '2026-11-25', hour: 23 });
  assert.deepEqual(at('2026-11-25T22:00:00Z'), { date: '2026-11-26', hour: 0 });   /* the Israel date, not the UTC date */
});

async function seeded(entries) {
  const s = memoryStore(); const ids = [];
  for (const [yes, extra] of entries) { const d = dev(); ids.push(d.id); await call(s, { action: 'register', ...d, schedule: sched('2026-11-25', yes) }); if (extra) { const r = await s.get(PREFIX + d.id); await s.set(PREFIX + d.id, { ...r, ...extra }); } }
  return { s, ids };
}
const runAt = (s, iso, send, extra = {}) => runSend({ store: s, now: () => Date.parse(iso), send, ...extra });
test('the send run: only at 19:00 Israel, only to phones whose list says yes for today, once per day', async () => {
  const Y = [true, false, false, false, false, false, false], N = [false, true, false, false, false, false, false];
  const { s, ids } = await seeded([[Y], [N], [Y]]); const sent = [];
  const send = async (sub, p) => { sent.push([sub.endpoint, JSON.parse(p)]); };
  let o = await runAt(s, '2026-11-25T16:00:00Z', send); assert.equal(o.ran, false); assert.equal(sent.length, 0, '18:00 in winter: nothing');
  o = await runAt(s, '2026-11-25T17:00:00Z', send); assert.equal(o.ran, true); assert.equal(o.sent, 2); assert.equal(o.skipped, 1);
  for (const [, p] of sent) { assert.deepEqual(Object.keys(p).sort(), ['body', 'lang', 'tag', 'title']); assert.equal(p.lang, 'he'); }
  o = await runAt(s, '2026-11-25T17:00:00Z', send); assert.equal(o.sent, 0, 'not twice the same day');
  assert.equal((await s.get(PREFIX + ids[0])).lastSent, '2026-11-25');
  o = await runAt(s, '2026-11-26T17:00:00Z', send); assert.equal(o.sent, 1, 'next day: only the phone whose list says yes');
  o = await runAt(s, '2026-12-03T17:00:00Z', send); assert.equal(o.sent, 0, 'beyond the 7-day list: nothing (the phone has not opened the app)');
});
test('summer time: the 16:00 UTC run is the one that sends', async () => {
  const s = memoryStore(); const d = dev(); const sent = [];
  await handleRegister({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://dev.example' }, text: JSON.stringify({ action: 'register', ...d, schedule: [{ d: '2026-03-27', n: true }, { d: '2026-03-28', n: true }] }) },
    { store: s, now: () => Date.parse('2026-03-26T10:00:00Z'), allowedOrigins: ['https://dev.example'] });
  const send = async () => { sent.push(1); };
  assert.equal((await runAt(s, '2026-03-27T17:00:00Z', send)).ran, false);
  assert.equal((await runAt(s, '2026-03-27T16:00:00Z', send)).sent, 1);
  assert.equal((await runAt(s, '2026-03-28T16:00:00Z', send)).sent, 1);
});
test('delivery failures: 404/410 delete the record, other errors keep it, a throwing phone does not stop the others', async () => {
  const Y = [true, true, true, false, false, false, false];
  const { s, ids } = await seeded([[Y], [Y], [Y], [Y]]); const recs = await Promise.all(ids.map((i) => s.get(PREFIX + i)));
  const code = new Map([[recs[0].sub.endpoint, 410], [recs[1].sub.endpoint, 404], [recs[2].sub.endpoint, 500]]);
  const logs = [];
  const send = async (sub) => { const c = code.get(sub.endpoint); if (c) { const e = new Error('push ' + c); e.statusCode = c; throw e; } };
  const o = await runAt(s, '2026-11-25T17:00:00Z', send, { log: (...a) => logs.push(a.join(' ')) });
  assert.deepEqual({ sent: o.sent, removed: o.removed, failed: o.failed }, { sent: 1, removed: 2, failed: 1 });
  assert.equal(s.m.size, 2); assert.ok(await s.get(PREFIX + ids[2])); assert.equal((await s.get(PREFIX + ids[2])).lastSent, null, 'failed one not marked sent');
  assert.ok(logs.every((l) => !l.includes('push.apple.com')), 'logs carry no endpoints');
  code.delete(recs[2].sub.endpoint); assert.equal((await runAt(s, '2026-11-26T17:00:00Z', send)).sent, 2, 'recovers the next day');
});
test('cleanup: a phone not heard from for 30 days is deleted', async () => {
  const Y = [true, true, true, true, true, true, true];
  const { s, ids } = await seeded([[Y, { updated: NOW - 31 * 864e5 }], [Y, { updated: NOW - 29 * 864e5 }]]);
  const o = await runAt(s, '2026-11-25T17:00:00Z', async () => {}); assert.equal(o.expired, 1); assert.equal(s.m.size, 1); assert.ok(await s.get(PREFIX + ids[1]));
});
test('notification text: a short generic line, never anything about workouts', () => {
  for (const l of ['he', 'en']) for (let i = 0; i < 7; i++) { const p = JSON.parse(payloadFor(l, `2026-11-${20 + i}`)); assert.ok(p.body.length > 5 && p.body.length < 120); assert.equal(p.title, 'Iron Log'); }
  assert.equal(checkSchedule([{ d: '2026-02-30', n: true }], NOW), null, 'impossible dates refused');
});
test('a test site can set another send hour; nothing is sent at other hours', async () => {
  const { s } = await seeded([[[true, false, false, false, false, false, false]]]); let n = 0; const send = async () => { n++; };
  assert.equal((await runSend({ store: s, now: () => Date.parse('2026-11-25T12:00:00Z'), send })).ran, false);
  assert.equal((await runSend({ store: s, now: () => Date.parse('2026-11-25T12:00:00Z'), send, hour: 14 })).sent, 1); assert.equal(n, 1);
});
test('test-site sender: any hour, its own slot field, never touches the real once-a-day mark', async () => {
  const { s, ids } = await seeded([[[true, false, false, false, false, false, false]], [[false, true, false, false, false, false, false]]]); const got = [];
  const send = async (sub, p) => { got.push(JSON.parse(p).body); };
  const run = (iso, slot) => runSend({ store: s, now: () => Date.parse(iso), send, force: true, mark: { field: 'lastTest', value: slot, prefix: 'בדיקה · ' } });
  assert.equal((await run('2026-11-25T20:01:00Z', 'a')).sent, 1); assert.equal((await run('2026-11-25T20:05:00Z', 'a')).sent, 0); assert.equal((await run('2026-11-25T20:11:00Z', 'b')).sent, 1);
  assert.ok(got.every((b) => b.startsWith('בדיקה · '))); const r = await s.get(PREFIX + ids[0]); assert.equal(r.lastSent, null); assert.equal(r.lastTest, 'b');
  assert.equal((await runSend({ store: s, now: () => Date.parse('2026-11-25T17:00:00Z'), send })).sent, 1, 'the real 19:00 sender still sends');
});
