/* Gradual return after illness (approved 21 Dec 2026: the block stays frozen, step 1 at 60%), end to end in a real Chrome on the
 * iPhone-app code path (FakeNative), Israel time. The scenario is the person's own: three full weeks (block week 4 is next), then a
 * week with only Sunday's workout (sick), then the return.
 *  - nothing marked and 7 days since the last workout: no offer, but "Back after being sick?" in the weekly card; 4–7 days → 2 sessions;
 *  - step 1: about 60% of the last normal session's top set, one set less (at least 2), RIR 3–4, no drop sets; step 2: about 75%, all
 *    sets, RIR 2–3; then normal again, from the last normal session (never from a light one);
 *  - those sessions: no records, no comparison, not in the 1RM series, not in the stall/regression checks; they count as workouts;
 *  - the week with them doesn't advance the block even at 4/4; the next full week is block week 4;
 *  - the offer after two days marked sick, "Not needed", skipping the rest, a session marked light (and undone), the same "never the
 *    base" rule for a return after a long break, persistence and Hebrew. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FakeNative, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); await ev(page, () => render()); await tick(page, 30); };
async function app(lang = 'en') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-01'), native: new FakeNative(), lang, prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); render(); }); await tick(o.page, 60000);
  return { ...o, ctx };
}
/* a session with every set done: at the prefilled (suggested) loads, or at a fixed load */
const log = (page, si, w = null) => ev(page, ([si, w]) => { startWorkout(si); S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { if (w != null) q.w = w; q.r = q.r || 8; q.done = true; }));
  finishWorkout(); const sm = S.summary; S.summary = null; S.workoutOpen = false; S.tab = 'today'; render(); return { light: sm.light, prs: sm.prs.length, cmp: sm.cmp }; }, [si, w]);
/* weeks 1–3 complete (40 kg everywhere), then week 4 with only Sunday's Upper A; now Sunday 29 Nov, 10:00 */
async function sickWeek(lang, stop) {
  const o = await app(lang);
  const days = [['2026-11-01', 0], ['2026-11-02', 1], ['2026-11-04', 2], ['2026-11-05', 3], ['2026-11-08', 0], ['2026-11-09', 1], ['2026-11-11', 2], ['2026-11-12', 3],
    ['2026-11-15', 0], ['2026-11-16', 1], ['2026-11-18', 2], ['2026-11-19', 3], ['2026-11-22', 0]];
  for (const [d, si] of days) { await goTo(o.page, at(d, '19:30')); await log(o.page, si, 40); }
  if (!stop) await goTo(o.page, at('2026-11-29', '10:00'));
  return o;
}
const coach = (page) => page.evaluate(() => { const c = document.querySelector('.tcoach'); return c ? { kind: c.dataset.kind, title: c.querySelector('.coach-title').textContent } : null; });
const plan = (page, si) => ev(page, (si) => { startWorkout(si); const w = S.workout;
  const r = { ramp: w.ramp, reentry: w.reentry, items: w.items.filter((i) => i.id).map((i) => ({ id: i.id, n: i.sets.length, presc: i.presc, w: i.sets[0].w, code: i.sug.code, drops: i.sets.filter((q) => q.drop).length,
    rir: rirTarget(i.rule || i.slot, w.week, false, rirMode(w), i.id, i.rirOv), step: incKg(S, i.id) })), slots: PROGRAMS[4].sessions[si].items.map((x) => [x.ex, x.sets]) };
  S.workout = null; render(); return r; }, si);

test('the person\'s case: a week after one workout in block week 4; start from the weekly card; 2 sessions (60%, 75%); then normal loads from before', { skip }, async () => {
  const { page, ctx, errors } = await sickWeek();
  assert.equal(await ev(page, () => S.week), 4, 'block week 4 is due');
  assert.equal((await coach(page)).kind, 'go', 'nothing marked and 7 days: no offer');
  await click(page, '[data-k="wt-foot"] [data-a="ramp-open"]');
  assert.equal(await ev(page, () => S.sheet.days), 6, 'whole days since the last workout (22 Nov 19:30 → 29 Nov 10:00)');
  assert.equal(await page.locator('[data-a="ramp-days"][data-v="5"]').getAttribute('aria-pressed'), 'true', '6 days: "4–7 days"');
  assert.match(await page.locator('[data-k="ramp-plan"]').textContent(), /2 lighter sessions: 60% → 75%.*week 4/);
  await click(page, '[data-a="ramp-start"]');
  assert.deepEqual(await ev(page, () => ({ of: S.ramp.of, done: S.ramp.done, days: S.ramp.days })), { of: 2, done: 0, days: 6 });
  assert.deepEqual(await coach(page), { kind: 'ramp', title: 'Gradual return · step 1 of 2' });

  /* step 1: Lower A (the rotation continues after Sunday's Upper A) */
  const p1 = await plan(page, 1);
  assert.deepEqual(p1.ramp, { i: 0, of: 2, pct: 0.6 }); assert.equal(p1.reentry, false);
  assert.ok(p1.items.filter((i) => i.code === 'ramp').length >= 4, 'every exercise past its introduction uses the return loads');
  for (const it of p1.items) {
    const presc = it.presc; assert.equal(it.drops, 0);
    if (it.code === 'intro') continue;   /* an exercise still in its introduction keeps its own light start */
    assert.equal(it.code, 'ramp', `${it.id}: ramp suggestion`);
    assert.equal(it.w, it.step ? Math.floor(40 * 0.6 / it.step + 1e-9) * it.step : Math.floor(40 * 0.6 * 2) / 2, `${it.id}: 60% of 40 kg, rounded down to its step`);
    assert.equal(it.drops, 0); assert.deepEqual(it.rir, { lo: 3, hi: 4 });
    assert.ok(presc >= 2, `${it.id}: at least 2 sets`);
  }
  assert.deepEqual(p1.items.map((i) => i.n), p1.slots.map(([, n]) => (n > 2 ? n - 1 : n)), 'one set less, at least 2');
  const s1 = await log(page, 1);
  assert.deepEqual(s1, { light: 'ramp', prs: 0, cmp: null });
  assert.deepEqual(await ev(page, () => S.history[0].ramp), { i: 0, of: 2, pct: 0.6 });
  assert.deepEqual(await ev(page, () => [S.ramp.done, S.ramp.of]), [1, 2]);

  /* step 2: Upper B, 75%, all sets, RIR 2–3, still no drop sets */
  await goTo(page, at('2026-11-30', '19:00'));
  assert.deepEqual(await coach(page), { kind: 'ramp', title: 'Gradual return · step 2 of 2' });
  const p2 = await plan(page, 2);
  assert.ok(p2.items.every((i) => i.drops === 0 && (i.code === 'intro' || (i.code === 'ramp' && i.rir.lo === 2 && i.rir.hi === 3))));
  assert.deepEqual(p2.items.map((i) => i.n), p2.slots.map(([, n]) => n), 'all sets');
  assert.ok(p2.items.every((i) => i.code === 'intro' || i.w === (i.step ? Math.floor(40 * 0.75 / i.step + 1e-9) * i.step : Math.floor(40 * 0.75 * 2) / 2)));
  assert.equal((await log(page, 2)).light, 'ramp');
  assert.equal(await ev(page, () => S.ramp), undefined, 'two sessions done: back to normal');

  /* Lower B: back to normal week-4 loads, from the last normal session (40 kg), never from the light ones (the calf raise was 24 kg in step 1) */
  await goTo(page, at('2026-12-02', '19:00'));
  const p3 = await plan(page, 3);
  assert.equal(p3.ramp ?? null, null, 'no gradual return any more');
  const calf = p3.items.find((i) => i.id === 'calf');
  assert.ok(calf.w >= 40, `calf raise from its last normal session (40 kg), got ${calf.w}`); assert.notEqual(calf.code, 'ramp');
  assert.ok(p3.items.every((i) => i.w >= 40 || i.code === 'intro' || i.code === 'first' || i.code === 'postIntro'), 'nothing builds on the light sessions');
  const s3 = await log(page, 3);
  assert.equal(s3.light, null); assert.ok(s3.cmp && s3.cmp.every((c) => c.k !== 'downW'), 'compared with the last normal session, not with a light one');
  /* Upper A on Thursday: 4/4 this week, but the block stays at week 4 (frozen) */
  await goTo(page, at('2026-12-03', '19:00')); await log(page, 0);
  assert.equal(await ev(page, () => wtStatus(wtKey(Date.now()), 4).done), 4);
  assert.equal(await ev(page, () => S.week), 4, 'a week with gradual-return sessions does not advance the block');
  await goTo(page, at('2026-12-06', '10:00'));
  assert.equal(await ev(page, () => S.week), 4, 'the next week is block week 4, as it was due');
  /* nothing light anywhere it shouldn't be */
  const r = await ev(page, () => ({ recs: repRecords(S.history).filter((x) => x.date >= Date.parse('2026-11-29')).length,
    e1: e1rmSeries(S.history, 'calf', 0).filter((p) => p.v < 40).length, stalled: stalled(S.history, 'calf'), hist: S.history.filter((x) => x.ramp).length }));
  assert.deepEqual(r, { recs: 0, e1: 0, stalled: false, hist: 2 });
  assert.deepEqual(errors, []); await ctx.close();
});

test('the offer after two days marked sick; "Not needed" hides it until the next sickness; skipping the rest; persistence; Hebrew', { skip }, async () => {
  const { page, ctx, errors } = await sickWeek('he', true);
  for (const d of ['2026-11-23', '2026-11-24']) { await goTo(page, at(d, '10:00')); await ev(page, () => { dsSet(wtDayKey(Date.now()), { s: 'sick', at: Date.now() }); render(); }); }
  await goTo(page, at('2026-11-25', '10:00'));
  let c = await coach(page);
  assert.deepEqual(c, { kind: 'rampask', title: 'חזרת אחרי מחלה?' });
  await click(page, '[data-k="ramp-acts"] [data-a="ramp-dismiss"]');
  assert.notEqual((await coach(page)).kind, 'rampask', '"Not needed" hides it');
  await goTo(page, at('2026-11-26', '10:00')); await ev(page, () => { dsSet(wtDayKey(Date.now()), { s: 'sick', at: Date.now() }); render(); });
  await goTo(page, at('2026-11-27', '10:00'));
  c = await coach(page); assert.equal(c.kind, 'rampask', 'a newer sick day brings it back');
  await click(page, '[data-k="ramp-acts"] [data-a="ramp-open"]');
  assert.equal(await ev(page, () => S.sheet.days), 3);
  await click(page, '[data-a="ramp-start"]');
  assert.deepEqual(await ev(page, () => [S.ramp.of, S.ramp.done]), [1, 0], '3 sick days: 1 session');
  assert.deepEqual(await coach(page), { kind: 'ramp', title: 'חזרה הדרגתית · שלב 1 מתוך 1' });
  await page.reload(); await tick(page, 1500);
  assert.deepEqual(await ev(page, () => [S.ramp.of, S.ramp.done]), [1, 0], 'kept after a reload');
  assert.equal((await ev(page, () => exportPayload())).state.ramp.of, 1, 'in the backup');
  await click(page, '[data-k="ramp-acts"] [data-a="ramp-skip"]');
  assert.equal(await ev(page, () => S.ramp), undefined);
  const p = await plan(page, 1); assert.ok(p.items.every((i) => i.code !== 'ramp'), 'skipped: normal loads');
  assert.deepEqual(errors, []); await ctx.close();
});

test('a session marked light (and undone); a return after a long break is never the base either', { skip }, async () => {
  const { page, ctx, errors } = await sickWeek();
  await goTo(page, at('2026-11-29', '19:00'));
  /* Lower A at 30 kg (a bad day), marked light on the summary */
  await ev(page, () => { startWorkout(1); S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = 30; q.r = 8; q.done = true; })); finishWorkout(); render(); });
  await click(page, '[data-a="sum-light"]');
  let r = await ev(page, () => ({ light: S.history[0].light, sm: S.summary.light, prs: S.summary.prs.length, cmp: S.summary.cmp, stored: Store.get(S.history[0].id).light }));
  assert.deepEqual(r, { light: true, sm: 'light', prs: 0, cmp: null, stored: true });
  assert.match(await page.locator('[data-k="lightnote"]').textContent(), /light session/);
  await click(page, '[data-a="sum-light"]');
  assert.equal(await ev(page, () => S.history[0].light), undefined, 'undone');
  await click(page, '[data-a="sum-light"]');
  await ev(page, () => { S.summary = null; S.workoutOpen = false; render(); });
  await goTo(page, at('2026-11-30', '19:00'));
  const calfNext = (await plan(page, 3)).items.find((i) => i.id === 'calf');
  assert.ok(calfNext.w >= 40, 'the light 30 kg session is not the base: the calf raise starts from 40 kg');
  assert.match(await ev(page, () => { S.tab = 'history'; render(); return document.querySelector('[data-k="lightchip"]').textContent; }), /Light/);
  /* a return after 3+ weeks: one session about 10% lighter (as before), and the next session starts from before the break again */
  await goTo(page, at('2026-12-25', '19:00'));
  const re = await plan(page, 1); assert.equal(re.reentry, true); assert.ok(re.items.some((i) => i.code === 'reentry21'));
  await log(page, 1);
  await goTo(page, at('2026-12-27', '19:00'));
  const after = (await plan(page, 3)).items.find((i) => i.id === 'calf');
  assert.ok(after.w >= 40, `after the return session the calf raise is back from 40 kg (was 36 in the return session), got ${after.w}`);
  assert.deepEqual(errors, []); await ctx.close();
});
