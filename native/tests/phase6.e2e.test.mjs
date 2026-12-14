/* Unavailable / sick days and the weekly day overview (approved 14 Dec 2026), end to end in a real Chrome on the iPhone-app code path
 * (FakeNative), Israel time. What is proven:
 *  - carry-over is the existing continuous rotation, unchanged: a 2/4 week continues with the next session the next Sunday, nothing
 *    resets at the week boundary, an incomplete week never advances the block;
 *  - a day can be marked "unavailable" (optional reason or short note, up to 40 characters) or "sick" (no note), only for today and
 *    earlier days of the current week; never a future day, never a day that has a workout, never in a past week (read-only);
 *  - a status never creates a History entry and never changes the next workout, progression, records, the block or the deload;
 *  - one entry per day: changing or removing a status never duplicates it; with nothing marked, nothing new is stored;
 *  - a workout always wins: saving or checking a workout on a marked day removes the status, and a day is never shown or counted as
 *    both a workout and unavailable/sick; a restore never marks a day that has a workout and never overwrites a status;
 *  - the weekly row and its summary line; statuses survive a reload and an export → restore; build 1.0 (18) data loads unchanged;
 *  - a marked day gets no workout reminder; the other days keep theirs. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { FakeNative, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); await ev(page, () => render()); await tick(page, 30); };
async function app(lang = 'en', time = at('2026-11-01')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time, native: new FakeNative(), lang, prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); render(); });
  await tick(o.page, 60000);   /* workouts come after the program switch (the rotation counts from it), not in the same millisecond */
  return { ...o, ctx };
}
/* a whole session logged with the app's own finish (every set done) */
const log = (page, si) => ev(page, (si) => { startWorkout(si); S.workout.items.forEach((it) => it.id && it.sets.forEach((q) => { q.w = q.w || 20; q.r = q.r || 10; q.done = true; }));
  finishWorkout(); S.summary = null; S.sheet = null; S.workoutOpen = false; S.tab = 'today'; render(); }, si);
/* Upper A on Sunday 1 Nov, Lower A on Monday 2 Nov; then Wednesday 4 Nov, 10:00 */
async function twoDone(lang) {
  const o = await app(lang); await log(o.page, 0); await goTo(o.page, at('2026-11-02')); await log(o.page, 1); await goTo(o.page, at('2026-11-04', '10:00'));
  return o;
}
/* everything a status must never touch */
const core = (page) => ev(page, () => ({ plan: JSON.stringify(nextPlan()), week: S.week, blockId: S.blockId, blockWk: JSON.stringify(S.blockWk), early: JSON.stringify(S.earlyDeload ?? null),
  queue: S.queue, hist: S.history.length, recs: localStorage.getItem('ironlog.v2.records'), weekly: JSON.stringify(S.weekly), planned: plannedRecords(4).size,
  wt: JSON.stringify(wtStatus(wtKey(Date.now()), 4)), export: JSON.stringify(exportPayload().workouts) }));
const cells = (page) => page.locator('[data-k="wt-days"] .wt-day').evaluateAll((els) => els.map((e) => ({ tag: e.tagName, cls: e.className.replace('wt-day', '').trim(), v: e.querySelector('.wt-dv').textContent, d: e.dataset.v || null })));
const sum = (page) => page.locator('[data-k="wt-foot"] .wt-sum').textContent();
const stored = (page) => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ironlog.v2.state') || '{}'); return (s.data || s).dayStatus; });

test('carry-over is unchanged: a 2/4 week continues with Upper B the next Sunday; nothing resets; a 3/4 week does not advance the block', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  const w0 = await ev(page, () => ({ week: S.week, block: S.blockId }));
  await goTo(page, at('2026-11-08', '10:00'));
  const r = await ev(page, () => ({ next: PROGRAMS[4].sessions[nextPlan().si].id, week: S.week, block: S.blockId, wt: wtStatus(wtKey(Date.now()), 4).done }));
  assert.equal(r.next, 'UB', 'the rotation continues where it stopped'); assert.equal(r.wt, 0, 'the new week starts at 0/4');
  assert.deepEqual([r.week, r.block], [w0.week, w0.block], 'a 2/4 week does not advance the block week');
  await log(page, 2); await goTo(page, at('2026-11-09')); await log(page, 3); await goTo(page, at('2026-11-10')); await log(page, 0);
  const r2 = await ev(page, () => ({ next: PROGRAMS[4].sessions[nextPlan().si].id, week: S.week, wt: wtStatus(wtKey(Date.now()), 4).done }));
  assert.equal(r2.wt, 3); assert.equal(r2.week, w0.week, 'a 3/4 week does not advance the block week'); assert.equal(r2.next, 'LA');
  assert.deepEqual(errors, []); await ctx.close();
});

test('marking: "Can\'t train today?" → Sick; an earlier day → Unavailable with a reason and a note; nothing else changes', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  const before = await core(page);
  const c0 = await cells(page);
  assert.deepEqual(c0.map((c) => c.v), ['UA', 'LA', '–', '–', '', '', ''], 'Sun–Sat: two workouts, Tue empty, today empty, three days to come');
  assert.deepEqual(c0.map((c) => c.tag), ['SPAN', 'SPAN', 'BUTTON', 'BUTTON', 'SPAN', 'SPAN', 'SPAN'], 'only today and earlier days without a workout can be marked');
  assert.ok(c0[3].cls.includes('today') && c0[4].cls.includes('fut'));
  assert.equal(await sum(page), '2 of 4 workouts');
  assert.equal(await page.locator('[data-k="motive"]').getAttribute('data-kind'), 'go');

  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]');
  assert.equal(await page.locator('.sheet h2, #layer h2').first().textContent(), 'Can’t train today?');
  assert.equal(await page.locator('[data-a="ds-save"]').isDisabled(), true, 'nothing to save until a status is picked');
  await click(page, '[data-a="ds-kind"][data-v="sick"]');
  assert.equal(await page.locator('input[data-a="ds-note"]').count(), 0, 'sick takes no note');
  await click(page, '[data-a="ds-save"]');
  let ds = await ev(page, () => S.dayStatus);
  assert.deepEqual(Object.keys(ds), ['2026-11-04']); assert.equal(ds['2026-11-04'].s, 'sick'); assert.deepEqual(Object.keys(ds['2026-11-04']).sort(), ['at', 's']);
  assert.match(await page.locator('[data-k="ds-today"]').textContent(), /Marked sick today/);
  assert.equal(await page.locator('[data-k="motive"]').count(), 0, 'no "go train" line on a sick day');
  assert.equal(await page.locator('[data-k="wt-foot"] [data-a="ds-open"]').count(), 0, 'the link goes once today is marked');

  await click(page, '[data-k="wt-days"] [data-v="2026-11-03"]');
  assert.match(await page.locator('#layer h2').first().textContent(), /Couldn’t train on Tuesday/);
  await click(page, '[data-a="ds-kind"][data-v="off"]'); await click(page, '[data-a="ds-reason"][data-v="work"]');
  await page.fill('input[data-a="ds-note"]', '  client   visit  '); await click(page, '[data-a="ds-save"]');
  ds = await ev(page, () => S.dayStatus);
  assert.deepEqual(Object.keys(ds).sort(), ['2026-11-03', '2026-11-04']);
  assert.deepEqual({ s: ds['2026-11-03'].s, r: ds['2026-11-03'].r, note: ds['2026-11-03'].note }, { s: 'off', r: 'work', note: 'client visit' });
  const c1 = await cells(page);
  assert.deepEqual(c1.map((c) => c.v), ['UA', 'LA', 'Off', 'Sick', '', '', '']);
  assert.equal(await sum(page), '2 of 4 workouts · 1 sick · 1 unavailable');
  assert.match(await page.locator('[data-k="wt-days"] [data-v="2026-11-03"]').getAttribute('aria-label'), /Tuesday: unavailable · Work · client visit/);

  const after = await core(page);
  assert.deepEqual(after, before, 'no History entry; next workout, rotation, progression, records, weekly target, block and deload unchanged');
  assert.deepEqual(await ev(page, () => [dsCanMark('2026-11-05'), dsCanMark('2026-11-01'), dsCanMark('2026-10-31')]), [false, false, false], 'not a future day, a workout day or last week');
  await ev(page, () => { S.sheet = null; render(); });
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'ds-open'; b.dataset.v = '2026-11-05'; document.getElementById('app').appendChild(b); b.click(); });
  await tick(page, 60); assert.equal(await ev(page, () => S.sheet), null, 'a future day cannot be opened');
  assert.deepEqual(errors, []); await ctx.close();
});

test('editing and removing: change sick → unavailable, edit the note (40 characters at most), remove; always one entry per day', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  await click(page, '[data-k="ds-today"] [data-a="ds-open"]');
  assert.equal(await page.locator('[data-a="ds-kind"][data-v="sick"]').getAttribute('aria-pressed'), 'true', 'the sheet opens on the current status');
  await click(page, '[data-a="ds-kind"][data-v="off"]'); await click(page, '[data-a="ds-save"]');
  let ds = await ev(page, () => S.dayStatus); assert.deepEqual(Object.keys(ds), ['2026-11-04']); assert.equal(ds['2026-11-04'].s, 'off'); assert.equal(ds['2026-11-04'].note, undefined);
  await click(page, '[data-k="ds-today"] [data-a="ds-open"]');
  await page.fill('input[data-a="ds-note"]', 'x'.repeat(60)); await click(page, '[data-a="ds-reason"][data-v="travel"]'); await click(page, '[data-a="ds-save"]');
  ds = await ev(page, () => S.dayStatus); assert.equal(ds['2026-11-04'].note, 'x'.repeat(40)); assert.equal(ds['2026-11-04'].r, 'travel'); assert.equal(Object.keys(ds).length, 1);
  assert.deepEqual(await stored(page), ds, 'saved with the settings');
  await click(page, '[data-k="ds-today"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  ds = await ev(page, () => S.dayStatus); assert.deepEqual(Object.keys(ds['2026-11-04']).sort(), ['at', 's'], 'sick drops the reason and note');
  await click(page, '[data-k="ds-today"] [data-a="ds-open"]'); await click(page, '[data-a="ds-clear"]');
  assert.equal(await ev(page, () => S.dayStatus), undefined); assert.equal(await stored(page), undefined, 'nothing marked: nothing stored');
  assert.equal(await page.locator('[data-k="ds-today"]').count(), 0); assert.equal(await sum(page), '2 of 4 workouts');
  assert.equal(await page.locator('[data-k="motive"]').getAttribute('data-kind'), 'go', 'the line is back');
  assert.deepEqual(errors, []); await ctx.close();
});

test('a workout always wins: saving or checking a workout on a marked day removes its status; never counted as both', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  await goTo(page, at('2026-11-04', '18:00')); await log(page, 2);
  assert.equal(await ev(page, () => S.dayStatus), undefined, 'the logged workout removed the sick status');
  assert.equal((await cells(page))[3].v, 'UB'); assert.equal(await sum(page), '3 of 4 workouts');
  assert.equal(await ev(page, () => S.history.length), 3);

  /* a tracker check on a marked day (Thursday) */
  await goTo(page, at('2026-11-05', '10:00'));
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="off"]'); await click(page, '[data-a="ds-save"]');
  assert.equal((await cells(page))[4].v, 'Off');
  await click(page, '[data-a="wt-tick"][data-v="LB"]');
  assert.equal(await ev(page, () => S.dayStatus), undefined, 'checking a session on that day removed the status');
  assert.equal((await cells(page))[4].v, 'LB'); assert.equal(await sum(page), '4 of 4 workouts');

  /* data that holds both (e.g. from an older restore): the workout is shown, the status is neither shown nor counted, no reminder change */
  await ev(page, () => { S.dayStatus = { '2026-11-04': { s: 'sick', at: Date.now() } }; render(); });
  assert.equal((await cells(page))[3].v, 'UB'); assert.equal(await sum(page), '4 of 4 workouts');
  assert.equal(await ev(page, () => dsOn('2026-11-04')), null);
  assert.deepEqual(errors, []); await ctx.close();
});

test('past weeks are read-only: no link, no markable day, and the sheet does not open', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  await click(page, '[data-k="wt-days"] [data-v="2026-11-03"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  await goTo(page, at('2026-11-09', '10:00'));
  assert.equal(await ev(page, () => dsCanMark('2026-11-03')), false);
  await click(page, '[data-a="wt-week"][data-v="-1"]');
  const c = await cells(page);
  assert.deepEqual(c.map((x) => x.v), ['UA', 'LA', 'Sick', '–', '–', '–', '–']); assert.ok(c.every((x) => x.tag === 'SPAN'), 'nothing in a past week can be tapped');
  assert.equal(await page.locator('[data-k="wt-foot"] [data-a="ds-open"]').count(), 0);
  assert.equal(await sum(page), '2 of 4 workouts · 1 sick');
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'ds-open'; b.dataset.v = '2026-11-03'; document.getElementById('app').appendChild(b); b.click(); });
  await tick(page, 60); assert.equal(await ev(page, () => S.sheet), null);
  assert.deepEqual(errors, []); await ctx.close();
});

test('persistence: statuses survive a reload and an export → restore; a restore adds, never overwrites, never marks a workout day; bad entries dropped', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  await click(page, '[data-k="wt-days"] [data-v="2026-11-03"]'); await click(page, '[data-a="ds-kind"][data-v="off"]'); await click(page, '[data-a="ds-reason"][data-v="personal"]'); await click(page, '[data-a="ds-save"]');
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  const ds = await ev(page, () => S.dayStatus);
  await page.reload(); await tick(page, 1500);
  assert.deepEqual(await ev(page, () => S.dayStatus), ds, 'back after a reload');
  const out = await ev(page, () => exportPayload());
  assert.equal(out.schema, 2, 'the schema stays 2'); assert.deepEqual(out.state.dayStatus, ds, 'in the backup');

  /* a fresh install restores the backup */
  const fresh = await app('en', at('2026-11-04', '11:00'));
  const res = await ev(fresh.page, (o) => importPayload(o), out);
  assert.equal(res.a, 2);
  assert.deepEqual(await ev(fresh.page, () => S.dayStatus), ds); await ev(fresh.page, () => render());
  assert.deepEqual((await cells(fresh.page)).map((c) => c.v), ['UA', 'LA', 'Off', 'Sick', '', '', '']);

  /* an app that already has its own status for that day keeps it; a status for a workout day is never added; bad entries are dropped */
  const third = await app('en', at('2026-11-04', '11:00'));
  await log(third.page, 0);   /* a workout on Wednesday 4 Nov */
  await ev(third.page, () => { dsSet('2026-11-03', { s: 'sick', at: Date.now() }); });
  const o2 = JSON.parse(JSON.stringify(out)); o2.workouts = []; o2.state.dayStatus = Object.assign({}, ds, { '2026-11-02': { s: 'bogus', at: 1 }, 'x-y-z': { s: 'sick', at: Date.now() }, '2026-11-01': { s: 'sick', note: 'not kept', r: 'work', at: Date.now() } });
  await ev(third.page, (o) => importPayload(o), o2);
  const t3 = await ev(third.page, () => S.dayStatus);
  assert.deepEqual(Object.keys(t3).sort(), ['2026-11-01', '2026-11-03']);
  assert.equal(t3['2026-11-03'].s, 'sick', 'its own status was not overwritten'); assert.deepEqual(Object.keys(t3['2026-11-01']).sort(), ['at', 's'], 'a sick day keeps no note');
  assert.ok(!t3['2026-11-04'], 'the day with a workout was not marked');
  for (const o of [fresh, third]) { assert.deepEqual(o.errors, []); await o.ctx.close(); }
  assert.deepEqual(errors, []); await ctx.close();
});

test('build 1.0 (18) data loads unchanged: no status stored, the day row works, records stay byte-identical after marking', { skip }, async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/build18-storage.json', import.meta.url), 'utf8'));
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  await ctx.addInitScript((st) => { if (localStorage.getItem('__fixture')) return; for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); localStorage.setItem('__fixture', '1'); }, fx.storage);
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: fx.at + 15 * 60000, native: new FakeNative(), onboard: false });
  await tick(page, 3500);
  assert.equal(await ev(page, () => S.dayStatus), undefined); assert.equal(await stored(page), undefined);
  assert.equal(await page.locator('[data-k="wt-days"] .wt-day').count(), 7);
  const before = await core(page);
  const day = await ev(page, () => { const d = wtDayKey(Date.now()); return dsCanMark(d) ? d : null; });
  if (day) { await ev(page, (d) => { dsSet(d, { s: 'sick', at: Date.now() }); render(); }, day); assert.equal(await stored(page) && Object.keys(await stored(page)).length, 1); }
  assert.deepEqual(await core(page), before);
  assert.equal(await page.evaluate(() => localStorage.getItem('ironlog.v2.records')), fx.storage['ironlog.v2.records'], 'records byte-identical');
  assert.deepEqual(errors, []); await ctx.close();
});

test('reminders: a day marked unavailable or sick gets none; the other days keep theirs; removing a status restores the schedule', { skip }, async () => {
  const { page, ctx, errors } = await twoDone();
  const s0 = await ev(page, () => pushSchedule());
  assert.equal(s0[0].d, '2026-11-04'); assert.equal(s0[0].n, true, 'the test needs a training day today');
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  const s1 = await ev(page, () => pushSchedule());
  assert.equal(s1[0].n, false, 'no reminder on the sick day'); assert.deepEqual(s1.slice(1), s0.slice(1), 'other days unchanged');
  const items = await ev(page, () => nremPlan(null).items);
  assert.ok(!items.some((x) => x.date === '2026-11-04'), 'no iPhone notification for the sick day');
  /* the next day (Thursday, still this week): marked unavailable in the morning, then removed → its reminders are planned again */
  await goTo(page, at('2026-11-05', '09:00'));
  const t0 = await ev(page, () => pushSchedule());
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]'); await click(page, '[data-a="ds-kind"][data-v="off"]'); await click(page, '[data-a="ds-save"]');
  assert.equal((await ev(page, () => pushSchedule()))[0].n, false);
  await click(page, '[data-k="ds-today"] [data-a="ds-open"]'); await click(page, '[data-a="ds-clear"]');
  assert.deepEqual(await ev(page, () => pushSchedule()), t0, 'removing the status restores the same schedule');
  assert.deepEqual(errors, []); await ctx.close();
});

test('Hebrew: the day row and summary line', { skip }, async () => {
  const { page, ctx, errors } = await twoDone('he');
  await click(page, '[data-k="wt-foot"] [data-a="ds-open"]');
  assert.equal(await page.locator('#layer h2').first().textContent(), 'לא יכול להתאמן היום?');
  await click(page, '[data-a="ds-kind"][data-v="sick"]'); await click(page, '[data-a="ds-save"]');
  assert.deepEqual((await cells(page)).map((c) => c.v), ['UA', 'LA', '–', 'חולה', '', '', '']);
  assert.equal(await sum(page), '2 מתוך 4 אימונים · חולה: 1');
  assert.match(await page.locator('[data-k="ds-today"]').textContent(), /היום מסומן כחולה/);
  assert.deepEqual(errors, []); await ctx.close();
});
