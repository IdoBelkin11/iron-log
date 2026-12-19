/* Phase Three (approved 1 Dec 2026), end to end in a real Chrome on the iPhone-app code path (FakeNative), Israel time:
 *  - the 3-day and 5-day programs, Upper A and Upper B are exactly those of the previous build (3162ff8); the squat keeps its old note there;
 *  - the 4-day squat note (at least parallel) and the back squat's own 2.5 kg default step;
 *  - the 3-day and 5-day early deload keep the earlier rule (it ends only with a complete week, not after one pass);
 *  - Progress "hard sets per muscle": the newest workout of each session within 14 days; repeats and older workouts never count. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { FakeNative, REPO, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';
import { dec19 } from './program-dec19.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
async function app(prog = 4) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-11-01', '10:00'), native: new FakeNative(), lang: 'en', prog });
  await ev(o.page, (prog) => { switchProgram(S, prog); persist(); }, prog);
  return { ...o, ctx };
}
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
const log = (page, si, o = {}) => ev(page, ({ si, o }) => {
  startWorkout(si);
  S.workout.items.forEach((it) => { if (!it.id) return; it.sets.forEach((s) => { if (!(s.w > 0)) s.w = o.w || 20; if (o.r != null) s.r = o.r; s.done = true; }); });
  finishWorkout(); S.summary = null; S.sheet = null; S.tab = 'today'; S.workoutOpen = false; render();
}, { si, o });
const block = (page) => ev(page, () => ({ week: S.week, blockId: S.blockId, earlyDeload: !!S.earlyDeload }));
const parentHtml = () => { try { return execFileSync('git', ['-C', REPO, 'show', '3162ff8:public/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return null; } };

test('3-day and 5-day are exactly those of the previous build, Upper A and Upper B too apart from the 19 Dec changes; only the 4-day squat has the new note and its own step', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const now = await ev(page, () => ({ three: JSON.stringify(PROGRAMS[3]), five: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]),
    notes: { la: PROGRAMS[4].sessions[1].items[0].n, five: PROGRAMS[5].sessions[1].items[0].n, three: PROGRAMS[3].sessions[0].items[0].n }, text: NOTES.depthPar.en, old: NOTES.depth.en,
    step: incKg(S, 'squat'), rdl: incKg(S, 'rdl') }));
  assert.deepEqual(now.notes, { la: 'depthPar', five: 'depth', three: 'depth' });
  assert.match(now.text, /^At least parallel; deeper if your spine stays neutral/); assert.equal(now.old, 'Box or safety pins at a comfortable depth');
  assert.equal(now.step, 2.5, 'back squat: 2.5 kg'); assert.equal(now.rdl, 5, 'other lower-body barbell lifts keep 5 kg');
  const old = parentHtml();
  if (old) {
    const s0 = await serve(testSite(old)); const c0 = await browser.newContext({ timezoneId: 'Asia/Jerusalem' });
    const o = await openApp(browser, s0.url, { context: c0, time: at('2026-11-01', '10:00'), lang: 'en' });
    const was = await ev(o.page, () => ({ three: JSON.stringify(PROGRAMS[3]), five: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]) }));
    assert.equal(now.three, was.three, '3-day program unchanged'); assert.equal(now.five, was.five, '5-day program unchanged');
    assert.deepEqual(JSON.parse(now.ua), dec19(was.ua), 'Upper A: only the 19 Dec changes'); assert.deepEqual(JSON.parse(now.ub), dec19(was.ub), 'Upper B: only the 19 Dec changes');
    await c0.close(); await s0.close();
  }
  assert.deepEqual(errors, []); await ctx.close();
});

test('5-day program: an accepted early deload keeps the earlier rule — one pass of all five sessions does not end it', { skip }, async () => {
  const { page, ctx, errors } = await app(5);
  await goTo(page, at('2026-11-01', '11:00'));
  await ev(page, () => { startEarlyDeload(S, wtKey(Date.now())); persist(); });
  /* five distinct deload sessions over two weeks, never 5/5 in one week */
  const days = [['2026-11-01', 0], ['2026-11-02', 1], ['2026-11-04', 2], ['2026-11-05', 3], ['2026-11-08', 4]];
  for (const [d, si] of days) { await goTo(page, at(d)); await log(page, si); }
  assert.deepEqual(await ev(page, () => S.history.filter((w) => w.deload).map((w) => w.si).sort()), [0, 1, 2, 3, 4], 'five deload workouts logged');
  assert.deepEqual(await block(page), { week: 5, blockId: 1, earlyDeload: true }, 'still the deload (unchanged 5-day behaviour)');
  assert.deepEqual(errors, []); await ctx.close();
});

test('Progress sets per muscle: the newest workout of each session in the last 14 days; repeats and older workouts never count', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (const [d, si] of [['2026-11-01', 0], ['2026-11-02', 1], ['2026-11-04', 2], ['2026-11-05', 3]]) { await goTo(page, at(d)); await log(page, si); }
  /* three weeks later: Lower A twice (a repeat). Within 14 days only Lower A counts, once: quads 4 + 3 = 7 of the planned 11 */
  for (const d of ['2026-11-24', '2026-11-25']) { await goTo(page, at(d)); await log(page, 1); }
  const row = (page, m) => ev(page, (m) => { S.tab = 'progress'; render();
    const r = [...document.querySelectorAll('.mrow')].find((x) => x.querySelector('.mlab').textContent.trim() === m); return r ? r.querySelector('b').textContent.replace(/\s/g, '') : null; }, m);
  assert.equal(await row(page, 'Quads'), '7/11');
  assert.equal(await row(page, 'Hamstrings'), '3/9', 'Lower A: lying curl 3 (the RDL is in Lower B since 10 Dec), of 9 planned');
  assert.equal(await row(page, 'Chest'), '0/11', 'Upper A and B are older than 14 days');
  /* a full pass inside the window: every session once → quads 11/11 even with the extra Lower A */
  for (const [d, si] of [['2026-11-26', 2], ['2026-11-29', 3], ['2026-11-30', 0]]) { await goTo(page, at(d)); await log(page, si); }
  assert.equal(await row(page, 'Quads'), '11/11'); assert.equal(await row(page, 'Chest'), '11/11');
  assert.equal(await ev(page, () => t('volTitle')), 'Hard sets per muscle (one pass through the program)');
  assert.deepEqual(errors, []); await ctx.close();
});
