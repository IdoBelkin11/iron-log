/* Calendar training weeks (Sunday–Saturday, phone time) in the 4-day program: the next workout, the 4/4 target, extra workouts,
 * recovery, the training block / deload and the early-deload offer. End to end in a real Chrome, iPhone-app code path
 * (FakeNative), Israel time. Rules under test:
 *  - the next workout follows the continuous rotation (Upper/Lower alternate, A/B per body part: Upper A → Lower A → Upper B →
 *    Lower B → …), never reset by a new week or 4/4 (since v9.6 / production 75a0dfd; before, every week restarted at Upper A);
 *  - 4/4 = the four distinct sessions; repeats and extra workouts never raise it;
 *  - the block advances once per week that reaches 4/4 (on the completing session); 3/4 weeks, repeats and extras never;
 *  - only planned workouts (first completion of a session in its week) take part in the early-deload offer;
 *  - every saved workout counts for progression and recovery; recovery never reorders, it recommends rest. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FakeNative, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const N = ['Upper A', 'Lower A', 'Upper B', 'Lower B'];
const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
const W1 = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'];   /* Sun–Wed */
const W2 = ['2026-12-06', '2026-12-07', '2026-12-09', '2026-12-10'];
const W3 = ['2026-12-13', '2026-12-14', '2026-12-16', '2026-12-17'];
async function app() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-29', '10:00'), native: new FakeNative(), lang: 'en', prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); });
  return { ...o, ctx };
}
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
/* one whole session through the app's own start and finish code; every set done; optional weight/reps for every exercise */
const log = (page, si, o = {}) => ev(page, ({ si, o }) => {
  startWorkout(si);
  S.workout.items.forEach((it) => { if (!it.id) return; const x = (o.ex && o.ex[it.id]) || {}; it.sets.forEach((s) => { const w = x.w != null ? x.w : o.w; const r = x.r != null ? x.r : o.r; if (w != null) s.w = w; else if (!(s.w > 0)) s.w = 20; if (r != null) s.r = r; s.done = true; }); });
  finishWorkout(); const sm = S.summary; S.summary = null; S.sheet = null; S.tab = 'today'; S.workoutOpen = false; render();
  return { offer: !!sm.offerDeload, weekDone: sm.weekDone };
}, { si, o });
const plan = (page) => ev(page, () => { const p = nextPlan(); return { name: PROGRAMS[S.prog].sessions[p.si].en, weekDone: !!p.weekDone, rest: !!p.rest, day: p.day, freeDay: p.freeDay, tomorrow: p.tomorrow }; });
const block = (page) => ev(page, () => ({ week: S.week, blockId: S.blockId, blockWk: S.blockWk || null, earlyDeload: !!S.earlyDeload }));
const tracker = (page) => ev(page, () => { const w = wtStatus(wtKey(Date.now()), S.prog); return `${w.done}/${w.n}`; });
const dayOf = (page, d) => ev(page, (d) => dayNo(Date.parse(d + 'T12:00:00+02:00')), d);
async function week(page, days, order = [0, 1, 2, 3], o) { const out = []; for (let i = 0; i < days.length; i++) { await goTo(page, at(days[i])); out.push(await log(page, order[i], o)); } return out; }

test('extra workout after 4/4: normal history, counts for progression and the rotation; 4/4 and the block are untouched', { skip }, async () => {
  const runs = {};
  for (const extra of [false, true]) {
    const { page, ctx, errors } = await app();
    await goTo(page, at(W1[0])); await log(page, 0, { ex: { lyingchest: { w: 40, r: 8 } } });
    for (let i = 1; i < 4; i++) { await goTo(page, at(W1[i])); await log(page, i); }
    const b0 = await block(page);
    if (extra) {
      await goTo(page, at('2026-12-03', '18:00'));
      assert.match(await page.locator('[data-k="weekdone"] [data-a="start"]').textContent(), /Train anyway: Upper A/);
      await click(page, '[data-k="weekdone"] [data-a="start"]');
      await ev(page, () => { S.workout.items.forEach((it) => it.sets.forEach((s) => { if (it.id === 'lyingchest') { s.w = 45; s.r = 6; } else if (!(s.w > 0)) s.w = 20; s.done = true; })); finishWorkout(); S.summary = null; S.tab = 'today'; render(); });
      assert.equal(await ev(page, () => S.history.length), 5, 'saved in history');
      assert.ok(await ev(page, () => !('bonus' in S.history[0])), 'no extra flag or type on the record');
      assert.deepEqual(await block(page), b0, 'the extra workout does not move the block');
    }
    for (const [d, hm] of [['2026-12-04', '10:00'], ['2026-12-05', '20:00']]) { await goTo(page, at(d, hm)); assert.equal(await tracker(page), '4/4'); assert.ok((await plan(page)).weekDone); }
    await goTo(page, at('2026-12-06', '10:00'));
    const sun = await plan(page); assert.equal(sun.name, extra ? 'Lower A' : 'Upper A', 'the rotation continues from the last workout (no Sunday reset)'); assert.equal(sun.rest, false); assert.equal(await tracker(page), '0/4');
    const sug = await ev(page, () => { startWorkout(0); const it = S.workout.items.find((x) => x.id === 'lyingchest'); const r = { w: it.sug.w, code: it.sug.code }; S.workout = null; return r; });
    const seq = []; for (const d of [...W2, ...W3]) { await goTo(page, at(d)); const p = await plan(page); seq.push(p.name); await log(page, N.indexOf(p.name)); }
    runs[extra] = { sug, seq, block: await block(page), errors };
    await ctx.close();
  }
  assert.deepEqual(runs[false].seq, [...N, ...N], 'Upper A → Lower A → Upper B → Lower B → …');
  assert.deepEqual(runs[true].seq, ['Lower A', 'Upper B', 'Lower B', 'Upper A', 'Lower A', 'Upper B', 'Lower B', 'Upper A'], 'after the extra Upper A the rotation simply continues');
  assert.deepEqual(runs[true].block, runs[false].block, 'same block position as without the extra workout');
  assert.deepEqual(runs[false].sug, { w: 42.5, code: 'up' });
  assert.deepEqual(runs[true].sug, { w: 45, code: 'same' }, 'the extra workout counts for progression');
  assert.deepEqual([...runs[true].errors, ...runs[false].errors], []);
});

test('block: advances once per 4/4 week, on the completing session; never for 3/4 weeks, repeats or extras; deload after 4 weeks', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const trail = [];
  const step = async (d, si, label) => { await goTo(page, at(d)); await log(page, si); trail.push([label, (await block(page)).week]); };
  /* week A (29 Nov): complete → block week 1 → 2 on Lower B only */
  for (const [i, d] of W1.entries()) await step(d, i, `A${i}`);
  assert.deepEqual(trail.map((x) => x[1]), [1, 1, 1, 2]);
  /* week B (6 Dec): Upper A twice (a repeat), Lower A, Upper B → 3/4, no advance; Saturday ends at 3/4 */
  await step('2026-12-06', 0, 'B-UA'); await step('2026-12-07', 0, 'B-UA again'); await step('2026-12-08', 1, 'B-LA'); await step('2026-12-10', 2, 'B-UB');
  await goTo(page, at('2026-12-12', '10:00')); assert.equal(await tracker(page), '3/4', 'a repeat does not raise the counter'); assert.equal((await plan(page)).name, 'Lower B');
  assert.equal((await block(page)).week, 2, '3/4: no advance');
  /* week C (13 Dec): the rotation is not reset (Lower B is still next); complete → 2 → 3; an extra after 4/4 → no advance */
  await goTo(page, at('2026-12-13', '10:00')); assert.equal((await plan(page)).name, 'Lower B');
  for (const [i, d] of ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'].entries()) await step(d, i, `C${i}`);
  assert.equal((await block(page)).week, 3);
  await step('2026-12-17', 2, 'C extra'); assert.equal((await block(page)).week, 3, 'extra after 4/4: no advance');
  /* weeks D and E: 3 → 4 → 5 (deload) ; the deload week's sessions are deload workouts; week F completes the deload → new block */
  for (const [i, d] of ['2026-12-20', '2026-12-21', '2026-12-23', '2026-12-24'].entries()) await step(d, i, `D${i}`);
  for (const [i, d] of ['2026-12-27', '2026-12-28', '2026-12-30', '2026-12-31'].entries()) await step(d, i, `E${i}`);
  assert.deepEqual(await block(page), { week: 5, blockId: 1, blockWk: '2026-12-27', earlyDeload: false });
  await goTo(page, at('2027-01-03', '10:00')); assert.equal(await ev(page, () => { startWorkout(0); const d = S.workout.deload; S.workout = null; return d; }), true, 'week 5 = deload');
  for (const [i, d] of ['2027-01-03', '2027-01-04', '2027-01-06', '2027-01-07'].entries()) await step(d, i, `F${i}`);
  assert.deepEqual(await block(page), { week: 1, blockId: 2, blockWk: '2027-01-03', earlyDeload: false }, 'deload week done → block 2, week 1');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('tracker checks: a check that completes the week advances the block once; un-checking and checking again does not count twice', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (let i = 0; i < 3; i++) { await goTo(page, at(W1[i])); await log(page, i); }
  await goTo(page, at(W1[3], '20:00'));
  assert.equal((await block(page)).week, 1);
  await click(page, '.wtrack [data-a="wt-tick"][data-v="LB"]');
  assert.equal(await tracker(page), '4/4'); assert.equal((await block(page)).week, 2, 'the checked 4th session completed the week');
  await click(page, '.wtrack [data-a="wt-tick"][data-v="LB"]'); assert.equal(await tracker(page), '3/4');
  await click(page, '.wtrack [data-a="wt-tick"][data-v="LB"]'); assert.equal(await tracker(page), '4/4');
  assert.equal((await block(page)).week, 2, 'counted once');
  const r = await log(page, 3); assert.equal((await block(page)).week, 2, 'logging the checked session afterwards adds nothing');
  assert.equal(r.weekDone && r.weekDone.done, 4);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('early-deload offer: only planned workouts count; an extra in between neither triggers it nor breaks the chain', { skip }, async () => {
  const offers = async (script) => { const { page, ctx, errors } = await app(); const out = []; for (const [d, si, r, hm] of script) { await goTo(page, at(d, hm || '19:00')); out.push((await log(page, si, { w: 20, r })).offer); } await ctx.close(); assert.deepEqual(errors, []); return out; };
  const base = W1.map((d, i) => [d, i, 12]);
  /* control: two planned sessions in a row with fewer reps at the same load → offered */
  assert.deepEqual((await offers([...base, ['2026-12-06', 0, 8], ['2026-12-07', 1, 8]])).slice(4), [false, true]);
  /* an extra workout between them (Sunday evening repeat of Upper A, better reps) does not break the chain */
  assert.deepEqual((await offers([...base, ['2026-12-06', 0, 8, '10:00'], ['2026-12-06', 0, 12, '19:00'], ['2026-12-07', 1, 8]])).slice(4), [false, false, true]);
  /* an extra regressed workout after 4/4 is not "the previous session": the next planned regression alone is not offered */
  assert.deepEqual((await offers([...base, ['2026-12-03', 0, 8], ['2026-12-06', 0, 6]])).slice(4), [false, false]);
});

test('recovery never reorders: Upper B stays next and rest is recommended; reminders wait; the rotation keeps its order', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (const [i, d] of W1.entries()) { await goTo(page, at(d)); await log(page, i); }
  await goTo(page, at('2026-12-05', '11:00')); await log(page, 0);   /* extras on Saturday: Upper A, then Lower A → next Upper B */
  await goTo(page, at('2026-12-05', '18:00')); await log(page, 1);
  await goTo(page, at('2026-12-06', '09:00')); await ev(page, () => render()); await tick(page, 60);
  const p = await plan(page);
  assert.equal(p.name, 'Upper B', 'still Upper B (upper body trained yesterday), not Lower B'); assert.equal(p.rest, true);
  assert.equal(p.day, await dayOf(page, '2026-12-06')); assert.equal(p.freeDay, await dayOf(page, '2026-12-07'));
  assert.equal(await page.locator('[data-k="rest"] h2').textContent(), 'Upper B');
  assert.match(await page.locator('[data-k="rest-why"]').textContent(), /Rest recommended until tomorrow: .*still recovering/);
  assert.match(await page.locator('[data-k="rest"] [data-a="start"]').textContent(), /^Train anyway: Upper B$/, 'the existing "Train anyway" button (the iPhone UI test taps it)');
  const sched = await ev(page, () => pushSchedule());
  assert.deepEqual(sched.slice(0, 2).map((x) => [x.d, x.n]), [['2026-12-06', false], ['2026-12-07', true]], 'no reminder while rest is recommended');
  const seq = []; for (const d of ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11']) { await goTo(page, at(d)); const q = await plan(page); assert.equal(q.rest, false, d); seq.push(q.name); await log(page, N.indexOf(q.name)); }
  assert.deepEqual(seq, ['Upper B', 'Lower B', 'Upper A', 'Lower A']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a session that starts Saturday night and ends after midnight belongs to Saturday\'s week', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (let i = 0; i < 3; i++) { await goTo(page, at(W1[i])); await log(page, i); }
  await goTo(page, at('2026-12-05', '23:30'));
  await ev(page, () => startWorkout(3));
  await goTo(page, at('2026-12-06', '00:40'));
  await ev(page, () => { S.workout.items.forEach((it) => it.sets.forEach((s) => { if (!(s.w > 0)) s.w = 20; s.done = true; })); finishWorkout(); S.summary = null; render(); });
  assert.equal(await ev(page, () => wtStatus('2026-11-29', 4).done), 4, 'Lower B completes the week of 29 Nov');
  assert.equal((await block(page)).week, 2);
  assert.equal(await tracker(page), '0/4', 'the new week starts empty');
  const p = await plan(page); assert.equal(p.name, 'Upper A'); assert.equal(p.tomorrow, false, 'Sunday itself is still a training day');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('accepting an early deload mid-week (4-day): deload starts now, lasts exactly one pass (each session once), then a new block; that week never counts', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (const [i, d] of W1.entries()) { await goTo(page, at(d)); await log(page, i, { w: 20, r: 12 }); }
  await goTo(page, at(W2[0])); await log(page, 0, { w: 20, r: 8 });
  await goTo(page, at(W2[1]));
  const offered = await ev(page, () => { startWorkout(1); S.workout.items.forEach((it) => it.sets.forEach((s) => { s.w = 20; s.r = 8; s.done = true; })); finishWorkout(); render(); return !!S.summary.offerDeload; }); await tick(page, 60);
  assert.equal(offered, true);
  await click(page, '[data-a="early-deload"]');   /* the summary's "Start deload" button */
  assert.deepEqual(await block(page), { week: 5, blockId: 1, blockWk: '2026-12-06', earlyDeload: true });
  for (const [i, d] of [[2, W2[2]], [3, W2[3]]]) { await goTo(page, at(d)); assert.equal(await ev(page, (i) => { startWorkout(i); const x = S.workout.deload; S.workout = null; return x; }, i), true, 'rest of this week is deload'); await log(page, i); }
  assert.equal((await block(page)).week, 5, 'completing the current week does not end the deload');
  /* Phase Three: Upper B and Lower B done; Upper A next week is the 3rd deload session, Lower A the 4th → one full pass → new block */
  await goTo(page, at(W3[0])); assert.equal(await ev(page, () => { startWorkout(0); const x = S.workout.deload; S.workout = null; return x; }), true); await log(page, 0);
  assert.deepEqual(await block(page), { week: 5, blockId: 1, blockWk: '2026-12-06', earlyDeload: true }, '3 of 4 sessions: still the deload');
  await goTo(page, at(W3[1])); await log(page, 1);
  assert.deepEqual(await block(page), { week: 1, blockId: 2, blockWk: '2026-12-13', earlyDeload: false }, 'the 4th distinct deload session ends it: new block, this week never counts');
  for (const [i, d] of [[2, W3[2]], [3, W3[3]]]) { await goTo(page, at(d)); assert.equal(await ev(page, (i) => { startWorkout(i); const x = S.workout.deload; S.workout = null; return x; }, i), false, 'the rest of the week is block week 1'); await log(page, i); }
  assert.deepEqual(await block(page), { week: 1, blockId: 2, blockWk: '2026-12-13', earlyDeload: false }, 'completing that week (4/4) does not move the block');
  const W4 = ['2026-12-20', '2026-12-21', '2026-12-23', '2026-12-24'];
  for (const [i, d] of W4.entries()) { await goTo(page, at(d)); await log(page, i); }
  assert.deepEqual(await block(page), { week: 2, blockId: 2, blockWk: '2026-12-20', earlyDeload: false }, 'counting resumes the next week');
  assert.deepEqual(errors, []);
  await ctx.close();
});
