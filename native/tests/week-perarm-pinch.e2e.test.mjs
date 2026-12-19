/* Weekly target (4 a week), High Row per arm, and pinch-to-zoom on the 3D demonstrations: end to end in a real Chrome, in the
 * iPhone-app code path (FakeNative bound as window.Capacitor), on Israel time.
 * What these tests cannot show: how WKWebView on a real iPhone routes a two-finger touch. The pinch tests prove that the page
 * zooms from touch events alone, cancels their default action (which is what keeps WebKit's own pinch gesture away) and keeps
 * zooming when the pointer events are cancelled mid-gesture (what WebKit does when it takes a gesture over). The real gesture
 * still has to be tried on the phone. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FakeNative, click, committedIndexHtml, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur, head;
/* The previous code for "nothing else changed" comparisons: the v9.4 release (WEB_BASELINE, fetched by CI). Its 3D pinch handling,
   High Row definition and progression are identical to the iPhone app before these changes (fb71563). A fixed commit, never HEAD. */

before(async () => {
  if (skip) return;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  cur = await serve(testSite());
  head = await serve(testSite(committedIndexHtml()));
});
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); if (head) await head.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);   /* Israel, winter time */
const context = (o = {}) => browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem', ...o });
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
/* a whole session through the app's own start and finish code (every set done; optional weights and reps per exercise) */
const logSession = (page, si, set = {}) => ev(page, ({ si, set }) => {
  startWorkout(si);
  S.workout.items.forEach((it) => { if (!it.id) return; const o = set[it.id] || {}; it.sets.forEach((s) => { if (o.w != null) s.w = o.w; else if (!(s.w > 0)) s.w = 20; if (o.r != null) s.r = o.r; s.done = true; }); });
  finishWorkout(); render(); return { summary: S.summary && { weekDone: S.summary.weekDone, nextDay: S.summary.nextDay, today: S.summary.today, next: S.summary.next.en } };
}, { si, set });
const plan = (page) => ev(page, () => { const p = nextPlan(); return { si: p.si, name: PROGRAMS[S.prog].sessions[p.si].en, weekDone: p.weekDone || null, rest: p.rest, day: p.day, today: p.today, tomorrow: p.tomorrow }; });
const backHome = async (page) => { await ev(page, () => { S.summary = null; S.tab = 'today'; S.workoutOpen = false; render(); }); await tick(page, 60); };
const text = (page, sel) => page.locator(sel).first().textContent();
const sunday = (page) => ev(page, () => dayNo(Date.parse('2026-12-06T12:00:00+02:00')));

/* ---------- weekly target ---------- */

test('four sessions Sunday–Wednesday: 4/4, nothing more offered this week, next workout Upper A on Sunday', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-29', '10:00'), native: n, lang: 'en', prog: 4 });
  const days = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'];
  const order = ['Upper A', 'Lower A', 'Upper B', 'Lower B'];
  let last;
  for (let i = 0; i < 4; i++) {
    await goTo(page, at(days[i], '18:00'));
    const p = await plan(page); assert.equal(p.name, order[i], `${days[i]}: ${order[i]} is due`); assert.equal(p.weekDone, null);
    last = await logSession(page, p.si);
  }
  /* the summary after the 4th workout */
  assert.deepEqual(last.summary.weekDone, { done: 4, n: 4 });
  assert.equal(last.summary.nextDay, await sunday(page), 'next workout day = Sunday 6 Dec');
  assert.equal(last.summary.next, 'Upper A');
  assert.match(await text(page, '[data-k="dayend-week"]'), /Weekly target complete · 4\/4/);
  assert.match(await text(page, '[data-k="dayend-next"]'), /Sunday/);
  await backHome(page);
  /* Today on Wednesday evening and Thursday to Saturday: the week-complete card, never a next-workout card */
  for (const [d, hm] of [['2026-12-02', '21:00'], ['2026-12-03', '09:00'], ['2026-12-04', '18:30'], ['2026-12-05', '20:00']]) {
    await goTo(page, at(d, hm)); await ev(page, () => render()); await tick(page, 60);
    const p = await plan(page);
    assert.deepEqual(p.weekDone, { done: 4, n: 4 }, `${d}: week done`);
    assert.equal(p.name, 'Upper A'); assert.equal(p.day, await sunday(page)); assert.equal(p.tomorrow, false);
    assert.equal(await page.locator('[data-k="weekdone"]').count(), 1, `${d}: week-complete card`);
    assert.equal(await page.locator('section.next.hero:not(.weekdone)').count(), 0, `${d}: no next-workout card`);
    assert.match(await text(page, '[data-k="weekdone-count"]'), /4\/4/);
    assert.match(await text(page, '[data-k="weekdone-next"]'), d === '2026-12-05' ? /Upper A · Tomorrow/ : /Upper A · Sunday/);
    assert.equal(await page.locator('[data-k="motive"][data-kind="go"]').count(), 0, 'no "go train" line');
    assert.match(await page.locator('.wtrack .wt-count').textContent(), /4\s*\/\s*4/);
  }
  /* reminders: from Wednesday on, no training day until Sunday */
  const sched = await ev(page, () => pushSchedule(Date.parse('2026-12-02T21:00:00+02:00')));
  assert.deepEqual(sched.slice(0, 5).map((x) => [x.d, x.n]), [['2026-12-02', false], ['2026-12-03', false], ['2026-12-04', false], ['2026-12-05', false], ['2026-12-06', true]]);
  /* a new week: Sunday morning, app brought back to the foreground without a restart → Upper A is today's workout */
  await goTo(page, at('2026-12-06', '08:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await tick(page, 60);
  const p = await plan(page); assert.equal(p.name, 'Upper A'); assert.equal(p.weekDone, null); assert.equal(p.tomorrow, false);
  assert.equal(await page.locator('[data-k="weekdone"]').count(), 0, 'redrawn for the new day');
  assert.equal(await page.locator('section.next.hero h2').textContent(), 'Upper A');
  assert.match(await page.locator('.wtrack .wt-count').textContent(), /0\s*\/\s*4/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the same after an app restart, and in Hebrew', { skip }, async () => {
  const ctx = await context(); const n = new FakeNative();
  const a = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-29', '10:00'), native: n, lang: 'he', prog: 4 });
  for (const [i, d] of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'].entries()) { await goTo(a.page, at(d)); await logSession(a.page, i); }
  await a.page.close();
  /* relaunch on Friday: same context = same stored data */
  const b = await openApp(browser, cur.url, { context: ctx, time: at('2026-12-04', '12:00'), native: n, lang: 'he', prog: 4, onboard: false });
  await b.page.locator('[data-k="weekdone"]').waitFor();
  assert.match(await text(b.page, '[data-k="weekdone"] h2'), /היעד השבועי הושלם/);
  assert.match(await text(b.page, '[data-k="weekdone-next"]'), /עליון A · יום ראשון/);
  assert.match(await text(b.page, '[data-k="weekdone"] [data-a="start"]'), /להתאמן בכל זאת: עליון A/);
  assert.match(await text(b.page, '[data-k="weekdone-rest"]'), /מנוחה עד שהשבוע החדש מתחיל/);
  assert.equal(await b.page.locator('html').getAttribute('dir'), 'rtl');
  assert.deepEqual([...a.errors, ...b.errors], []);
  await ctx.close();
});

test('a normal week (Sun, Mon, Wed, Thu); a week left at 3/4 does not reset the rotation; a target finished on Saturday', { skip }, async () => {
  const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-29', '10:00'), native: new FakeNative(), lang: 'en', prog: 4 });
  /* week 1: Sun, Mon, Wed, Thu → Friday and Saturday closed; Sunday Upper A */
  for (const [i, d] of ['2026-11-29', '2026-11-30', '2026-12-02', '2026-12-03'].entries()) { await goTo(page, at(d)); const p = await plan(page); assert.equal(p.si, i); await logSession(page, i); }
  for (const d of ['2026-12-04', '2026-12-05']) { await goTo(page, at(d, '10:00')); assert.ok((await plan(page)).weekDone, d); }
  /* week 2: only three (Sun, Mon, Wed) → Thursday to Saturday still offer Lower B; Sunday too (the rotation is never reset) */
  for (const [i, d] of ['2026-12-06', '2026-12-07', '2026-12-09'].entries()) { await goTo(page, at(d)); const p = await plan(page); assert.equal(p.si, i, `${d}`); await logSession(page, i); }
  for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) { await goTo(page, at(d, '10:00')); const p = await plan(page); assert.equal(p.name, 'Lower B', d); assert.equal(p.weekDone, null); }
  await goTo(page, at('2026-12-13', '10:00')); assert.equal((await plan(page)).name, 'Lower B', 'a new week keeps the rotation: Lower B, not Upper A');
  /* week 3: Sun, Tue, Thu, Sat → 4/4 on Saturday; the next day is a new week */
  const wk3 = [['2026-12-13', 'Lower B'], ['2026-12-15', 'Upper A'], ['2026-12-17', 'Lower A'], ['2026-12-19', 'Upper B']];
  let last; for (const [d, name] of wk3) { await goTo(page, at(d)); const p = await plan(page); assert.equal(p.name, name, d); last = await logSession(page, p.si); }
  assert.equal(last.summary.weekDone, null, 'Saturday: the target week is over, the plan is for tomorrow');
  const p = await plan(page); assert.equal(p.tomorrow, true); assert.equal(p.name, 'Lower B'); assert.equal(p.weekDone, null);
  assert.match(await text(page, '[data-k="dayend-next"]'), /tomorrow/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('reminders in the iPhone app: none are kept for the rest of a week whose target is reached; Sunday\'s are', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-29', '10:00'), native: n, lang: 'en', prog: 4 });
  await click(page, '[data-a="tab"][data-v="settings"]:visible'); await click(page, '[data-a="push-toggle"]');
  for (let i = 0; i < 6; i++) await tick(page, 400);
  for (const [i, d] of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'].entries()) { await goTo(page, at(d, '17:00')); await logSession(page, i); await backHome(page); for (let k = 0; k < 6; k++) await tick(page, 400); }
  const dates = [...new Set([...n.notif.pending.values()].map((x) => x.date))].sort();
  for (const d of ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) assert.ok(!dates.includes(d), `no reminder on ${d}`);
  assert.ok(dates.includes('2026-12-06'), 'Sunday (new week) keeps its reminders');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* ---------- High Row: per arm ---------- */

test('High Row: weights are labelled per arm where they are entered and reviewed; stored and progressed exactly as before', { skip }, async () => {
  const out = [];
  for (const site of [head, cur]) {
    const ctx = await context();
    const { page, errors } = await openApp(browser, site.url, { context: ctx, time: at('2026-11-29', '10:00'), native: new FakeNative(), lang: 'en', prog: 4 });
    await ev(page, () => { S.machStep.highrow = 2.5; persist(); });
    await goTo(page, at('2026-12-01')); await logSession(page, 2, { highrow: { w: 40, r: 12 } });   /* Upper B: 3 × 12 at 40 kg on one arm */
    await backHome(page);
    await goTo(page, at('2026-12-08', '18:00'));
    await ev(page, () => { startWorkout(2); S.workoutOpen = true; S.workout.cur = S.workout.items.findIndex((x) => x.id === 'highrow'); render(); }); await tick(page, 60);
    const sug = await ev(page, () => { const it = S.workout.items.find((x) => x.id === 'highrow'); return { w: it.sug.w, code: it.sug.code, sets: it.sets.map((s) => s.w) }; });
    const rec = await ev(page, () => S.history.find((r) => r.items.some((i) => i.id === 'highrow')).items.find((i) => i.id === 'highrow').sets.map((s) => [s.w, s.r]));
    const records = await ev(page, () => localStorage.getItem('ironlog.v2.records'));
    const ui = site === cur ? {
      tline: await text(page, '.ex-head .tline'), note: await page.locator('.wk [data-k="perarm"]').count(), head: await text(page, '.colhead'),
      sugg: await text(page, '.hint .sugg b'), aria: await page.locator('[data-a="w-in"]').first().getAttribute('aria-label'),
    } : null;
    if (site === cur) {
      await ev(page, () => { S.cueOpen = true; render(); }); await tick(page, 60);
      ui.info = await text(page, '.exinfo [data-k="perarm"]'); ui.cue = await text(page, '.exinfo .steps');
      await ev(page, () => { const r = S.history.find((x) => x.items.some((i) => i.id === 'highrow')); S.workoutOpen = false; S.tab = 'history'; S.detail = { id: r.id }; render(); }); await tick(page, 60);
      ui.hist = await page.locator('.detail-ex [data-k="perarm"]').count(); ui.histText = await text(page, '.detail-ex [data-k="perarm"]');
      await ev(page, () => { S.detail = null; S.tab = 'program'; S.progOpen = 2; render(); }); await tick(page, 60);
      ui.prog = await page.locator('.prog-ex[data-v="highrow"]').first().textContent();
      ui.other = await ev(page, () => [fmtW(40, 'highrow'), fmtW(40, 'inclmpress'), fmtW(40, 'npulldown')]);
    }
    out.push({ sug, rec, records, ui, errors });
    await ctx.close();
  }
  const [old, now] = out;
  assert.deepEqual(now.rec, [[40, 12], [40, 12], [40, 12]], 'the logged weight is stored as entered (one arm), never doubled');
  assert.deepEqual(now.sug, { w: 42.5, code: 'up', sets: [42.5, 42.5, 42.5] }, 'progression adds one 2.5 kg step to the one-arm weight');
  assert.deepEqual(now.sug, old.sug, 'same suggestion as before the change');
  /* Stored records identical to the previous build. 19 Dec 2026 changed Upper B's prescription (lateral raise 5, rear-delt fly 3, preacher 4,
     overhead extension 4 in place of the pushdown): while the previous build is still the older program, exactly those slots are set aside
     and must have their new set counts; the record itself and every other exercise in it, High Row included, must be byte-identical. */
  const recOf = (s) => Object.values(JSON.parse(s).recs)[0];
  const [ro, rn] = [recOf(old.records), recOf(now.records)];
  const CHANGED = ['mlatraise', 'cablerdf', 'mpreacher', 'vbarpush', 'ohtri'];
  if (JSON.stringify(ro.items.map((i) => [i.id, i.presc])) !== JSON.stringify(rn.items.map((i) => [i.id, i.presc]))) {
    assert.deepEqual(rn.items.filter((i) => CHANGED.includes(i.id)).map((i) => [i.id, i.presc, i.sets.length]), [['mlatraise', 5, 5], ['cablerdf', 3, 3], ['mpreacher', 4, 4], ['ohtri', 4, 4]], 'the 19 Dec slots, at their new set counts');
    const keep = (r) => JSON.stringify({ ...r, items: r.items.filter((i) => !CHANGED.includes(i.id)) });
    assert.equal(keep(rn), keep(ro), 'the record and every unchanged exercise (High Row included) identical to the previous build');
  } else assert.equal(now.records, old.records, 'stored workout records identical to the previous build');
  const u = now.ui;
  assert.match(u.tline, /3×8–12 · per arm/);
  assert.equal(u.note, 1, 'one-line instruction on the exercise screen');
  assert.match(u.head, /Weight \(kg · per arm\)/);
  assert.equal(u.sugg, '42.5 kg per arm');
  assert.match(u.aria, /per arm/);
  assert.match(u.info, /Per arm/); assert.match(u.cue, /one arm/);
  assert.equal(u.hist, 1, 'history detail marks only High Row'); assert.match(u.histText, /kg per arm/);
  assert.match(u.prog, /per arm/);
  assert.deepEqual(u.other, ['40 kg per arm', '40 kg', '40 kg'], 'only High Row is per arm');
  assert.deepEqual([...old.errors, ...now.errors], []);
});

/* ---------- pinch-to-zoom ---------- */

async function open3D(site) {
  const ctx = await context({ hasTouch: true });
  const { page, errors } = await openApp(browser, site.url, { context: ctx, time: at('2026-11-29', '10:00'), native: new FakeNative(), lang: 'en', prog: 4 });
  await ev(page, () => { startWorkout(0); S.workoutOpen = true; S.workout.cur = 1; S.cueOpen = true; render(); });   /* Upper A, weighted pull-up */
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) { await tick(page, 100); ready = await ev(page, () => !!(D3.R && D3.stage && D3.R.canvas.isConnected && D3.id)); }
  assert.ok(ready, '3D demonstration running (WebGL)');
  await tick(page, 800);   /* first framing settles */
  const box = await page.locator('.d3-canvas').boundingBox();
  const cdp = await ctx.newCDPSession(page);
  const touch = async (type, pts) => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }); await tick(page, 16); };
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  /* zoom = distance relative to the framed distance: re-framing (a resize, late web fonts) rescales both and keeps the zoom */
  const cam = () => ev(page, () => ({ dist: D3.dist, zoom: D3.dist / D3.fit, az: D3.az, el: D3.el, fit: D3.fit, tween: !!D3.tween }));
  /* two fingers from ±a to ±b px around the centre, in steps */
  const pinch = async (a, b, mid) => {
    await touch('touchStart', [[cx - a, cy], [cx + a, cy]]);
    for (let k = 1; k <= 8; k++) { const r = a + ((b - a) * k) / 8; await touch('touchMove', [[cx - r, cy], [cx + r, cy]]); if (mid && k === 3) await mid(); }
    await touch('touchEnd', []);
  };
  return { ctx, page, errors, touch, cam, pinch, cx, cy };
}

test('pinch: spreading two fingers zooms in, pinching zooms out; rotation does not move; the page cancels the touch default', { skip }, async () => {
  const { ctx, page, errors, cam, pinch } = await open3D(cur);
  await page.evaluate(() => { window.__tm = []; document.addEventListener('touchmove', (e) => { if (e.touches.length >= 2) window.__tm.push(e.defaultPrevented); }, { passive: true }); });
  const c0 = await cam();
  await pinch(20, 70);
  const c1 = await cam();
  assert.ok(c1.zoom < c0.zoom * 0.75, `spread zooms in (${c0.zoom.toFixed(2)} → ${c1.zoom.toFixed(2)})`);
  assert.ok(Math.abs(c1.az - c0.az) < 0.01 && Math.abs(c1.el - c0.el) < 0.01, 'no rotation during a pinch');
  await pinch(70, 25);
  const c2 = await cam();
  assert.ok(c2.zoom > c1.zoom * 1.6, `pinch zooms out (${c1.zoom.toFixed(2)} → ${c2.zoom.toFixed(2)})`);
  assert.ok(Math.abs(c2.az - c0.az) < 0.01);
  /* limits unchanged: zoom stays within 0.35–2.5 × the framed distance */
  await pinch(10, 150); await pinch(10, 150); const cIn = await cam(); assert.ok(cIn.dist >= cIn.fit * 0.35 - 1e-9 || cIn.dist >= 0.9);
  await pinch(150, 10); await pinch(150, 10); const cOut = await cam(); assert.ok(cOut.dist <= cOut.fit * 2.5 + 1e-9);
  const tm = await page.evaluate(() => window.__tm);
  assert.ok(tm.length > 10 && tm.every(Boolean), 'every two-finger touchmove has its default cancelled (WebKit cannot start its own pinch)');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('pinch keeps zooming when the browser cancels the pointers mid-gesture (what WebKit does) — the previous build stopped', { skip }, async () => {
  const res = [];
  for (const site of [head, cur]) {
    const { ctx, page, cam, pinch } = await open3D(site);
    await page.evaluate(() => { window.__ids = new Set(); document.querySelector('.d3-canvas').addEventListener('pointerdown', (e) => window.__ids.add(e.pointerId), true); });
    const c0 = await cam(); let cMid;
    await pinch(30, 60, async () => {
      /* read the zoom and cancel the pointers in one step, so no queued touch move can land between the two */
      cMid = await ev(page, () => { const z = { dist: D3.dist, zoom: D3.dist / D3.fit }; const cv = document.querySelector('.d3-canvas');
        for (const id of window.__ids) cv.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true })); return z; });
    });
    const c1 = await cam();
    res.push({ before: c0.zoom, mid: cMid.zoom, after: c1.zoom });
    await ctx.close();
  }
  const [old, now] = res;
  assert.ok(old.mid < old.before, 'the previous build zooms in Chrome until the cancel');
  assert.ok(Math.abs(old.after - old.mid) < 1e-6, 'previous build: zoom stops at the cancel (the iPhone symptom)');
  assert.ok(now.after < now.mid * 0.85, `this build: zoom continues after the cancel (${now.mid.toFixed(2)} → ${now.after.toFixed(2)})`);
});

test('one finger still rotates; a pinch never counts as a tap; double-tap still resets; view buttons and the wheel still work', { skip }, async () => {
  const { ctx, page, errors, touch, cam, pinch, cx, cy } = await open3D(cur);
  const home = await ev(page, () => camHome(D3.id));
  const c0 = await cam();
  await touch('touchStart', [[cx, cy]]); for (let k = 1; k <= 6; k++) await touch('touchMove', [[cx + 15 * k, cy + 3 * k]]); await touch('touchEnd', []);
  await tick(page, 1500);
  const c1 = await cam();
  assert.ok(Math.abs(c1.az - c0.az) > 20, `one finger rotates (az ${c0.az.toFixed(1)} → ${c1.az.toFixed(1)})`);
  assert.ok(Math.abs(c1.zoom - c0.zoom) < 1e-9, 'one finger does not zoom');
  /* lifting the fingers of a pinch one at a time: no rotation from the last finger */
  await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]); await touch('touchMove', [[cx - 50, cy], [cx + 50, cy]]);
  const p0 = await cam(); await touch('touchEnd', [[cx - 50, cy]]); await touch('touchMove', [[cx + 40, cy]]); await touch('touchMove', [[cx + 120, cy]]); await touch('touchEnd', []);
  const p1 = await cam(); assert.ok(Math.abs(p1.az - p0.az) < 0.01, 'the finger left after a pinch does not rotate');
  /* two quick two-finger taps: not a double-tap */
  for (let k = 0; k < 2; k++) { await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]); await touch('touchEnd', []); await tick(page, 80); }
  assert.equal((await cam()).tween, false, 'a two-finger tap is not a double-tap reset');
  /* double-tap with one finger resets the view (as before) */
  await pinch(20, 70); await tick(page, 400);
  for (let k = 0; k < 2; k++) { await touch('touchStart', [[cx, cy]]); await touch('touchEnd', []); await tick(page, 80); }
  await tick(page, 800);
  const c2 = await cam(); const norm = (a) => ((a % 360) + 360) % 360;
  assert.ok(Math.abs(norm(c2.az) - norm(home.az)) < 0.5 && Math.abs(c2.el - home.el) < 0.5, 'double-tap: home angle');
  assert.ok(Math.abs(c2.dist - c2.fit) < 1e-6, 'double-tap: framed distance');
  /* view preset and mouse wheel */
  await click(page, '[data-a="d3-view"][data-v="side"]'); await tick(page, 800);
  assert.ok(Math.abs(norm((await cam()).az) - 90) < 0.5, 'Side view');
  const w0 = (await cam()).dist; await page.mouse.move(cx, cy); await page.mouse.wheel(0, -300); await tick(page, 60);
  assert.ok((await cam()).dist < w0, 'wheel zooms in');
  assert.deepEqual(errors, []);
  await ctx.close();
});
