/* Port of production 75a0dfd (tests/e2e/zoom-and-rotation.e2e.test.mjs) to the iPhone app: the same two fixes, end to end in a real
 * Chrome on the iPhone-app code path (FakeNative bound as window.Capacitor), iPhone-sized, touch, Israel time:
 *  1. Workout screen: no double-tap or pinch zoom; quick taps on −/+, set checks and timer buttons always count; scrolling and the
 *     3D demonstration keep working; other screens zoom as before.
 *  2. Continuous rotation: Upper and Lower alternate after every completed workout and each body part alternates A/B on its own
 *     (Upper A → Lower A → Upper B → Lower B → …), never reset by a new week, 4/4, missed or rest days; History is never changed;
 *     the weekly 4/4 tracker, the training block and reminders stay separate.
 * "old" = the iPhone app before this change (2fd6114, IPA 1.0 (15)). What Chrome cannot show: WKWebView's own double-tap and pinch
 * gestures on a real iPhone. These tests check what the page controls; the gesture itself is for the phone (and the simulator job). */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { FakeNative, PUBLIC, REPO, ev, findChrome, openApp as openNative, serve, testSites, tick } from './helpers.mjs';

const IOS_PREV = process.env.IOS_PREV || '2fd6114c2637bffa2d33a2bacf1eae624ae7e8a2';
const previousIndexHtml = () => {
  try { return execFileSync('git', ['-C', REPO, 'show', `${IOS_PREV}:public/index.html`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error(`Previous iPhone build ${IOS_PREV} is not in this clone. Run: git fetch --depth=2 origin ios-live-activity`); }
};
const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);   /* Israel, winter time */
/* the production test's openApp, on the iPhone-app path: onboarded, English, 4-day program; fresh = a new user (program chosen) */
async function openApp(ctx, url, { time, fresh = true } = {}) {
  const o = await openNative(browser, url, { context: ctx, time, native: new FakeNative(), lang: 'en', prog: 4 });
  if (fresh) await ev(o.page, () => { if (!S.history.length) { switchProgram(S, 4); persist(); } });
  return o;
}

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, site;
before(async () => {
  if (skip) return;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  site = await serve(testSites({ new: readFileSync(join(PUBLIC, 'index.html'), 'utf8'), old: previousIndexHtml() }));   /* one origin: shared storage */
});
after(async () => { if (browser) await browser.close(); if (site) await site.close(); });

const phone = (o = {}) => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, timezoneId: 'Asia/Jerusalem', ...o });
const N = ['Upper A', 'Lower A', 'Upper B', 'Lower B'];

/* ================= 1. workout screen: no zoom ================= */

async function workoutPage(build, o = {}) {
  const ctx = await phone();
  const { page, errors } = await openApp(ctx, site.url + build + '/', o);
  await ev(page, () => { startWorkout(0); S.workoutOpen = true; render(); });
  await page.waitForTimeout(150);
  const cdp = await ctx.newCDPSession(page);
  const tapAt = async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  const center = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  return { ctx, page, errors, cdp, tapAt, center };
}
test('workout screen: every control (−/+ weight and reps, set checks, timer buttons, inputs) has no double-tap or pinch zoom; the previous iPhone build had none of this', { skip }, async () => {
  for (const build of ['new', 'old']) {
    const { ctx, page, tapAt, center } = await workoutPage(build);
    await tapAt(...await center('[data-a="tick"]'));   /* first set done → rest timer with −15/+15/skip */
    await page.waitForTimeout(100);
    const sels = ['[data-a="w-"]', '[data-a="w+"]', '[data-a="r-"]', '[data-a="r+"]', '[data-a="tick"]', '[data-a="rest-adj"]', '[data-a="rest-skip"]', '.stepper input', '.wk-body', '.wk', '[data-a="close-workout"]', '.wk-nav button'];
    const vals = await page.evaluate((sels) => sels.map((s) => { const els = [...document.querySelectorAll(s)]; return [s, els.length, [...new Set(els.map((e) => getComputedStyle(e).touchAction))]]; }), sels);
    for (const [s, n, ta] of vals) {
      assert.ok(n > 0, `${build}: ${s} is on the workout screen`);
      if (build === 'new') assert.deepEqual(ta, ['manipulation'], `${s}: no double-tap zoom, fast separate taps (pinch: cancelled in JS, next test)`);
      else assert.deepEqual(ta, ['auto'], `previous iPhone build: ${s} allowed double-tap and pinch zoom`);
    }
    assert.equal(await page.evaluate(() => document.body.classList.contains('wk-open')), build === 'new');
    await ctx.close();
  }
});

test('quick taps: 12 fast taps on +, then − (weight and reps), set checks and ±15 s all register, one change per tap', { skip }, async () => {
  const { ctx, page, errors, tapAt, center } = await workoutPage('new');
  const set0 = () => ev(page, () => { const s = S.workout.items[S.workout.cur].sets[0]; return { w: s.w, r: s.r, done: s.done }; });
  const step = await ev(page, () => incKg(S, S.workout.items[S.workout.cur].id));
  assert.ok(step > 0, 'weight step set for the first exercise');
  const s0 = await set0();
  const rapid = async (sel, n) => { const xy = await center(sel); for (let k = 0; k < n; k++) { await tapAt(...xy); await page.waitForTimeout(60); } await page.waitForTimeout(100); };
  await rapid('[data-a="w+"]', 12); assert.equal((await set0()).w, +(s0.w + 12 * step).toFixed(4), '12 taps on + weight = 12 steps');
  await rapid('[data-a="w-"]', 12); assert.equal((await set0()).w, s0.w, '12 taps on − weight = back where it was');
  await rapid('[data-a="r+"]', 9); assert.equal((await set0()).r, s0.r + 9, '9 taps on + reps');
  await rapid('[data-a="r-"]', 9); assert.equal((await set0()).r, s0.r, '9 taps on − reps');
  await rapid('[data-a="tick"]', 1); assert.equal((await set0()).done, true, 'set check');
  const rest0 = await ev(page, () => S.workout.rest && S.workout.rest.total);
  assert.ok(rest0 > 0, 'rest timer running');
  await rapid('[data-a="rest-adj"][data-v="15"]', 6); assert.equal(await ev(page, () => S.workout.rest.total), rest0 + 90, '6 taps on +15 s');
  await rapid('[data-a="rest-adj"][data-v="-15"]', 6); assert.equal(await ev(page, () => S.workout.rest.total), Math.max(15, rest0), '6 taps on −15 s');
  assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'the page never zoomed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('two-finger touches and WebKit gesture events are cancelled on the workout screen only; other screens keep zoom; scrolling still works', { skip }, async () => {
  const { ctx, page, cdp, center } = await workoutPage('new');
  await page.evaluate(() => { window.__tm = []; window.__ge = []; window.addEventListener('touchmove', (e) => { if (e.touches.length > 1) window.__tm.push(e.defaultPrevented); }, { passive: true }); });
  const twoFinger = async ([x, y]) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 20, y, id: 1 }, { x: x + 20, y, id: 2 }] });
    for (let k = 1; k <= 5; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 20 - 8 * k, y, id: 1 }, { x: x + 20 + 8 * k, y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(50);
  };
  const gesture = (sel) => page.evaluate((sel) => ['gesturestart', 'gesturechange', 'gestureend'].map((n) => { const e = new Event(n, { bubbles: true, cancelable: true }); document.querySelector(sel).dispatchEvent(e); return e.defaultPrevented; }), sel);
  await twoFinger(await center('[data-a="w+"]'));
  let tm = await page.evaluate(() => window.__tm.splice(0));
  assert.ok(tm.length >= 3 && tm.every(Boolean), 'workout screen: every two-finger move cancelled (no page pinch)');
  assert.deepEqual(await gesture('[data-a="w+"]'), [true, true, true], 'workout screen: WebKit gesture events cancelled');
  /* scrolling: one finger still scrolls the workout */
  const scrolled = await page.evaluate(() => { const b = document.querySelector('.wk-body'); b.scrollTop = 0; return b.scrollHeight > b.clientHeight; });
  if (scrolled) {
    const [x] = await center('.wk-col');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 700, id: 1 }] });
    for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 700 - 40 * k, id: 1 }] }); await page.waitForTimeout(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => document.querySelector('.wk-body').scrollTop) > 50, 'vertical scrolling still works on the workout screen');
  }
  /* minimised workout (Today) and no workout: nothing cancelled, touch-action auto */
  for (const setup of [() => { S.workoutOpen = false; render(); }, () => { S.workout = null; S.workoutOpen = false; S.tab = 'today'; render(); }]) {
    await ev(page, setup); await page.waitForTimeout(100);
    await twoFinger([195, 400]);
    tm = await page.evaluate(() => window.__tm.splice(0));
    assert.ok(tm.length >= 3 && tm.every((v) => v === false), 'other screens: two-finger moves are left to the browser (zoom allowed)');
    assert.deepEqual(await gesture('main'), [false, false, false]);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('main .btn, main button')).touchAction), 'auto');
    assert.equal(await page.evaluate(() => document.body.classList.contains('wk-open')), false);
  }
  /* the summary after a workout is not the workout screen */
  await ev(page, () => { startWorkout(0); S.workout.items.forEach((it) => it.sets.forEach((s) => { if (!(s.w > 0)) s.w = 20; s.done = true; })); finishWorkout(); render(); });
  assert.equal(await page.evaluate(() => document.body.classList.contains('wk-open')), false, 'summary: zoom guards off');
  await ctx.close();
});

async function open3D(where) {
  const ctx = await phone();
  const { page, errors } = await openApp(ctx, site.url + 'new/', { time: at('2026-11-29', '10:00') });
  if (where === 'workout') await ev(page, () => { startWorkout(0); S.workoutOpen = true; S.workout.cur = 1; S.cueOpen = true; render(); });
  else await ev(page, () => { const id = PROGRAMS[4].sessions[0].items[1].ex; S.sheet = { kind: 'cue', v: slotExercise(S, id).id || id }; render(); });
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) { await tick(page, 100); ready = await ev(page, () => !!(D3.R && D3.stage && D3.R.canvas.isConnected && D3.id)); }
  assert.ok(ready, `3D demonstration running (${where})`);
  await tick(page, 800);
  const box = await page.locator('.d3-canvas').boundingBox();
  const cdp = await ctx.newCDPSession(page);
  const touch = async (type, pts) => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }); await tick(page, 16); };
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const cam = () => ev(page, () => ({ zoom: D3.dist / D3.fit, az: D3.az }));
  return { ctx, page, errors, touch, cam, cx, cy };
}
test('3D demonstration: pinch still zooms the model and one finger still rotates it — on the workout screen and elsewhere', { skip }, async () => {
  for (const where of ['workout', 'sheet']) {
    const { ctx, page, errors, touch, cam, cx, cy } = await open3D(where);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.d3-canvas')).touchAction), 'none', 'the canvas keeps its own touch handling');
    const c0 = await cam();
    await touch('touchStart', [[cx - 20, cy], [cx + 20, cy]]);
    for (let k = 1; k <= 8; k++) await touch('touchMove', [[cx - 20 - 7 * k, cy], [cx + 20 + 7 * k, cy]]);
    await touch('touchEnd', []);
    const c1 = await cam(); assert.ok(c1.zoom < c0.zoom * 0.7, `${where}: pinch zooms the model in (${c0.zoom.toFixed(2)} → ${c1.zoom.toFixed(2)})`);
    await touch('touchStart', [[cx, cy]]);
    for (let k = 1; k <= 8; k++) await touch('touchMove', [[cx + 12 * k, cy]]);
    await touch('touchEnd', []); await tick(page, 300);
    const c2 = await cam(); assert.ok(Math.abs(c2.az - c1.az) > 0.2, `${where}: one finger rotates the model`);
    assert.equal(await page.evaluate(() => visualViewport.scale), 1);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

/* ================= 2. continuous rotation ================= */

const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
/* one whole session through the app's own start and finish code; every set done */
const log = (page, si) => ev(page, (si) => {
  startWorkout(si); S.workout.items.forEach((it) => { if (!it.id) return; it.sets.forEach((s) => { if (!(s.w > 0)) s.w = 20; s.done = true; }); });
  finishWorkout(); const sm = S.summary; S.summary = null; S.sheet = null; S.tab = 'today'; S.workoutOpen = false; render();
  return { next: sm.next.en, weekDone: !!sm.weekDone };
}, si);
const plan = (page) => ev(page, () => { const p = nextPlan(); return { name: PROGRAMS[S.prog].sessions[p.si].en, weekDone: !!p.weekDone, rest: !!p.rest, day: p.day, today: p.today }; });
const tracker = (page) => ev(page, () => { const w = wtStatus(wtKey(Date.now()), S.prog); return `${w.done}/${w.n}`; });
const block = (page) => ev(page, () => ({ week: S.week, blockId: S.blockId, blockWk: S.blockWk || null }));
const records = (page) => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().filter((k) => !/state|draft|meta/i.test(k)).map((k) => [k, localStorage.getItem(k)])));
async function app(t = at('2026-12-02', '10:00')) { const ctx = await phone({ hasTouch: false, isMobile: false }); const o = await openApp(ctx, site.url + 'new/', { time: t }); return { ...o, ctx }; }
const doSeq = async (page, steps) => { for (const [d, si, hm] of steps) { await goTo(page, at(d, hm)); await log(page, typeof si === 'number' ? si : N.indexOf(si)); } };

test('rotation never resets on Sunday: Wed–Fri Upper A, Lower A, Upper B → Saturday and Sunday are both Lower B, then Upper A', { skip }, async () => {
  const { page, ctx, errors } = await app();
  assert.equal((await plan(page)).name, 'Upper A', 'no history: the first session');
  await doSeq(page, [['2026-12-02', 'Upper A'], ['2026-12-03', 'Lower A'], ['2026-12-04', 'Upper B']]);
  await goTo(page, at('2026-12-05', '10:00')); assert.equal((await plan(page)).name, 'Lower B', 'Saturday');
  await goTo(page, at('2026-12-06', '10:00')); const sun = await plan(page);
  assert.equal(sun.name, 'Lower B', 'Sunday (a new week) keeps the rotation: not Upper A'); assert.equal(await tracker(page), '0/4', 'the weekly tracker did reset');
  assert.equal((await log(page, 3)).next, 'Upper A');
  const seq = []; for (const d of ['2026-12-07', '2026-12-09', '2026-12-10', '2026-12-12', '2026-12-13', '2026-12-15']) { await goTo(page, at(d)); const p = await plan(page); seq.push(p.name); await log(page, N.indexOf(p.name)); }
  assert.deepEqual(seq, ['Upper A', 'Lower A', 'Upper B', 'Lower B', 'Upper A', 'Lower A'], 'continues indefinitely across weeks');
  assert.deepEqual(errors, []); await ctx.close();
});

test('missed days, rest days and long breaks never move the rotation', { skip }, async () => {
  const { page, ctx } = await app();
  await doSeq(page, [['2026-12-02', 'Upper A'], ['2026-12-03', 'Lower A']]);
  for (const d of ['2026-12-04', '2026-12-06', '2026-12-09', '2026-12-20', '2027-01-10']) { await goTo(page, at(d, '10:00')); assert.equal((await plan(page)).name, 'Upper B', `still Upper B on ${d}`); }
  await ctx.close();
});

test('A/B alternate independently for Upper and Lower; the two examples: after Upper B (last Lower = Lower B) → Lower A; after Lower B → Upper A', { skip }, async () => {
  /* [history, expected next] — every history ends at least a day before "today" */
  const cases = [
    [['Upper A', 'Lower A', 'Upper B', 'Lower B', 'Upper A', 'Lower A', 'Upper B'], 'Lower B', 'the plain sequence after Upper B'],
    [['Upper A', 'Lower A', 'Upper B', 'Lower B', 'Upper B'], 'Lower A', 'example 1: last Upper B, last Lower was Lower B'],
    [['Upper A', 'Lower A', 'Upper B', 'Lower B'], 'Upper A', 'example 2: last Lower B'],
    [['Upper A', 'Lower B'], 'Upper B', 'a chosen Lower B: Upper alternates from Upper A'],
    [['Upper A', 'Lower B', 'Upper B'], 'Lower A', '…and Lower alternates from Lower B'],
    [['Upper A', 'Upper A'], 'Lower A', 'a repeat of the session just done changes nothing'],
    [['Lower A'], 'Upper A', 'only a Lower so far: Upper, starting with A'],
    [['Upper B'], 'Lower A', 'only an Upper so far: Lower, starting with A'],
  ];
  const days = ['2026-11-01', '2026-11-03', '2026-11-05', '2026-11-08', '2026-11-10', '2026-11-12', '2026-11-15'];
  for (const [hist, want, why] of cases) {
    const { page, ctx } = await app(at('2026-10-30', '10:00'));
    await doSeq(page, hist.map((n, i) => [days[i], n]));
    await goTo(page, at('2026-11-20', '10:00'));
    assert.equal((await plan(page)).name, want, why);
    await ctx.close();
  }
});

test('weekly 4/4 is separate: completing it changes neither the rotation nor anything on Sunday; the block still advances once per 4/4 week; reminders stop until Sunday', { skip }, async () => {
  const { page, ctx, errors } = await app(at('2026-12-03', '10:00'));
  await doSeq(page, [['2026-12-03', 'Upper A']]);   /* Thursday, week of 29 Nov: 1/4 */
  const b0 = await block(page);
  /* week of 6 Dec, starting mid-rotation: Lower A, Upper B, Lower B, Upper A = the four distinct sessions → 4/4 */
  await doSeq(page, [['2026-12-06', 'Lower A'], ['2026-12-07', 'Upper B'], ['2026-12-08', 'Lower B']]);
  assert.equal(await tracker(page), '3/4'); assert.deepEqual(await block(page), b0, '3/4: block unchanged');
  await goTo(page, at('2026-12-09')); assert.equal((await plan(page)).name, 'Upper A');
  const s = await log(page, 0);
  assert.equal(s.next, 'Lower A', 'after 4/4 the next is still the rotation (Lower A), not a reset to Upper A'); assert.ok(s.weekDone);
  assert.equal(await tracker(page), '4/4'); assert.equal((await block(page)).week, b0.week + 1, 'the 4/4 week moves the block once');
  await goTo(page, at('2026-12-10', '10:00'));
  const wd = await plan(page); assert.ok(wd.weekDone); assert.equal(wd.name, 'Lower A');
  assert.match(await page.locator('[data-k="weekdone"] [data-a="start"]').textContent(), /Train anyway: Lower A/);
  assert.match(await page.locator('[data-k="weekdone-next"]').textContent(), /Lower A/);
  const sched = await ev(page, () => pushSchedule().map((x) => x.n));   /* Thu…Wed */
  assert.deepEqual(sched.slice(0, 3), [false, false, false], 'no reminders Thu–Sat after 4/4'); assert.equal(sched[3], true, 'reminder again on Sunday');
  await goTo(page, at('2026-12-13', '10:00'));
  const sun = await plan(page); assert.equal(sun.name, 'Lower A', 'Sunday: the rotation, not Upper A'); assert.equal(sun.weekDone, false); assert.equal(await tracker(page), '0/4');
  /* an extra after 4/4 is a completed workout: it is saved, follows the alternation, and never touches 4/4 or the block */
  const { page: p2, ctx: c2 } = await app(at('2026-12-06', '10:00'));
  await doSeq(p2, [['2026-12-06', 'Upper A'], ['2026-12-07', 'Lower A'], ['2026-12-08', 'Upper B'], ['2026-12-09', 'Lower B']]);
  const bw = await block(p2);
  await goTo(p2, at('2026-12-11')); await log(p2, 0);   /* extra Upper A on Friday */
  assert.equal(await tracker(p2), '4/4'); assert.deepEqual(await block(p2), bw, 'the extra does not move the block');
  assert.equal(await ev(p2, () => S.history.length), 5);
  await goTo(p2, at('2026-12-13', '10:00')); assert.equal((await plan(p2)).name, 'Lower A', 'after the extra Upper A: Lower A');
  /* an extra repeat of the session just done (Lower A again) changes nothing */
  await log(p2, 1); await goTo(p2, at('2026-12-14', '10:00')); assert.equal((await plan(p2)).name, 'Upper B');
  await goTo(p2, at('2026-12-14', '20:00')); await log(p2, 1); await goTo(p2, at('2026-12-16', '10:00')); assert.equal((await plan(p2)).name, 'Upper B', 'repeat of Lower A: still Upper B');
  assert.deepEqual(errors, []); await ctx.close(); await c2.close();
});

test('tracker checks count as completed workouts in the rotation, the same as before for the weekly target', { skip }, async () => {
  const { page, ctx } = await app();
  await doSeq(page, [['2026-12-02', 'Upper A']]);
  await goTo(page, at('2026-12-03', '20:00'));
  await page.locator('[data-k="weekly"] [data-a="wt-tick"]').nth(1).click(); await tick(page, 60);   /* Lower A checked by hand */
  assert.equal(await tracker(page), '2/4');
  await goTo(page, at('2026-12-04', '10:00')); assert.equal((await plan(page)).name, 'Upper B');
  await ctx.close();
});

test('existing history from the previous iPhone build (1.0 (15)): never changed; the next workout comes from it (that build reset to Upper A on Sunday)', { skip }, async () => {
  const ctx = await phone({ hasTouch: false, isMobile: false });
  /* history logged with the previous iPhone build (2fd6114 = IPA 1.0 (15)) */
  const { page: old } = await openApp(ctx, site.url + 'old/', { time: at('2026-11-25', '10:00') });
  await doSeq(old, [['2026-11-25', 'Upper A'], ['2026-11-26', 'Lower A'], ['2026-11-27', 'Upper B'], ['2026-11-28', 'Lower B'], ['2026-11-29', 'Upper A'], ['2026-11-30', 'Lower A'], ['2026-12-02', 'Upper B']]);
  await goTo(old, at('2026-12-06', '10:00'));
  assert.equal((await plan(old)).name, 'Upper A', 'previous iPhone build: Sunday reset to Upper A');
  const before = await records(old); const n0 = await ev(old, () => S.history.length);
  await old.close();
  /* the same storage opened by this release */
  const { page, errors } = await openApp(ctx, site.url + 'new/', { time: at('2026-12-06', '10:00'), fresh: false });
  assert.equal(await ev(page, () => S.history.length), n0);
  assert.equal((await plan(page)).name, 'Lower B', 'this release: continues the rotation (after Upper B, last Lower A → Lower B)');
  await ev(page, () => { for (let i = 0; i < 5; i++) { nextPlan(); pushSchedule(); } render(); });
  await tick(page, 2000);
  assert.equal(await records(page), before, 'every saved workout record is byte-for-byte unchanged');
  assert.equal(await ev(page, () => S.prog), 4); assert.equal(await ev(page, () => S.progAt === undefined), true, 'no program switch recorded: all history counts');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('program switch: the new program starts at its first session (as the switch dialog says), and switching back starts again', { skip }, async () => {
  const { page, ctx } = await app();
  await doSeq(page, [['2026-12-02', 'Upper A'], ['2026-12-03', 'Lower A']]);
  await goTo(page, at('2026-12-05', '10:00'));
  await ev(page, () => { switchProgram(S, 3); persist(); }); assert.equal((await plan(page)).name, 'Full Body A');
  await ev(page, () => { switchProgram(S, 4); persist(); }); assert.equal((await plan(page)).name, 'Upper A');
  await ctx.close();
});
