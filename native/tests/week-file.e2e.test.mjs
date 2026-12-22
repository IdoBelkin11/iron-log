/* The weekly file (approved 22 Dec 2026): Documents/iron-log-week.json, written with the backup, for an iOS Shortcut that emails it.
 * In a real Chrome on the iPhone-app code path (FakeNative), Israel time. Also: no live "record" badge in a gradual-return session. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { FakeNative, IOS, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); await ev(page, () => render()); await tick(page, 4000); };
async function app() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' }); const native = new FakeNative();
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-01', '10:00'), native, lang: 'he', prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); render(); }); await tick(o.page, 4000);
  return { ...o, ctx, native };
}
const log = async (page, si, w = 40, r = 8) => { await ev(page, ([si, w, r]) => { startWorkout(si); S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = w; q.r = r; q.rir = 2; q.done = true; }));
  finishWorkout(); S.summary = null; S.workoutOpen = false; S.tab = 'today'; render(); }, [si, w, r]); await tick(page, 4000); };
const file = (n) => JSON.parse(n.weekFile);

test('weekly file: this week and the week before, Sunday to Saturday, every set, names and local times; the backup is unchanged', { skip }, async () => {
  const { page, ctx, native, errors } = await app();
  assert.equal(native.weekFile, undefined, 'nothing is written before the first workout');
  for (const [d, si] of [['2026-11-01', 0], ['2026-11-02', 1]]) { await goTo(page, at(d, '19:30')); await log(page, si); }
  let f = file(native);
  assert.deepEqual([f.format, f.version, f.week.from, f.week.to, f.week.planned, f.week.completed], ['iron-log-week', 1, '2026-11-01', '2026-11-07', 4, 2]);
  assert.equal(f.week.workouts.length, 2); assert.equal(f.previousWeek.from, '2026-10-25'); assert.equal(f.previousWeek.workouts.length, 0);

  /* the content is the saved record, set by set */
  const recs = await ev(page, () => S.history.slice().sort((a, b) => a.date - b.date));
  f.week.workouts.forEach((w, k) => {
    assert.equal(w.id, recs[k].id); assert.equal(w.type, 'normal'); assert.match(w.start, /^2026-11-0[12]T19:3\d$/); assert.ok(w.name && /[\u0590-\u05FF]/.test(w.nameHe));
    assert.deepEqual(w.exercises.map((e) => [e.id, e.sets.map((q) => [q.kg, q.reps, q.rir])]), recs[k].items.map((i) => [i.id, i.sets.map((q) => [q.w, q.r, q.rir])]));
    assert.equal(w.sets, recs[k].items.reduce((a, i) => a + i.sets.length, 0)); assert.equal(w.volumeKg, w.sets * 40 * 8);
    for (const e of w.exercises) assert.ok(e.name && e.name !== e.id && /[\u0590-\u05FF]/.test(e.nameHe), `${e.id}: has names`);
  });

  /* Saturday after the 09:00 email: still this week. Sunday: that workout is in "previousWeek", so no email misses it. */
  await goTo(page, at('2026-11-07', '20:00')); await log(page, 2);
  assert.equal(file(native).week.workouts.length, 3);
  await goTo(page, at('2026-11-08', '08:00')); f = file(native);
  assert.equal(f.week.from, '2026-11-08', 'a new week rewrites the file even with no new workout');
  assert.deepEqual([f.week.workouts.length, f.previousWeek.from, f.previousWeek.workouts.length], [0, '2026-11-01', 3]);

  /* the backup keeps its format; a deleted workout leaves the weekly file; an exercise note and a drop set are in it */
  const last = native.calls.filter((c) => c.method === 'saveBackup').at(-1);
  assert.deepEqual(Object.keys(JSON.parse(last.opts.json)), ['format', 'schema', 'exportedAt', 'app', 'weights', 'workouts', 'deleted', 'state']);
  await ev(page, () => { const r = S.history[0]; S.notes = { [r.items[0].id]: 'מושב 4' }; const c = JSON.parse(JSON.stringify(r)); c.items[0].sets[0].drop = { w: 30, r: 6 }; Store.put(c); syncFromStore(); render(); }); await tick(page, 4000);
  const e0 = file(native).previousWeek.workouts.at(-1).exercises[0];
  assert.equal(e0.note, 'מושב 4'); assert.deepEqual(e0.sets[0].drop, { kg: 30, reps: 6 });
  await ev(page, () => { Store.remove(S.history[0].id); syncFromStore(); render(); }); await tick(page, 4000);
  assert.equal(file(native).previousWeek.workouts.length, 2);

  /* a failure in the weekly file never stops the backup */
  const n0 = native.calls.filter((c) => c.method === 'saveBackup').length;
  await ev(page, () => { const real = wtStatus; wtStatus = () => { throw new Error('x'); }; S.notes = { a: 'b' }; try { nativeBackup(); } finally { wtStatus = real; } }); await tick(page, 100);
  const after = native.calls.filter((c) => c.method === 'saveBackup'); assert.equal(after.length, n0 + 1); assert.equal(after.at(-1).opts.week, undefined);
  assert.deepEqual(errors, []); await ctx.close();
});

test('gradual return: no live "record" badge at 40 kg × 10 after 70 kg × 7, and it is still shown in a normal session', { skip }, async () => {
  const { page, ctx, native, errors } = await app();
  await goTo(page, at('2026-11-02', '19:30')); await log(page, 0, 70, 7);
  await goTo(page, at('2026-11-09', '19:30'));
  const badges = (ramp) => ev(page, (ramp) => { S.ramp = ramp ? { of: 2, done: 0, days: 6, at: Date.now() } : undefined; startWorkout(0); const w = S.workout; w.items.forEach((x) => { x.intro = false; });
    const it = w.items.find((x) => x.id); it.sets[0].w = 40; it.sets[0].r = 10; it.sets[0].done = true; w.cur = w.items.indexOf(it); S.workoutOpen = true; render();
    const r = { ramp: !!w.ramp, live: livePRs(w, it).size, shown: document.querySelectorAll('[data-k="livepr"]').length }; return r; }, ramp);
  assert.deepEqual(await badges(true), { ramp: true, live: 0, shown: 0 });
  await ev(page, () => { S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = 40; q.r = 10; q.done = true; })); finishWorkout(); S.summary = null; S.workoutOpen = false; render(); }); await tick(page, 4000);
  const w = file(native).week.workouts[0]; assert.deepEqual([w.type, w.returnPercent], ['gradual-return', 60]);
  await ev(page, () => { Store.remove(S.history[0].id); syncFromStore(); render(); });
  assert.deepEqual(await badges(false), { ramp: false, live: 1, shown: 1 });
  assert.deepEqual(errors, []); await ctx.close();
});

test('Swift and Info.plist: the weekly file goes to Documents, shown in Files, readable while locked, and never fails the backup', () => {
  const src = readFileSync(join(IOS, 'App', 'IronLogPlugin.swift'), 'utf8'); const wf = src.slice(src.indexOf('enum WeekFile'), src.indexOf('// MARK: - Backup file'));
  assert.match(wf, /\.documentDirectory/); assert.match(wf, /"iron-log-week\.json"/); assert.match(wf, /completeFileProtectionUntilFirstUserAuthentication/);
  assert.doesNotMatch(wf, /throws/); assert.doesNotMatch(src, /URLSession/, 'the app sends nothing');
  const plist = readFileSync(join(IOS, 'App', 'Info.plist'), 'utf8');
  for (const k of ['UIFileSharingEnabled', 'LSSupportsOpeningDocumentsInPlace']) assert.match(plist, new RegExp(`<key>${k}</key>\\s*<true/>`));
});
