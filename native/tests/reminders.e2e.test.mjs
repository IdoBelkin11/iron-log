/* Workout reminders in the iPhone app (iOS local notifications), end to end in a real Chrome with a simulated native plugin
 * (FakeNative stands in for IronLogPlugin.swift and the iOS notification center).
 * They prove which notifications the app asks iOS to hold, when it asks, and that it never doubles them. What they cannot show:
 * that iOS then delivers them at 18:00 on a real phone. That needs the iPhone (see native/README.md). */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { payloadFor } from '../../netlify/lib/push-core.mjs';
import { FakeNative, click, committedIndexHtml, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const TIME = Date.parse('2026-11-29T10:00:00+02:00');   /* a Sunday morning in Israel: today's 18:00–20:00 are still ahead */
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

const context = (timezoneId = 'Asia/Jerusalem') => browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId });
const settings = (page) => click(page, '[data-a="tab"][data-v="settings"]:visible');
const toggle = (page) => click(page, '[data-a="push-toggle"]');
const note = (page) => page.locator('[data-k="rem-note"]').textContent();
const settle = async (page) => { for (let i = 0; i < 6; i++) await tick(page, 400); };   /* the 1.2 s debounce and the native round trip */
const pending = (n) => [...n.notif.pending.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
/* what the page's own scheduler says iOS should hold: the training days of the next 7 days × 18/19/20, minus hours already past */
const expected = (page) => ev(page, () => { const r = NREM.get(); return nremPlan(r).items; });
const schedule = (page) => ev(page, () => pushSchedule());

test('switching reminders on: one permission prompt, then the next 7 days of training days at 18:00, 19:00 and 20:00', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page);
  assert.equal(await page.locator('[data-k="reminder"] [data-a="push-toggle"]').isDisabled(), false, 'the switch is usable in the app now');
  assert.match(await note(page), /18:00/);
  assert.doesNotMatch(await note(page), /שרת|server/i, 'the app version says nothing is sent to a server');
  assert.equal(n.notif.prompts, 0, 'no permission prompt at launch');
  assert.equal(n.remCalls().filter((c) => c.method === 'remindersRequest').length, 0);

  await toggle(page); await settle(page);
  assert.equal(n.notif.prompts, 1, 'iOS asked once, from the tap');
  assert.equal(await page.locator('[data-a="push-toggle"]').getAttribute('aria-checked'), 'true');
  const sched = await schedule(page); const yes = sched.filter((x) => x.n);
  assert.ok(yes.length >= 1, 'the test needs at least one training day ahead');
  const got = pending(n); const want = await expected(page);
  assert.deepEqual(got.map((x) => x.id), want.map((x) => x.id).sort());
  assert.equal(got.length, yes.length * 3 - (sched[0].n ? 0 : 0), 'three a training day (today 10:00: all three still ahead)');
  assert.ok(got.length <= 21);
  for (const x of got) {
    assert.ok(yes.some((d) => d.d === x.date), `${x.date} is a training day`);
    assert.ok([18, 19, 20].includes(x.hour));
    assert.equal(x.title, 'Iron Log');
    assert.equal(x.body, JSON.parse(payloadFor('he', x.date, '', x.hour)).body, 'the reminder service\'s own line for that date and hour');
  }
  assert.equal(new Set(got.map((x) => x.id)).size, got.length, 'no duplicates');
  const nx = await ev(page, () => pushNext(NREM.get()));
  assert.match(await note(page), new RegExp(`${nx.h}:00`));
  assert.ok(await ev(page, () => !!localStorage.getItem('ironlog.rem.native')), 'the choice is stored');
  assert.ok(await ev(page, () => !JSON.stringify(exportPayload()).includes('ironlog.rem')), 'not part of backups');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('reopening the app keeps reminders on, asks nothing, and replaces the same set (never doubles)', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const a = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(a.page); await toggle(a.page); await settle(a.page);
  const first = pending(n).map((x) => x.id);
  await a.page.close();
  for (let k = 0; k < 3; k++) {   /* three relaunches, plus a trip to the background and back each time */
    const b = await openApp(browser, cur.url, { context: ctx, time: TIME + (k + 1) * 60000, native: n, onboard: false });
    await settle(b.page);
    await b.page.evaluate(() => document.dispatchEvent(new Event('resume'))); await settle(b.page);
    assert.deepEqual(pending(n).map((x) => x.id), first, `relaunch ${k + 1}: the same reminders`);
    assert.equal(n.notif.maxPending, first.length, 'never more than one set at a time');
    assert.deepEqual(b.errors, []);
    await b.page.close();
  }
  assert.equal(n.notif.prompts, 1, 'the permission prompt was shown once in total');
  await ctx.close();
});

test('saving a workout ends today\'s reminders; today stays off even if it changes again; the other days stay', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page); await toggle(page); await settle(page);
  const today = (await schedule(page))[0];
  assert.equal(today.n, true, 'today is a training day in this setup');
  assert.ok(pending(n).some((x) => x.date === today.d));
  const otherDays = pending(n).filter((x) => x.date !== today.d).map((x) => x.id);

  await click(page, '[data-a="tab"][data-v="today"]:visible');
  await click(page, 'section.next button[data-a="start"]');
  await click(page, '[data-a="tick"][data-i="0"]'); await click(page, '[data-a="rest-skip"]');
  await click(page, '[data-a="finish"]'); await click(page, '[data-a="finish-yes"]'); await click(page, '.sum-back');
  await settle(page);
  assert.ok(!pending(n).some((x) => x.date === today.d), 'no reminder left for today');
  assert.equal(await ev(page, () => NREM.get().off), today.d, 'today recorded as off, like the web (pushOff)');
  const after = pending(n).map((x) => x.id);
  assert.ok(otherDays.every((id) => after.includes(id) || !id), 'the other training days are still there');
  /* even if the day turns into a training day again (the saved workout deleted), today stays off, as the server keeps it */
  await ev(page, () => { const w = S.history[0]; Store.remove(w.id); syncFromStore(); render(); }); await settle(page);
  assert.ok(!pending(n).some((x) => x.date === today.d), 'today stays off for the rest of the day');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('language: the reminder text follows the app language', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page); await toggle(page); await settle(page);
  assert.match(pending(n)[0].body, /[֐-׿]/);
  await ev(page, () => { S.lang = 'en'; render(); }); await settle(page);
  for (const x of pending(n)) assert.equal(x.body, JSON.parse(payloadFor('en', x.date, '', x.hour)).body);
  assert.match(await note(page), /^On\. Next reminder/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('switching off removes every reminder (scheduled and shown); switching on again asks nothing', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page); await toggle(page); await settle(page);
  n.notif.delivered.push({ id: 'x' });
  await toggle(page); await settle(page);
  assert.equal(n.notif.pending.size, 0); assert.equal(n.notif.delivered.length, 0);
  assert.equal(await page.locator('[data-a="push-toggle"]').getAttribute('aria-checked'), 'false');
  assert.equal(await ev(page, () => localStorage.getItem('ironlog.rem.native')), null);
  assert.equal(await note(page), await ev(page, () => t('remNativeOff')));
  /* off survives a relaunch and nothing is scheduled again */
  await page.close();
  const b = await openApp(browser, cur.url, { context: ctx, time: TIME + 60000, native: n, onboard: false }); await settle(b.page);
  assert.equal(n.notif.pending.size, 0);
  assert.equal(n.remCalls().filter((c) => c.method === 'remindersSync' && c.at > TIME + 30000).length, 0, 'no sync while off');
  await settings(b.page); await toggle(b.page); await settle(b.page);
  assert.ok(n.notif.pending.size > 0); assert.equal(n.notif.prompts, 1, 'no second prompt');
  assert.deepEqual([...errors, ...b.errors], []);
  await ctx.close();
});

test('permission refused: explained, with a button to iPhone Settings; nothing scheduled; revoked later → switched off', { skip }, async () => {
  const n = new FakeNative(); n.notif.answer = 'denied'; const ctx = await context();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page); await toggle(page); await settle(page);
  assert.equal(n.notif.prompts, 1);
  assert.equal(await page.locator('[data-a="push-toggle"]').getAttribute('aria-checked'), 'false');
  assert.equal(await note(page), await ev(page, () => t('remNativeDenied')));
  assert.match(await note(page), /Notifications|עדכונים/);
  assert.equal(n.notif.pending.size, 0);
  await click(page, '[data-a="rem-settings"]'); await settle(page);
  assert.equal(n.notif.settingsOpened, 1);
  /* tapping again does not prompt again (iOS would not): the same explanation */
  await toggle(page); await settle(page);
  assert.equal(n.notif.prompts, 1); assert.equal(await note(page), await ev(page, () => t('remNativeDenied')));

  /* allowed in Settings, switched on, later turned off in Settings again → noticed when the app comes back */
  n.notif.status = 'granted'; await toggle(page); await settle(page);
  assert.ok(n.notif.pending.size > 0);
  n.notif.status = 'denied';
  await page.evaluate(() => document.dispatchEvent(new Event('resume'))); await settle(page);
  assert.equal(await page.locator('[data-a="push-toggle"]').getAttribute('aria-checked'), 'false');
  assert.equal(await note(page), await ev(page, () => t('remNativeDenied')));
  assert.equal(n.notif.pending.size, 0, 'nothing left scheduled');
  for (const lang of ['en', 'he']) {
    await ev(page, (l) => { S.lang = l; render(); }, lang);
    assert.equal(await page.locator('[data-k="rem-settings"]').count(), 1);
    assert.ok(!(await note(page)).includes('remNative'), 'translated');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('time zone and days: local 18:00–20:00 wherever the phone is; past hours skipped; the 7-day window moves with the date', { skip }, async () => {
  for (const tz of ['Asia/Jerusalem', 'America/New_York', 'Asia/Tokyo']) {
    const n = new FakeNative(); const ctx = await context(tz);
    /* 18:30 local on that phone: today's 18:00 is past, 19:00 and 20:00 are not */
    const at = await (async () => { const p = await ctx.newPage(); const v = await p.evaluate(() => { const d = new Date(2026, 10, 29, 18, 30); return d.getTime(); }); await p.close(); return v; })();
    const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: at, native: n });
    await settings(page); await toggle(page); await settle(page);
    const today = (await schedule(page))[0];
    const todays = pending(n).filter((x) => x.date === today.d).map((x) => x.hour);
    if (today.n) assert.deepEqual(todays, [19, 20], `${tz}: 18:00 already past`);
    assert.equal(today.d, '2026-11-29', `${tz}: "today" is the phone's own date`);
    for (const x of pending(n)) assert.ok(x.date >= '2026-11-29' && x.date <= '2026-12-05', `${tz}: within the next 7 days`);
    /* the next morning: yesterday's are gone, the window now ends a day later */
    await page.clock.fastForward(15 * 3600000); await page.evaluate(() => document.dispatchEvent(new Event('resume'))); await settle(page);
    assert.ok(!pending(n).some((x) => x.date === '2026-11-29'), `${tz}: no reminder for a day that has passed`);
    for (const x of pending(n)) assert.ok(x.date >= '2026-11-30' && x.date <= '2026-12-06');
    assert.equal(new Set(pending(n).map((x) => x.id)).size, n.notif.pending.size);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('reminders fire with the app closed: iOS holds them; nothing in the page needs to run', { skip }, async () => {
  const n = new FakeNative(); const ctx = await context();
  const { page } = await openApp(browser, cur.url, { context: ctx, time: TIME, native: n });
  await settings(page); await toggle(page); await settle(page);
  const held = pending(n).length;
  await ctx.close();   /* the app is gone; iOS reaches today's 18:00 */
  n.remFire((it) => it.date === pending(n)[0].date && it.hour === 18);
  assert.equal(n.notif.delivered.length, 1); assert.equal(n.notif.pending.size, held - 1);
});

test('the website is unchanged: the reminder row and its storage are the same as v9.4', { skip }, async () => {
  const out = [];
  for (const site of [old, cur]) {
    const ctx = await context(); const { page, errors } = await openApp(browser, site.url, { context: ctx, time: TIME });
    await settings(page);
    out.push({ row: await page.locator('[data-k="reminder"]').evaluate((e) => e.outerHTML), keys: await ev(page, () => Object.keys(localStorage).sort()), errors });
    await ctx.close();
  }
  assert.deepEqual(out[1], out[0]);
});
