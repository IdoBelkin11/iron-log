/* End-to-end tests of the web app ↔ native bridge, in a real Chrome, with a simulated native plugin (FakeNative).
 * They drive the real index.html through its own UI. What they cannot show: that the Swift code compiles, or how
 * iOS renders the Live Activity. Those need a Mac/CI build and an iPhone (see native/README.md). */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FakeNative, click, committedIndexHtml, ev, findChrome, openApp, serve, swiftStateContract, testSite, tick } from './helpers.mjs';

const TIME = Date.parse('2026-11-29T17:00:00+02:00');   /* a Sunday evening, Israel */
const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur, old;

before(async () => {
  if (skip) return;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  cur = await serve(testSite());
  old = await serve(testSite(committedIndexHtml()));
});
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); if (old) await old.close(); });

const lastState = (n) => { const c = n.liveCalls(); return c.length ? c[c.length - 1].opts.state : undefined; };
const since = (n, mark) => n.liveCalls().slice(mark);
const html = (page) => page.evaluate(() => document.getElementById('app').innerHTML + '\n<<layer>>\n' + document.getElementById('layer').innerHTML);
const storage = (page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('ironlog'))));
const startWorkout = (page) => click(page, 'section.next button[data-a="start"]');

/* One scripted session through the UI; returns the HTML after each step and the stored data. */
async function scripted(url, native) {
  const { page, ctx, errors } = await openApp(browser, url, { time: TIME, native, onboard: false });
  const shots = [];
  const snap = async (k) => shots.push([k, await html(page)]);
  await snap('first-run');
  await click(page, native ? '.onboard [data-v="native-fresh"]' : '.onboard [data-a="ob-done"]');
  if (native) await click(page, '[data-a="native-fresh-yes"]'); else await tick(page, 60);   /* same clock in both flows */
  await snap('today');
  await startWorkout(page); await snap('workout');
  await click(page, '[data-a="tick"][data-i="0"]'); await snap('rest');
  await click(page, '[data-a="rest-adj"][data-v="15"]'); await click(page, '[data-a="rest-adj"][data-v="-15"]'); await snap('rest-adjusted');
  await click(page, '[data-a="rest-skip"]'); await snap('rest-skipped');
  await click(page, '[data-a="ex"][data-i="1"]'); await snap('exercise-2');
  await click(page, '[data-a="tick"][data-i="0"]'); await tick(page, 400000); await snap('rest-over');
  await click(page, '[data-a="finish"]'); await click(page, '[data-a="finish-yes"]'); await tick(page, 600); await snap('summary');
  await click(page, '.sum-back'); await click(page, '[data-a="tab"][data-v="settings"]:visible'); await snap('settings');
  const data = await storage(page);
  const hasCapacitor = await page.evaluate(() => 'Capacitor' in window);
  await ctx.close();
  return { shots, data, errors, hasCapacitor };
}

test('web app unchanged: same screens and same stored data as the live v9.4 page, and no bridge on the website', { skip }, async () => {
  const before = await scripted(old.url);
  const now = await scripted(cur.url);
  assert.equal(now.hasCapacitor, false);
  assert.deepEqual(now.errors, []); assert.deepEqual(before.errors, []);
  assert.equal(now.shots.length, before.shots.length);
  /* Phase Two (approved 30 Nov 2026) adds one thing to the screens of this flow: the weight-step chip in the workout's Weight column
     header. It is taken out of the current screen, and everything else must still be byte-identical to v9.4. Nothing is removed from
     the v9.4 side. (A set's ⊖ shows only on sets added with "+ Add set"; this flow adds none.) */
  const phase2 = (h) => h.replace(/<span class="wcol">/g, '<span>').replace(/<button class="stepchip"[^>]*>.*?<\/button>/g, '');
  /* 10 Dec 2026 (approved): two machines confirmed at the gym were added to the equipment profile (the 45° pec deck and the 45°
     plate-loaded leg press), so the Settings row "Equipment profile" counts exactly 2 more confirmed items. That count must be exactly
     v9.4's + 2; it is then put back to v9.4's number and the rest of every screen must still be byte-identical. */
  const EQ_ADDED = 2; const confRe = /<bdi>(\d+)<\/bdi> (אושרו|confirmed)/;
  const eqAdded = (h, b) => { const n = h.match(confRe), m = b.match(confRe); if (!n && !m) return h;
    assert.ok(n && m, 'the equipment count is on both screens or on neither'); assert.equal(Number(n[1]), Number(m[1]) + EQ_ADDED, 'exactly the two new machines are added');
    return h.replace(confRe, `<bdi>${m[1]}</bdi> ${n[2]}`); };
  /* 14 Dec 2026 (approved): the weekly card gets a Sun–Sat day row and a summary line ("Can't train today?" link included). This flow
     marks no day, so: every screen that has the weekly card has exactly one row and one summary line and no unavailable/sick status
     anywhere; only that row and line are then taken out, and the rest of every screen must still be byte-identical to v9.4. */
  const daysRe = /<div class="wt-days" data-k="wt-days"[^>]*>[\s\S]*?<\/div><div class="wt-foot" data-k="wt-foot">[\s\S]*?<\/div>\n {4}/g;
  const dayRow = (h) => { const cards = (h.match(/data-k="weekly"/g) || []).length; const rows = (h.match(daysRe) || []).length;
    assert.equal(rows, cards, 'one day row per weekly card'); assert.ok(!/data-k="ds-today"|class="wt-day[^"]*\b(off|sick)\b/.test(h), 'no day is marked in this flow');
    return h.replace(daysRe, ''); };
  /* 19 Dec 2026 (approved redesign): Today's motivation line became a coach card. Where v9.4 showed the line, the card must carry
     the same kind and exactly the same line (its quote), and is turned back into v9.4's line; where v9.4 showed none, the card has
     data-k="today-coach" (no "go train" message) and is taken out. Each screen has at most one card; everything else stays byte-identical. */
  const coachRe = /<section class="tcoach k-(\w+)" data-k="motive" data-kind="\1">[\s\S]*?<p class="coach-quote">([^<]*)<\/p>[\s\S]*?<\/section>/g;
  const coachOff = /<section class="tcoach k-\w+" data-k="today-coach" data-kind="\w+">[\s\S]*?<\/section>/g;
  const coach = (h) => { const n = (h.match(/<section class="tcoach /g) || []).length; assert.ok(n <= 1, 'at most one coach card');
    const out = h.replace(coachRe, (m, k, q) => `<p class="motive ${k}" data-k="motive" data-kind="${k}">${q}</p>`).replace(coachOff, '');
    assert.equal((out.match(/<section class="tcoach /g) || []).length, 0, 'every coach card accounted for'); return out; };
  /* 21 Dec 2026 (approved): a saved, normal workout's summary has a "Light day?" link (mark the session light). Each summary screen
     has it exactly once and unpressed in this flow; only that link is taken out. */
  const lightRe = /<button class="linkbtn sumlight" data-a="sum-light" data-k="sumlight" aria-pressed="false">[^<]*<\/button>\n {4}/g;
  const lightLink = (h) => { const n = (h.match(/data-a="sum-light"/g) || []).length; const sum = /data-a="summary-done"/.test(h);
    assert.equal(n, sum && /data-k="celebrate"|class="summary-hero/.test(h) && !/data-k="lightnote"/.test(h) ? 1 : 0, 'one "Light day?" link on a normal summary, none elsewhere');
    return h.replace(lightRe, ''); };
  for (let i = 0; i < now.shots.length; i++) assert.equal(eqAdded(dayRow(coach(lightLink(phase2(now.shots[i][1])))), before.shots[i][1]), before.shots[i][1], `screen "${now.shots[i][0]}" differs from v9.4 (beyond the Phase Two step chip, the 2 new machines, the weekly day row, the coach card and the summary's light-day link)`);
  assert.deepEqual(now.data, before.data, 'stored workout data differs from v9.4');
  assert.ok(JSON.parse(now.data['ironlog.v2.records'] || '{}') && Object.keys(now.data).length >= 3);
});

test('iPhone app stores exactly the same workout data as the website (the native layer adds nothing to it)', { skip }, async () => {
  const web = await scripted(old.url);
  const native = new FakeNative();
  const app = await scripted(cur.url, native);
  assert.deepEqual(app.errors, []);
  const state = (d) => { const s = JSON.parse(d['ironlog.v2.state']); return Object.fromEntries(Object.entries(s.data || s).filter(([k]) => k !== 'onboarded')); };
  assert.deepEqual(Object.keys(app.data).sort(), Object.keys(web.data).sort());
  assert.equal(app.data['ironlog.v2.records'], web.data['ironlog.v2.records'], 'workout records differ');
  assert.deepEqual(state(app.data), state(web.data));
});

test('workout lifecycle → Live Activity: start, rest, ±15 s, skip, rest end, exercise change, finish', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx, errors } = await openApp(browser, cur.url, { time: TIME, native: n });
  await tick(page, 100);
  assert.equal(lastState(n), null, 'no workout: nothing on screen');

  let m = n.liveCalls().length;
  await startWorkout(page);
  const w0 = await ev(page, () => ({ id: S.workout.id, startedAt: S.workout.startedAt, ex: nm(X[S.workout.items[0].id]), ex2: nm(X[S.workout.items[2].id]) }));
  assert.equal(since(n, m).length, 1, 'one update for the start');
  let s = lastState(n);
  assert.equal(s.workoutId, w0.id); assert.equal(s.startedAt, w0.startedAt, 'the app\'s own start time, not a new timer');
  assert.equal(s.restEnd, null); assert.equal(s.exercise, w0.ex); assert.equal(s.finishedAt, null);
  assert.equal(n.alive().length, 1); assert.equal(n.started, 1);

  m = n.liveCalls().length; await tick(page, 10000);
  assert.equal(since(n, m).length, 0, 'nothing is sent while nothing changes (no per-second updates)');

  await click(page, '[data-a="tick"][data-i="0"]');
  const r1 = await ev(page, () => ({ ...S.workout.rest }));
  s = lastState(n);
  assert.equal(s.restEnd, r1.end, 'rest end is the app\'s absolute end timestamp');
  assert.equal(s.restStart, r1.end - r1.total * 1000);
  assert.ok(s.next && s.next.length > 0, 'next line during rest');
  assert.equal(n.activities.find((a) => a.state === 'active').staleDate, r1.end, 'stale at the rest end, so the widget leaves rest mode by itself');

  m = n.liveCalls().length; await tick(page, 20000);
  assert.equal(since(n, m).length, 0, 'the countdown is drawn by iOS, not sent every second');

  await click(page, '[data-a="rest-adj"][data-v="15"]');
  assert.equal(lastState(n).restEnd, r1.end + 15000, '+15 s moves the end timestamp');
  await click(page, '[data-a="rest-adj"][data-v="-15"]');
  assert.equal(lastState(n).restEnd, r1.end, '−15 s moves it back');
  const adj = await ev(page, () => S.workout.rest.end); assert.equal(adj, r1.end, 'same value the app itself uses');

  m = n.liveCalls().length;
  await click(page, '[data-a="rest-skip"]');
  assert.equal(since(n, m).length, 1); assert.equal(lastState(n).restEnd, null, 'skip leaves rest mode at once');

  await click(page, '[data-a="tick"][data-i="1"]');
  const r2 = await ev(page, () => S.workout.rest.end); assert.equal(lastState(n).restEnd, r2);
  m = n.liveCalls().length;
  const left = r2 - (await page.evaluate(() => Date.now()));
  await tick(page, left + 600);
  const after = since(n, m);
  assert.equal(after.length, 1, 'exactly one update when the rest runs out');
  assert.equal(after[0].opts.state.restEnd, null, 'rest finished → workout mode');
  assert.equal(after[0].opts.state.startedAt, w0.startedAt, 'workout time keeps running from the same start');

  await click(page, '[data-a="ex"][data-i="2"]');
  assert.equal(lastState(n).exercise, w0.ex2, 'next exercise');

  await click(page, '[data-a="finish"]'); await click(page, '[data-a="finish-yes"]'); await tick(page, 300);
  const rec = await ev(page, () => ({ id: S.history[0].id, date: S.history[0].date }));
  s = lastState(n);
  assert.equal(s.workoutId, w0.id); assert.equal(rec.id, w0.id); assert.equal(s.finishedAt, rec.date, 'finished: the time freezes at the save');
  assert.equal(n.alive().length, 0); assert.equal(n.activities[0].policy, 'after', 'the final card stays briefly, then iOS removes it');
  await click(page, '.sum-back');
  assert.equal(lastState(n), null);

  assert.equal(n.started, 1, 'one Live Activity for the whole workout'); assert.equal(n.maxAlive, 1, 'never two at once');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('pause and resume (Iron Log has no pause button; the bridge follows pausedAt / pausedMs if a workout carries them)', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME, native: n });
  await startWorkout(page); await click(page, '[data-a="tick"][data-i="0"]');
  const st = await ev(page, () => S.workout.startedAt);
  await tick(page, 30000);
  const pausedAt = await ev(page, () => { S.workout.pausedAt = Date.now(); render(); return S.workout.pausedAt; });
  await tick(page, 50);
  let s = lastState(n);
  assert.equal(s.pausedAt, pausedAt); assert.equal(s.restEnd, null, 'no rest countdown while paused'); assert.equal(s.startedAt, st);
  await tick(page, 120000);
  const pausedMs = await ev(page, () => { const w = S.workout; w.pausedMs = Date.now() - w.pausedAt; delete w.pausedAt; render(); return w.pausedMs; });
  await tick(page, 50);
  s = lastState(n);
  assert.ok(pausedMs >= 120000 && pausedMs < 120200, String(pausedMs)); assert.equal(s.pausedAt, null);
  assert.equal(s.startedAt, st + pausedMs, 'resumed: the start moves by the paused time, so no elapsed time is lost or added');
  assert.equal(n.started, 1);
  await ctx.close();
});

test('discarding the workout ends the Live Activity', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME, native: n });
  await startWorkout(page); assert.equal(n.alive().length, 1);
  await click(page, '[data-a="discard"]'); await click(page, '[data-a="discard-yes"]');
  assert.equal(lastState(n), null); assert.equal(n.alive().length, 0);
  assert.equal(n.activities[0].policy, 'immediate');
  await ctx.close();
});

test('relaunch: the same workout keeps its one activity; stale or foreign activities end; nothing runs without a workout', { skip }, async () => {
  const n = new FakeNative();
  const first = await openApp(browser, cur.url, { time: TIME, native: n });
  await startWorkout(first.page); await click(first.page, '[data-a="tick"][data-i="0"]');
  const w = await ev(first.page, () => ({ id: S.workout.id, end: S.workout.rest.end }));
  await first.page.close();   /* iOS terminated the app; localStorage (the draft) and the activity remain */

  const m = n.liveCalls().length;
  const second = await openApp(browser, cur.url, { context: first.ctx, time: TIME + 60000, native: n, onboard: false });
  const relaunch = since(n, m);
  assert.ok(relaunch.length >= 1);
  assert.equal(relaunch[0].opts.state.workoutId, w.id, 'reconciled with the restored workout');
  assert.equal(relaunch[0].opts.state.restEnd, w.end, 'the rest still ends at the same moment');
  assert.equal(n.started, 1, 'updated, not started again'); assert.equal(n.alive().length, 1);

  n.activities.push({ id: 'ghost', workoutId: 'some-old-workout', state: 'active', content: {}, updates: 0 });
  await ev(second.page, () => liveSoon(true)); await tick(second.page, 50);
  assert.deepEqual(n.alive().map((a) => a.workoutId), [w.id], 'a leftover activity of another workout is ended');
  for (let i = 0; i < 5; i++) await ev(second.page, () => liveSoon(true));
  await tick(second.page, 50);
  assert.equal(n.alive().length, 1, 'repeated syncs never duplicate'); assert.equal(n.started, 1);
  await first.ctx.close();

  const orphan = new FakeNative();
  orphan.activities.push({ id: 'x', workoutId: 'finished-elsewhere', state: 'active', content: {}, updates: 0 });
  const fresh = await openApp(browser, cur.url, { time: TIME, native: orphan, onboard: false });
  assert.equal(orphan.liveCalls()[0].opts.state, null); assert.equal(orphan.alive().length, 0, 'no workout in the app: the activity ends at launch');
  await fresh.ctx.close();
});

test('Apple\'s 8-hour limit: an open workout older than 8 h gets no activity (the workout itself is untouched)', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME, native: n });
  await startWorkout(page); assert.equal(n.alive().length, 1);
  await ev(page, () => { S.workout.startedAt = Date.now() - 9 * 3600000; render(); });
  await tick(page, 50);
  assert.equal(lastState(n), null); assert.equal(n.alive().length, 0);
  assert.equal(await ev(page, () => !!S.workout), true);
  await ctx.close();
});

test('first launch of the iPhone app is never silently empty; starting empty needs a confirmation', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx, errors } = await openApp(browser, cur.url, { time: TIME, native: n, onboard: false });
  assert.equal(await page.locator('[data-k="native-move"]').count(), 1, 'explains where the history is');
  assert.equal(await page.locator('[data-a="native-restore-auto"]').count(), 0);
  await click(page, '.onboard [data-v="native-fresh"]');
  assert.equal(await page.locator('[data-a="native-fresh-yes"]').count(), 1);
  assert.equal(await ev(page, () => !S.onboarded && needOnboard()), true, 'not started yet');
  await click(page, '[data-a="native-fresh-yes"]');
  assert.equal(await ev(page, () => S.onboarded && !needOnboard()), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* An export made by the website (same code), for the import tests. */
async function makeExport() {
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME });
  await ev(page, () => { S.unit = 'lb'; S.prog = 3; S.queue = 1; S.rest.mid = 165; S.notes = { squat: 'belt' }; render(); });
  for (let k = 0; k < 2; k++) {
    await ev(page, () => { startWorkout(null); S.workout.items[0].sets[0].w = 60; S.workout.items[0].sets[0].done = true; finishWorkout(); S.summary = null; render(); });
    await page.clock.fastForward(3600000); await tick(page, 60);   /* jump an hour (timers fire once), not 14,400 animation frames */
  }
  const out = await ev(page, () => exportPayload());
  await ctx.close();
  return out;
}
/* Picks a file in Settings → Restore data. In the iPhone app a check screen comes first: by default this presses
   "Import" on it; { confirm: false } stops there and returns what the check screen shows. */
async function restoreFile(page, obj, { confirm = true } = {}) {
  await ev(page, () => { S.sheet = { kind: 'restore' }; render(); });
  await page.locator('input[data-a="restore-file"]').setInputFiles({ name: 'iron-log-export.json', mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)) });
  return afterPick(page, { confirm });
}
async function afterPick(page, { confirm = true } = {}) {
  for (let i = 0; i < 60; i++) { if (await page.locator('[data-k="restore-result"], [data-k="imp-counts"]').count()) break; await page.waitForTimeout(50); }
  if (await page.locator('[data-k="imp-counts"]').count()) {
    if (!confirm) return { preview: await ev(page, () => S.sheet.p), canImport: (await page.locator('[data-a="import-yes"]').count()) === 1 };
    await click(page, '[data-a="import-yes"]');
  }
  return ev(page, () => S.sheet && S.sheet.result);
}

test('moving data in: a fresh iPhone app restores history, settings, program and preferences from the website export', { skip }, async () => {
  const file = await makeExport();
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME + 86400000, native: n, onboard: false });
  const res = await restoreFile(page, file);
  assert.deepEqual(res, { a: 2, s: 0, d: 0, bad: 0 });
  const got = await ev(page, () => ({ ids: S.history.map((r) => r.id), unit: S.unit, prog: S.prog, queue: S.queue, rest: S.rest.mid, notes: S.notes, onboarded: S.onboarded }));
  assert.deepEqual(got.ids.slice().sort(), file.workouts.map((r) => r.id).sort());
  assert.equal(got.unit, 'lb'); assert.equal(got.prog, 3); assert.equal(got.queue, file.state.queue); assert.equal(got.rest, 165); assert.deepEqual(got.notes, { squat: 'belt' });
  assert.equal(got.onboarded, true);
  const same = await ev(page, (ids) => ids.map((id) => { const r = Store.get(id); return { id: r.id, items: r.items, date: r.date, durSec: r.durSec }; }), file.workouts.map((r) => r.id));
  assert.deepEqual(same, file.workouts.map((r) => ({ id: r.id, items: r.items, date: r.date, durSec: r.durSec })), 'records identical to the export');
  await ctx.close();
});

test('import never overwrites: existing records and settings are kept, duplicates skipped, invalid records rejected', { skip }, async () => {
  const file = await makeExport();
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME + 86400000, native: n });
  const mine = structuredClone(file.workouts[0]); mine.items[0].sets[0].w = 99;
  await ev(page, (r) => { Store.put(r); syncFromStore(); S.unit = 'kg'; render(); }, mine);
  const bad = { ...structuredClone(file.workouts[1]), id: 'bad id with spaces' };
  const res = await restoreFile(page, { ...file, workouts: [...file.workouts, bad] });
  assert.deepEqual(res, { a: 1, s: 1, d: 0, bad: 1 });
  const kept = await ev(page, (id) => Store.get(id).items[0].sets[0].w, mine.id);
  assert.equal(kept, 99, 'the record already in the app is not replaced');
  assert.equal(await ev(page, () => S.unit), 'kg', 'settings are not overwritten when the app already has history');
  const before = await storage(page);
  const res2 = await restoreFile(page, '{"not":"an export"}');
  assert.equal(res2.error, 'restoreBad'); assert.deepEqual(await storage(page), before, 'a bad file changes nothing');
  await ctx.close();
});

test('iPhone app import: a check screen first; Cancel writes nothing; Import adds; the same file again adds nothing', { skip }, async () => {
  const file = await makeExport();
  const n = new FakeNative();
  const { page, ctx, errors } = await openApp(browser, cur.url, { time: TIME + 86400000, native: n, onboard: false });
  const empty = await storage(page);
  const bad = { ...structuredClone(file.workouts[1]), id: 'bad id with spaces' };
  const withBad = { ...file, workouts: [...file.workouts, structuredClone(file.workouts[0]), bad] };   /* a repeated id and an invalid record */
  const p1 = await restoreFile(page, withBad, { confirm: false });
  assert.deepEqual({ ...p1.preview, at: 0 }, { total: 4, a: 2, s: 1, d: 0, bad: 1, settings: true, at: 0 });
  assert.equal(p1.canImport, true);
  for (const k of ['imp-file', 'imp-settings', 'imp-not-moved']) assert.equal(await page.locator(`[data-k="${k}"]`).count(), 1, k);
  assert.deepEqual(await storage(page), empty, 'the check screen writes nothing');
  await click(page, '[data-a="import-cancel"]');
  assert.equal(await ev(page, () => S.sheet === null && S.pendingImport === null), true);
  assert.deepEqual(await storage(page), empty, 'Cancel writes nothing');

  assert.deepEqual(await restoreFile(page, withBad), { a: 2, s: 1, d: 0, bad: 1 });
  assert.equal(await ev(page, () => S.unit), 'lb', 'a fresh app takes the settings from the backup');
  const once = await storage(page);
  const p2 = await restoreFile(page, file, { confirm: false });
  assert.equal(p2.preview.a, 0); assert.equal(p2.preview.s, 2); assert.equal(p2.canImport, false, 'no Import button when nothing is new');
  assert.equal(await page.locator('[data-k="imp-nothing"]').count(), 1);
  await click(page, '[data-a="import-cancel"]');
  const twice = await storage(page);
  assert.deepEqual(JSON.parse(twice['ironlog.v2.records']), JSON.parse(once['ironlog.v2.records']), 'importing the same file again changes nothing');
  assert.equal(await ev(page, () => S.history.length), 2);

  /* the app now has history: a backup with one new workout keeps this app's settings */
  await ev(page, () => { S.unit = 'kg'; render(); });
  const extra = structuredClone(file.workouts[0]); extra.id = 'w-extra-' + extra.id;
  const p3 = await restoreFile(page, { ...file, workouts: [extra] }, { confirm: false });
  assert.equal(p3.preview.a, 1); assert.equal(p3.preview.settings, false);
  assert.equal(await ev(page, () => document.querySelector('[data-k="imp-settings"]').textContent), await ev(page, () => t('impSettingsNo')));
  await click(page, '[data-a="import-yes"]');
  assert.equal(await ev(page, () => S.unit), 'kg'); assert.equal(await ev(page, () => S.history.length), 3);

  const before2 = await storage(page);
  assert.equal((await restoreFile(page, '{"not":"an export"}')).error, 'restoreBad');
  assert.equal((await restoreFile(page, { ...file, schema: 999 })).error, 'restoreNewer');
  assert.deepEqual(await storage(page), before2, 'a bad file changes nothing');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('website restore is unchanged: one step, same result and same stored data as v9.4', { skip }, async () => {
  const file = await makeExport();
  const out = [];
  for (const site of [old, cur]) {
    const { page, ctx, errors } = await openApp(browser, site.url, { time: TIME + 86400000 });
    const res = await restoreFile(page, file);
    out.push({ res, data: await storage(page), confirm: await page.locator('[data-k="imp-counts"]').count(), errors });
    await ctx.close();
  }
  assert.deepEqual(out[1].res, { a: 2, s: 0, d: 0, bad: 0 });
  assert.equal(out[1].confirm, 0, 'no check screen on the website');
  assert.deepEqual(out[1], out[0]);
});

test('Hebrew and English: every native-only screen is fully translated; Hebrew is right-to-left', { skip }, async () => {
  const file = await makeExport();
  for (const lang of ['en', 'he']) {
    const n = new FakeNative();
    const { page, ctx, errors } = await openApp(browser, cur.url, { time: TIME + 86400000, native: n, onboard: false });
    const keys = await ev(page, () => { const T = window.__T('T'); const en = Object.keys(T.en), he = new Set(Object.keys(T.he)); return { missing: en.filter((k) => /^(live|nm|imp|remNative)/.test(k) && !he.has(k)), all: en.filter((k) => /^(live|nm|imp|remNative)/.test(k)) }; });
    assert.deepEqual(keys.missing, [], 'Hebrew has every native string');
    assert.ok(keys.all.length >= 25);
    await ev(page, (l) => { S.lang = l; render(); }, lang);
    const seen = [];
    seen.push(await html(page));   /* first launch with the move-your-data block */
    await click(page, '.onboard [data-v="native-fresh"]'); seen.push(await html(page));
    await click(page, '[data-a="native-fresh-yes"]');
    await restoreFile(page, file, { confirm: false }); seen.push(await html(page));
    await click(page, '[data-a="import-yes"]'); seen.push(await html(page));   /* the result */
    await ev(page, () => { S.sheet = null; render(); }); await click(page, '[data-a="tab"][data-v="settings"]:visible'); seen.push(await html(page));
    await ev(page, () => { S.tab = 'today'; render(); }); await startWorkout(page); await click(page, '[data-a="tick"][data-i="0"]'); await tick(page, 300);
    const st = (() => { const c = n.liveCalls(); return c[c.length - 1].opts.state; })();
    const text = seen.join('\n');
    for (const k of keys.all) assert.ok(!new RegExp(`\\b${k}\\b`).test(text), `raw key ${k} shown (${lang})`);
    assert.equal(await page.evaluate(() => document.documentElement.dir || getComputedStyle(document.body).direction), lang === 'he' ? 'rtl' : 'ltr');
    assert.equal(st.rtl, lang === 'he');
    if (lang === 'he') { assert.match(text, /[\u0590-\u05FF]/); assert.equal(st.labels.rest, 'מנוחה'); assert.match(st.detail, /[\u0590-\u05FF]/); }
    else { assert.equal(st.labels.rest, 'Rest'); assert.doesNotMatch(st.labels.workout + st.detail, /[\u0590-\u05FF]/); }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('backup copy in the app\'s files: saved after data changes, never empty, offered back if the app\'s storage is lost', { skip }, async () => {
  const n = new FakeNative();
  const a = await openApp(browser, cur.url, { time: TIME, native: n });
  await tick(a.page, 4000);
  assert.equal(n.calls.filter((c) => c.method === 'saveBackup').length, 0, 'no copy of an empty history');
  await startWorkout(a.page); await click(a.page, '[data-a="tick"][data-i="0"]');
  await click(a.page, '[data-a="finish"]'); await click(a.page, '[data-a="finish-yes"]'); await tick(a.page, 3500);
  const saves = n.calls.filter((c) => c.method === 'saveBackup');
  assert.ok(saves.length >= 1);
  const copy = JSON.parse(saves[saves.length - 1].opts.json);
  assert.equal(copy.format, 'iron-log-export'); assert.equal(copy.workouts.length, 1);
  await a.ctx.close();

  /* WebKit storage cleared (new context = empty storage), the app's file remains */
  const b = await openApp(browser, cur.url, { time: TIME + 600000, native: n, onboard: false });
  await tick(b.page, 100);
  const btn = b.page.locator('[data-a="native-restore-auto"]');
  assert.equal(await btn.count(), 1);
  await click(b.page, '[data-a="native-restore-auto"]');
  assert.equal(await ev(b.page, () => S.history.length), 0, 'nothing is written before the check screen is confirmed');
  assert.deepEqual(await afterPick(b.page), { a: 1, s: 0, d: 0, bad: 0 });
  assert.equal(await ev(b.page, () => S.history.length), 1);
  await b.ctx.close();
});

test('in the iPhone app: export opens the iOS share sheet; Settings shows the Live Activity row and the native reminders switch', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME, native: n });
  await ev(page, () => { S.sheet = { kind: 'export' }; render(); });
  await click(page, '[data-a="export-dl"]');
  assert.match(n.shared.name, /^iron-log-export-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(JSON.parse(n.shared.text).format, 'iron-log-export');
  await ev(page, () => { S.sheet = null; S.tab = 'settings'; render(); });
  assert.equal(await page.locator('[data-k="live"]').count(), 1);
  /* reminders are local notifications in the app now (tests/reminders.e2e.test.mjs): the switch works and the note says so */
  assert.equal(await page.locator('[data-k="rem-note"]').innerText(), await ev(page, () => t('remNativeOff')));
  assert.equal(await page.locator('[data-a="push-toggle"]').isDisabled(), false);
  await ctx.close();
});

test('contract: every state JavaScript sends is one the Swift plugin reads (keys, labels, types)', { skip }, async () => {
  const n = new FakeNative();
  const { page, ctx } = await openApp(browser, cur.url, { time: TIME, native: n, lang: 'en' });
  await startWorkout(page); await click(page, '[data-a="tick"][data-i="0"]');
  await ev(page, () => { S.lang = 'he'; render(); });
  await click(page, '[data-a="finish"]'); await click(page, '[data-a="finish-yes"]'); await tick(page, 200);
  const c = swiftStateContract();
  const states = n.liveCalls().map((x) => x.opts.state).filter(Boolean);
  assert.ok(states.length >= 4);
  for (const s of states) {
    for (const k of Object.keys(s)) assert.ok(c.top.has(k), `Swift does not read "${k}"`);
    for (const k of c.required) assert.ok(s[k] !== undefined && s[k] !== null, `missing ${k}`);
    for (const k of Object.keys(s.labels)) assert.ok(c.labels.has(k), `Swift does not read label "${k}"`);
    for (const k of ['startedAt', 'pausedAt', 'restStart', 'restEnd', 'finishedAt']) assert.ok(s[k] === null || Number.isFinite(s[k]), k);
    for (const k of ['workoutId', 'session', 'exercise', 'detail']) assert.equal(typeof s[k], 'string', k);
    assert.equal(typeof s.rtl, 'boolean');
  }
  assert.ok(states.some((s) => s.rtl === true) && states.some((s) => s.rtl === false), 'language switch reaches the activity');
  await ctx.close();
});
