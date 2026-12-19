/* Design pass (19 Dec 2026), end to end in a real Chrome on the iPhone-app code path (FakeNative), Israel time:
 *  - Today's coach card: the week ring (one segment per session, filled per done session), the headline per state, "beat last time"
 *    from the newest record of the next session's first exercise with history, the curated line as its quote, and the three numbers
 *    (weeks in a row at the target, sets this week against the plan, workouts in total). States: go, done, a day marked sick
 *    (no "go train" message), week complete. Read-only: the plan and the records are the same with or without it;
 *  - haptics: a stepper is "select", a set turning done is "medium" (not when un-checked), a saved workout is "success", a tracker
 *    check is "light"; nothing is sent on the website;
 *  - motion: the entrance class is set only for the render that shows a new screen or sheet, never left in the app's markup;
 *    with Reduce Motion no animation runs. */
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
async function app(opts = {}) {
  const native = opts.web ? undefined : new FakeNative();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem', reducedMotion: opts.reduce ? 'reduce' : 'no-preference' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-01'), native, lang: opts.lang || 'en', prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); render(); }); await tick(o.page, 60000);
  return { ...o, ctx, native };
}
const log = (page, si, w = 30) => ev(page, ([si, w]) => { startWorkout(si); S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = w; q.r = 10; q.done = true; }));
  finishWorkout(); S.summary = null; S.workoutOpen = false; S.tab = 'today'; render(); }, [si, w]);
const card = (page) => page.evaluate(() => { const c = document.querySelector('.tcoach'); if (!c) return null; const q = (s) => (c.querySelector(s) || {}).textContent || null;
  return { k: c.dataset.k, kind: c.dataset.kind, title: q('.coach-title'), sub: q('.coach-sub'), quote: q('.coach-quote'), eye: q('.coach-eye'),
    segs: c.querySelectorAll('.coach-ring circle').length, on: c.querySelectorAll('.coach-ring circle.on').length, ring: q('.coach-n'),
    stats: [...c.querySelectorAll('.coach-stats > div')].map((d) => d.querySelector('b').textContent) }; });

test('coach card: first week, go → done; beat last time from the records; ring, streak, sets and workouts', { skip }, async () => {
  const { page, ctx, errors } = await app();
  let c = await card(page);
  assert.deepEqual({ k: c.k, kind: c.kind, title: c.title, segs: c.segs, on: c.on, ring: c.ring, stats: c.stats },
    { k: 'motive', kind: 'go', title: 'Upper A today', segs: 4, on: 0, ring: '0/4', stats: ['0', '0/94', '0'] });
  assert.equal(c.sub, 'First time on this session: set your baselines.'); assert.equal(c.eye, 'Good evening');
  assert.ok(await ev(page, () => motiveList('go').includes(document.querySelector('.coach-quote').textContent)), 'the curated "go" line, as its quote');
  await log(page, 0);
  c = await card(page);
  assert.deepEqual({ kind: c.kind, title: c.title, on: c.on, ring: c.ring, stats: c.stats }, { kind: 'done', title: 'Done for today', on: 1, ring: '1/4', stats: ['0', '26/94', '1'] });
  assert.match(c.sub, /^26 sets · \d+ min\./);
  /* a full week, then the next Sunday: streak 1, Upper B next, beat last time from Upper B's first exercise */
  await goTo(page, at('2026-11-02')); await log(page, 1); await goTo(page, at('2026-11-04')); await log(page, 2, 40); await goTo(page, at('2026-11-05')); await log(page, 3);
  c = await card(page); assert.equal(c.kind, 'done'); assert.equal(c.stats[0], '1', 'this week is complete: 1 week in a row');
  await goTo(page, at('2026-11-08', '08:30'));
  c = await card(page);
  assert.deepEqual({ kind: c.kind, title: c.title, eye: c.eye, on: c.on, stats: c.stats }, { kind: 'go', title: 'Upper A today', eye: 'Good morning', on: 0, stats: ['1', '0/94', '4'] });
  assert.equal(c.sub, 'Beat last time · GYM80 Lying Inner Chest 30 kg × 10');
  /* read-only: the plan is the same with and without the card */
  const p = await ev(page, () => JSON.stringify(nextPlan())); await ev(page, () => render()); assert.equal(await ev(page, () => JSON.stringify(nextPlan())), p);
  assert.deepEqual(errors, []); await ctx.close();
});

test('coach card states: a sick day has no "go train" message; a complete week; Hebrew; none during a workout', { skip }, async () => {
  const { page, ctx, errors } = await app({ lang: 'he' });
  await goTo(page, at('2026-11-03', '10:00'));
  await ev(page, () => { dsSet(wtDayKey(Date.now()), { s: 'sick', at: Date.now() }); render(); });
  let c = await card(page);
  assert.deepEqual({ k: c.k, kind: c.kind, title: c.title, quote: c.quote }, { k: 'today-coach', kind: 'sick', title: 'לנוח ולהחלים', quote: null });
  assert.equal(await page.locator('[data-k="motive"]').count(), 0);
  await ev(page, () => { dsSet(wtDayKey(Date.now()), null); render(); });
  for (const [d, si] of [['2026-11-03', 0], ['2026-11-04', 1], ['2026-11-05', 2], ['2026-11-06', 3]]) { await goTo(page, at(d)); await log(page, si); }
  await goTo(page, at('2026-11-07', '12:00'));
  c = await card(page);
  assert.deepEqual({ k: c.k, kind: c.kind, title: c.title, ring: c.ring, on: c.on }, { k: 'today-coach', kind: 'week', title: 'השבוע הושלם', ring: '4/4', on: 4 });
  await ev(page, () => { startWorkout(0); S.workoutOpen = false; render(); });
  assert.equal(await card(page), null, 'no card while a workout is open');
  assert.deepEqual(errors, []); await ctx.close();
});

test('haptics: stepper "select", a set done "medium" (not when un-checked), a saved workout "success", a tracker check "light"; none on the website', { skip }, async () => {
  const { page, ctx, errors, native } = await app();
  await ev(page, () => { startWorkout(0); S.workoutOpen = true; render(); }); await tick(page, 100);
  await click(page, '[data-a="r+"]'); await click(page, '[data-a="w+"]');
  await click(page, '[data-a="tick"][data-i="0"]'); await click(page, '[data-a="tick"][data-i="0"]');
  await tick(page, 50);
  assert.deepEqual(native.haptics, ['select', 'select', 'medium'], 'un-checking the set taps nothing');
  await ev(page, () => { S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = 20; q.r = 10; q.done = true; })); finishWorkout(); S.summary = null; S.workoutOpen = false; render(); });
  await tick(page, 50); assert.equal(native.haptics.at(-1), 'success');
  await click(page, '[data-a="wt-tick"][data-v="LA"]'); await tick(page, 50); assert.equal(native.haptics.at(-1), 'light');
  assert.deepEqual(errors, []); await ctx.close();
  const w = await app({ web: true });
  await ev(w.page, () => { startWorkout(0); S.workoutOpen = true; render(); }); await tick(w.page, 100);
  await click(w.page, '[data-a="r+"]'); await click(w.page, '[data-a="tick"][data-i="0"]');
  assert.equal(await ev(w.page, () => NATIVE), false); assert.deepEqual(w.errors, []); await w.ctx.close();
});

test('motion: the entrance class is set only for the render of a new screen or sheet and never appears in the app\'s markup; Reduce Motion stops all animation', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const cls = () => page.evaluate(() => ({ enter: document.body.classList.contains('enter'), sheet: document.body.classList.contains('sheet-enter') }));
  await click(page, '.tabbar [data-a="tab"][data-v="history"]'); assert.deepEqual(await cls(), { enter: true, sheet: false }, 'a new screen');
  await ev(page, () => render()); assert.deepEqual(await cls(), { enter: false, sheet: false }, 'the next render of the same screen: no replay');
  await click(page, '.tabbar [data-a="tab"][data-v="today"]'); assert.equal((await cls()).enter, true);
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); assert.deepEqual(await cls(), { enter: false, sheet: true }, 'a new sheet');
  await click(page, '[data-a="ds-kind"][data-v="sick"]'); assert.deepEqual(await cls(), { enter: false, sheet: false }, 'a tap inside the same sheet: no replay');
  const markup = await page.evaluate(() => document.getElementById('app').innerHTML + document.getElementById('layer').innerHTML);
  assert.doesNotMatch(markup, /class="[^"]*\b(enter|sheet-enter|toast-enter)\b/, 'motion classes live on <body> only');
  assert.deepEqual(errors, []); await ctx.close();
  const r = await app({ reduce: true });
  await click(r.page, '.tabbar [data-a="tab"][data-v="history"]'); await click(r.page, '.tabbar [data-a="tab"][data-v="today"]');
  const running = await r.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.constructor.name));
  assert.deepEqual(running, [], 'no animation runs with Reduce Motion');
  assert.deepEqual(r.errors, []); await r.ctx.close();
});

test('opening a workout never moves its controls: two quick taps on Reps + right after opening add 2 (CI run #25: a slide-in made them miss)', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, timezoneId: 'Asia/Jerusalem' });
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, native: new FakeNative(), lang: 'en', prog: 4 });
  const cdp = await ctx.newCDPSession(page);
  await ev(page, () => { startWorkout(0); S.workoutOpen = true; render(); }); await page.waitForTimeout(40);
  const anim = await page.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('wk')).map((a) => a.animationName));
  assert.deepEqual(anim, ['wkfade'], 'the workout screen fades in');
  const b = await page.locator('[data-a="r+"]').first().boundingBox(); const xy = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const r0 = await ev(page, () => S.workout.items[S.workout.cur].sets[0].r);
  for (let n = 0; n < 2; n++) { for (const t of ['touchStart', 'touchEnd']) await cdp.send('Input.dispatchTouchEvent', { type: t, touchPoints: t === 'touchStart' ? [{ ...xy, id: 1 }] : [] }); await page.waitForTimeout(30); }
  await page.waitForTimeout(100);
  assert.equal(await ev(page, () => S.workout.items[S.workout.cur].sets[0].r) - r0, 2);
  const b2 = await page.locator('[data-a="r+"]').first().boundingBox();
  assert.deepEqual([Math.round(b2.x), Math.round(b2.y)], [Math.round(b.x), Math.round(b.y)], 'the button did not move');
  assert.deepEqual(errors, []); await ctx.close();
});

test('Today: with the coach card the Start button stays above the tab bar on a 6.3" iPhone (402 × 874), new user and after a workout, both languages (CI run #26)', { skip }, async () => {
  for (const lang of ['he', 'en']) for (const after of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, timezoneId: 'Asia/Jerusalem' });
    const { page, errors } = await openApp(browser, cur.url, { context: ctx, native: new FakeNative(), lang, prog: 4 });
    await ev(page, () => { switchProgram(S, 4); persist(); render(); });
    if (after) await log(page, 0);
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => { const b = document.querySelector('.screen .hero .btn.primary'); const q = b.getBoundingClientRect(); const bar = document.querySelector('.tabbar').getBoundingClientRect();
      return { center: q.top + q.height / 2, bottom: q.bottom, barTop: bar.top, coach: !!document.querySelector('.tcoach') }; });
    assert.ok(r.coach, 'the coach card is on Today');
    /* in the iPhone app the tab bar is 34 px taller (home indicator safe area) than in this browser */
    assert.ok(r.bottom <= r.barTop - 34, `${lang}${after ? ' after a workout' : ''}: Start bottom ${Math.round(r.bottom)} must clear the app's tab bar at ${Math.round(r.barTop - 34)}`);
    assert.deepEqual(errors, []); await ctx.close();
  }
});
