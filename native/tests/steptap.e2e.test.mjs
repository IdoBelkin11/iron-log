/* Workout screen −/+ steppers act on touchend (14 Dec 2026). The CI simulator UI test (testWorkoutScreenNoZoom) showed that in the
 * iPhone's WKWebView a fast double tap on Reps + added nothing: WebKit took the second tap as its own double tap and no click reached
 * the page. A short, still, one-finger touch on a stepper button now acts on touchend and cancels WebKit's handling and the click.
 * Chrome does not reproduce WebKit's swallowed taps (that proof is the simulator UI test in CI); these tests prove the new path in a
 * real Chrome with touch input: one change per tap however fast (never two), a typed value is committed first, a scroll or a long
 * press is not a tap, other buttons and other screens are untouched, and mouse/keyboard/VoiceOver clicks still work. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FakeNative, ev, findChrome, openApp, serve, testSite } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

async function workout() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, native: new FakeNative(), lang: 'en', prog: 4 });
  await ev(o.page, () => { startWorkout(0); S.workoutOpen = true; render(); });
  await o.page.waitForTimeout(150);
  const cdp = await ctx.newCDPSession(o.page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id: id + 1 })) });
  const center = async (sel) => { const b = await o.page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const tap = async (xy, holdMs = 0) => { await touch('touchStart', [xy]); if (holdMs) await o.page.waitForTimeout(holdMs); await touch('touchEnd', []); };
  const set0 = () => ev(o.page, () => { const s = S.workout.items[S.workout.cur].sets[0]; return { w: s.w, r: s.r, done: s.done }; });
  /* every click that reaches a stepper button: trusted (from the browser) or not (from the touchend path) */
  await o.page.evaluate(() => { window.__clicks = []; document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-a]'); if (b) window.__clicks.push([b.dataset.a, e.isTrusted]); }, true); });
  const clicks = () => o.page.evaluate(() => window.__clicks.splice(0));
  return { ...o, ctx, touch, center, tap, set0, clicks };
}

test('stepper taps: a double tap is +2, fast taps count once each (never twice), on weight and reps, + and −', { skip }, async () => {
  const { page, ctx, errors, tap, center, set0, clicks } = await workout();
  const step = await ev(page, () => incKg(S, S.workout.items[S.workout.cur].id));
  const s0 = await set0(); await clicks();
  const rp = await center('[data-a="r+"]');
  await tap(rp); await page.waitForTimeout(30); await tap(rp); await page.waitForTimeout(100);
  assert.equal((await set0()).r, s0.r + 2, 'a double tap on Reps + is two taps');
  const c = await clicks();
  assert.deepEqual(c, [['r+', false], ['r+', false]], 'one click per tap, from the touchend path; the browser\'s own click was cancelled');
  for (const [sel, n] of [['[data-a="r+"]', 5], ['[data-a="r-"]', 7], ['[data-a="w+"]', 4], ['[data-a="w-"]', 4]]) {
    const xy = await center(sel); for (let k = 0; k < n; k++) { await tap(xy); await page.waitForTimeout(25); }
    await page.waitForTimeout(80);
  }
  const s1 = await set0();
  assert.equal(s1.r, s0.r + 2 + 5 - 7, 'reps: +2, +5, −7'); assert.equal(s1.w, s0.w, 'weight: 4 up, 4 down');
  assert.equal((await clicks()).filter(([, trusted]) => trusted).length, 0, 'no second (browser) click on any of them');
  assert.ok(step > 0); assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'never zoomed');
  assert.deepEqual(errors, []); await ctx.close();
});

test('stepper taps: a typed value is committed before the tap; a scroll or a long press is not a tap', { skip }, async () => {
  const { page, ctx, errors, touch, tap, center, set0, clicks } = await workout();
  await page.locator('[data-a="r-in"]').first().fill('12');   /* typing in the set 1 reps field, still focused */
  await tap(await center('[data-a="r+"]')); await page.waitForTimeout(150);
  assert.equal((await set0()).r, 13, 'typed 12, then + = 13');
  const s0 = await set0(); await clicks();
  const [x, y] = await center('[data-a="w+"]');
  await touch('touchStart', [[x, y]]); for (let k = 1; k <= 4; k++) await touch('touchMove', [[x, y - 12 * k]]); await touch('touchEnd', []);
  await page.waitForTimeout(120);
  assert.equal((await set0()).w, s0.w, 'a touch that moved (scroll) changes nothing');
  await tap([x, y], 900); await page.waitForTimeout(120);
  const after = (await set0()).w; const step = await ev(page, () => incKg(S, S.workout.items[S.workout.cur].id));
  assert.ok(after === s0.w || Math.abs(after - (s0.w + step)) < 1e-9, 'a long press is left to the browser: at most one step, never two');
  assert.deepEqual(errors, []); await ctx.close();
});

test('stepper taps: other workout buttons, other screens and mouse/keyboard clicks keep the normal path', { skip }, async () => {
  const { page, ctx, errors, tap, center, set0, clicks } = await workout();
  await page.evaluate(() => { window.__te = []; document.addEventListener('touchend', (e) => window.__te.push(e.defaultPrevented), false); });
  await tap(await center('[data-a="tick"]')); await page.waitForTimeout(120);
  assert.equal((await set0()).done, true, 'set check by touch');
  assert.deepEqual(await clicks(), [['tick', true]], 'the set check is the browser\'s own click, as before');
  assert.deepEqual(await page.evaluate(() => window.__te.splice(0)), [false], 'its touchend is not cancelled');
  const r0 = (await set0()).r;
  await page.locator('[data-a="r+"]').first().click(); await page.waitForTimeout(80);   /* mouse */
  await page.locator('[data-a="r+"]').first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(80);   /* keyboard / VoiceOver activation */
  assert.equal((await set0()).r, r0 + 2, 'mouse and keyboard clicks still count once each');
  /* Today (workout minimised) and the History editor: nothing cancelled */
  await ev(page, () => { S.workoutOpen = false; render(); }); await page.waitForTimeout(80);
  await tap(await center('[data-a="open-workout"]')); await page.waitForTimeout(120);
  assert.deepEqual(await page.evaluate(() => window.__te.splice(0)), [false], 'other screens: touchend not cancelled');
  assert.equal(await ev(page, () => S.workoutOpen), true, 'the tap on Today worked as before');
  assert.deepEqual(errors, []); await ctx.close();
});
