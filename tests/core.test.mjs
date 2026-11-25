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
  assert.deepEqual(Object.keys(rec).sort(), ['created', 'lang', 'offDate', 'schedule', 'secretHash', 'sentSlots', 'sub', 'updated', 'v']);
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

const SECRETS = new Map();
async function seeded(entries) {
  const s = memoryStore(); const ids = [];
  for (const [yes, extra] of entries) { const d = dev(); ids.push(d.id); SECRETS.set(d.id, d.secret); await call(s, { action: 'register', ...d, schedule: sched('2026-11-25', yes) }); if (extra) { const r = await s.get(PREFIX + d.id); await s.set(PREFIX + d.id, { ...r, ...extra }); } }
  return { s, ids };
}
const runAt = (s, iso, send, extra = {}) => runSend({ store: s, now: () => Date.parse(iso), send, ...extra });
const Y1 = [true, false, false, false, false, false, false], N1 = [false, true, false, false, false, false, false];
test('three reminders a day, at 18:00, 19:00 and 20:00 Israel (winter, UTC+2), only to phones whose list says yes for today', async () => {
  const { s, ids } = await seeded([[Y1], [N1], [Y1]]); const sent = [];
  const send = async (sub, p) => { sent.push([sub.endpoint, JSON.parse(p)]); };
  let o = await runAt(s, '2026-11-25T15:00:00Z', send); assert.equal(o.ran, false, '17:00 local: nothing'); assert.equal(sent.length, 0);
  for (const [iso, h] of [['2026-11-25T16:00:00Z', 18], ['2026-11-25T17:00:00Z', 19], ['2026-11-25T18:00:00Z', 20]]) {
    o = await runAt(s, iso, send); assert.equal(o.hour, h); assert.equal(o.ran, true); assert.equal(o.sent, 2, h + ':00'); assert.equal(o.skipped, 1); }
  o = await runAt(s, '2026-11-25T19:00:00Z', send); assert.equal(o.ran, false, '21:00 local: nothing');
  assert.equal(sent.length, 6); for (const [, p] of sent) { assert.deepEqual(Object.keys(p).sort(), ['body', 'lang', 'tag', 'title']); assert.equal(p.lang, 'he'); }
  assert.equal(new Set(sent.filter((x) => x[0] === sent[0][0]).map((x) => x[1].body)).size, 3, 'a different line at each hour');
  assert.deepEqual((await s.get(PREFIX + ids[0])).sentSlots, ['2026-11-25@18', '2026-11-25@19', '2026-11-25@20']);
  o = await runAt(s, '2026-11-26T16:00:00Z', send); assert.equal(o.sent, 1, 'next day: only the phone whose list says yes');
  assert.deepEqual((await s.get(PREFIX + ids[0])).sentSlots, ['2026-11-25@18', '2026-11-25@19', '2026-11-25@20'], 'untouched on a no day');
  o = await runAt(s, '2026-12-03T16:00:00Z', send); assert.equal(o.sent, 0, 'beyond the 7-day list: nothing (the phone has not opened the app)');
});
test('no duplicate for the same hour: a repeated or retried run at the same hour sends nothing more', async () => {
  const { s } = await seeded([[Y1]]); let n = 0; const send = async () => { n++; };
  for (let i = 0; i < 3; i++) await runAt(s, '2026-11-25T17:00:00Z', send); assert.equal(n, 1);
  await runAt(s, '2026-11-25T17:30:00Z', send); assert.equal(n, 1, 'same Israel hour (19), half past: still one');
});
test('at most three a day, even if the run hours were ever widened', async () => {
  const { s } = await seeded([[Y1]]); let n = 0; const send = async () => { n++; };
  for (const iso of ['2026-11-25T15:00:00Z', '2026-11-25T16:00:00Z', '2026-11-25T17:00:00Z', '2026-11-25T18:00:00Z', '2026-11-25T19:00:00Z']) await runAt(s, iso, send, { hours: [17, 18, 19, 20, 21] });
  assert.equal(n, 3);
});
test('summer time (UTC+3): 15:00, 16:00, 17:00 UTC send; 18:00 UTC (21:00 local) does not', async () => {
  const s = memoryStore(); const d = dev(); let n = 0; const send = async () => { n++; };
  await handleRegister({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://dev.example' }, text: JSON.stringify({ action: 'register', ...d, schedule: [{ d: '2027-06-10', n: true }] }) },
    { store: s, now: () => Date.parse('2027-06-10T05:00:00Z'), allowedOrigins: ['https://dev.example'] });
  assert.equal((await runAt(s, '2027-06-10T14:00:00Z', send)).ran, false);
  for (const iso of ['2027-06-10T15:00:00Z', '2027-06-10T16:00:00Z', '2027-06-10T17:00:00Z']) assert.equal((await runAt(s, iso, send)).sent, 1, iso);
  assert.equal((await runAt(s, '2027-06-10T18:00:00Z', send)).ran, false); assert.equal(n, 3);
});
test('daylight-saving change days 2026: the right UTC runs are 18:00/19:00/20:00 on each side of both changes', async () => {
  const days = { '2026-03-26': [16, 17, 18], '2026-03-27': [15, 16, 17], '2026-10-24': [15, 16, 17], '2026-10-25': [16, 17, 18] };
  for (const [d, utc] of Object.entries(days)) {
    const s = memoryStore(); const dv = dev(); const sentAt = [];
    await handleRegister({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://dev.example' }, text: JSON.stringify({ action: 'register', ...dv, schedule: [{ d, n: true }] }) },
      { store: s, now: () => Date.parse(d + 'T05:00:00Z'), allowedOrigins: ['https://dev.example'] });
    for (const h of [14, 15, 16, 17, 18, 19]) { const o = await runAt(s, `${d}T${h}:00:00Z`, async () => { sentAt.push(h); }); if (o.ran) assert.ok([18, 19, 20].includes(o.hour)); }
    assert.deepEqual(sentAt, utc, d);
  }
});
test('suppression: after the phone says "no" for today (workout saved, rest day, weekly target) the later hours of that day are skipped, even if it says "yes" again', async () => {
  const { s, ids } = await seeded([[Y1]]); const d = await s.get(PREFIX + ids[0]); let n = 0; const send = async () => { n++; };
  const upd = (yes, iso) => handleRegister({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://dev.example' }, text: JSON.stringify({ action: 'update', id: ids[0], secret: SECRETS.get(ids[0]), schedule: sched('2026-11-25', yes) }) },
    { store: s, now: () => Date.parse(iso), allowedOrigins: ['https://dev.example'] });
  await runAt(s, '2026-11-25T16:00:00Z', send); assert.equal(n, 1, '18:00 sent');
  assert.equal((await upd([false, true, false, false, false, false, false], '2026-11-25T16:30:00Z')).status, 200);   /* workout saved at 18:30 */
  assert.equal((await s.get(PREFIX + ids[0])).offDate, '2026-11-25');
  await runAt(s, '2026-11-25T17:00:00Z', send); assert.equal(n, 1, '19:00 skipped');
  await upd(Y1, '2026-11-25T17:30:00Z');   /* e.g. the workout deleted again */
  await runAt(s, '2026-11-25T18:00:00Z', send); assert.equal(n, 1, '20:00 still skipped: the day stays off');
  await upd([true, true, false, false, false, false, false], '2026-11-26T08:00:00Z'); assert.equal((await s.get(PREFIX + ids[0])).offDate, null, 'a new day starts clean');
  await runAt(s, '2026-11-26T16:00:00Z', send); assert.equal(n, 2, 'next day 18:00 sent'); void d;
});
test('a renewed subscription (re-register, same id and secret) keeps today\'s sends and today\'s "off": no repeats', async () => {
  const { s, ids } = await seeded([[Y1]]); let n = 0; const send = async () => { n++; };
  await runAt(s, '2026-11-25T16:00:00Z', send);
  const re = await handleRegister({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://dev.example' }, text: JSON.stringify({ action: 'register', id: ids[0], secret: SECRETS.get(ids[0]), subscription: sub(), schedule: sched('2026-11-25', Y1) }) },
    { store: s, now: () => Date.parse('2026-11-25T16:20:00Z'), allowedOrigins: ['https://dev.example'] });
  assert.equal(re.status, 200); await runAt(s, '2026-11-25T16:40:00Z', send); assert.equal(n, 1, 'same hour after renewal: not again');
  await runAt(s, '2026-11-25T17:00:00Z', send); assert.equal(n, 2);
});
test('delivery failures: 404/410 delete the record, other errors keep it (retried at the next hour), a throwing phone does not stop the others', async () => {
  const Y = [true, true, true, false, false, false, false];
  const { s, ids } = await seeded([[Y], [Y], [Y], [Y]]); const recs = await Promise.all(ids.map((i) => s.get(PREFIX + i)));
  const code = new Map([[recs[0].sub.endpoint, 410], [recs[1].sub.endpoint, 404], [recs[2].sub.endpoint, 500]]);
  const logs = [];
  const send = async (sub) => { const c = code.get(sub.endpoint); if (c) { const e = new Error('push ' + c); e.statusCode = c; throw e; } };
  const o = await runAt(s, '2026-11-25T16:00:00Z', send, { log: (...a) => logs.push(a.join(' ')) });
  assert.deepEqual({ sent: o.sent, removed: o.removed, failed: o.failed }, { sent: 1, removed: 2, failed: 1 });
  assert.equal(s.m.size, 2); assert.deepEqual((await s.get(PREFIX + ids[2])).sentSlots, [], 'failed one not marked sent');
  assert.ok(logs.every((l) => !l.includes('push.apple.com')), 'logs carry no endpoints');
  code.delete(recs[2].sub.endpoint); assert.equal((await runAt(s, '2026-11-25T17:00:00Z', send)).sent, 2, 'recovers at the next hour');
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
test('test-site sender: any hour, its own slot field, never touches the real sentSlots', async () => {
  const { s, ids } = await seeded([[[true, false, false, false, false, false, false]], [[false, true, false, false, false, false, false]]]); const got = [];
  const send = async (sub, p) => { got.push(JSON.parse(p).body); };
  const run = (iso, slot) => runSend({ store: s, now: () => Date.parse(iso), send, force: true, mark: { field: 'lastTest', value: slot, prefix: 'בדיקה · ' } });
  assert.equal((await run('2026-11-25T20:01:00Z', 'a')).sent, 1); assert.equal((await run('2026-11-25T20:05:00Z', 'a')).sent, 0); assert.equal((await run('2026-11-25T20:11:00Z', 'b')).sent, 1);
  assert.ok(got.every((b) => b.startsWith('בדיקה · '))); const r = await s.get(PREFIX + ids[0]); assert.deepEqual(r.sentSlots, []); assert.equal(r.lastTest, 'b');
  assert.equal((await runSend({ store: s, now: () => Date.parse('2026-11-25T17:00:00Z'), send })).sent, 1, 'the real 19:00 sender still sends');
  const { s: s2, ids: i2 } = await seeded([[N1]]); assert.equal((await runSend({ store: s2, now: () => Date.parse('2026-11-25T20:01:00Z'), send, force: true, mark: { field: 'lastTest', value: 'c', prefix: '' } })).sent, 0, 'the test sender obeys today = no'); void i2;
});
