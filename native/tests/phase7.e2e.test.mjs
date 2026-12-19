/* 4-day program, 19 Dec 2026 ("make the changes you think are needed" for maximum size), end to end in a real Chrome:
 *  - exactly the planned changes against the previous commit (90df133), nothing else: Upper A, Upper B and Lower A as program-dec19.mjs
 *    describes; Lower B, the 3-day and the 5-day programs identical;
 *  - weekly direct sets per muscle change only where intended: biceps +3, triceps +3, lateral delts +1, rear delts +1 (traps +1 indirect);
 *  - the drop set on Upper A's pushdown: last set only, block weeks 3–4 only, never in a deload; no drop on the new arm work in Upper B;
 *  - the workouts themselves (ids and set counts), the overhead extension's long-head note and its swap back to the straight-bar pushdown;
 *  - existing history keeps driving every exercise (seated curl, overhead extension, preacher, pushdown, Bayesian curl). */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FakeNative, ev, findChrome, openApp, serve, testSite } from './helpers.mjs';
import { dec19, DEC19_TOTAL, DEC19_SETS, DEC19_MIN, UA4, UB4, LA4 } from './program-dec19.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const prevHtml = () => { try { return execFileSync('git', ['-C', REPO, 'show', '90df133:public/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return null; } };
const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const T0 = Date.parse('2026-12-20T10:00:00+02:00');
async function app() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: T0, native: new FakeNative(), lang: 'en', prog: 4 });
  return { ...o, ctx };
}
const snapshot = () => ({ p3: JSON.stringify(PROGRAMS[3]), p5: JSON.stringify(PROGRAMS[5]), s4: PROGRAMS[4].sessions.map((s) => JSON.stringify(s)), total: PROGRAMS[4].total,
  split: plannedSplit(4), week: JSON.stringify(PROGRAMS[4].week) });

test('exactly the planned changes against 90df133: Upper A, Upper B, Lower A; Lower B, 3-day and 5-day identical; per-muscle deltas exact', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const now = await ev(page, snapshot);
  const lay = await ev(page, () => PROGRAMS[4].sessions.map((s) => s.items.map((i) => `${i.ex}:${i.sets}:${i.reps}`)));
  assert.deepEqual(lay[0], UA4); assert.deepEqual(lay[1], LA4); assert.deepEqual(lay[2], UB4);
  assert.equal(now.total, DEC19_TOTAL); assert.deepEqual(await ev(page, () => PROGRAMS[4].sessions.map(sessSets)), DEC19_SETS);
  assert.deepEqual(await ev(page, () => PROGRAMS[4].sessions.map((s) => sessMinutes(S, s))), DEC19_MIN);
  const old = prevHtml();
  assert.ok(old, 'the previous commit is readable from git');
  const s0 = await serve(testSite(old)); const c0 = await browser.newContext({ timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, s0.url, { context: c0, time: T0, lang: 'en' });
  const was = await ev(o.page, snapshot);
  assert.equal(now.p3, was.p3, '3-day unchanged'); assert.equal(now.p5, was.p5, '5-day unchanged'); assert.equal(now.week, was.week);
  assert.deepEqual(JSON.parse(now.s4[0]), dec19(was.s4[0]), 'Upper A: only the planned changes');
  assert.deepEqual(JSON.parse(now.s4[1]), dec19(was.s4[1]), 'Lower A: only the seated curl');
  assert.deepEqual(JSON.parse(now.s4[2]), dec19(was.s4[2]), 'Upper B: only the planned changes');
  assert.equal(now.s4[3], was.s4[3], 'Lower B unchanged');
  assert.equal(now.total, was.total + 8);
  const delta = (k) => Object.fromEntries(Object.keys(now.split[k]).map((m) => [m, now.split[k][m] - was.split[k][m]]).filter(([, v]) => v !== 0));
  assert.deepEqual(delta('d'), { biceps: 3, triceps: 3, sdelt: 1, rdelt: 1 }, 'direct weekly sets: only biceps, triceps, lateral and rear delts');
  assert.deepEqual(delta('ind'), { traps: 1 }, 'indirect: traps +0.5 from each added lateral-raise and rear-delt set');
  await c0.close(); await s0.close();
  assert.deepEqual(errors, []); await ctx.close();
});

test('drop sets on the Upper A pushdown and the Upper B preacher curl: last set, block weeks 3–4 only, never in a deload; none on the overhead extension', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const plan = (si, week) => ev(page, ([si, week]) => { S.week = week; startWorkout(si);
    const r = S.workout.items.filter((i) => i.id).map((i) => ({ id: i.id, n: i.sets.length, drops: i.sets.map((q, k) => (q.drop ? k : -1)).filter((k) => k >= 0), dropR: (i.sets.find((q) => q.drop) || {}).drop?.r ?? null }));
    S.workout = null; render(); return r; }, [si, week]);
  for (const wk of [1, 2]) {
    const ua = await plan(0, wk); assert.ok(ua.every((i) => i.drops.length === 0), `week ${wk}: no drop sets`);
  }
  for (const wk of [3, 4]) {
    const ua = await plan(0, wk); const ub = await plan(2, wk);
    const push = ua.find((i) => i.id === 'vbarpush');
    assert.deepEqual({ n: push.n, drops: push.drops, r: push.dropR }, { n: 4, drops: [3], r: 6 }, `week ${wk}: pushdown, one drop on the 4th (last) set`);
    assert.deepEqual(ua.filter((i) => i.drops.length).map((i) => i.id).sort(), ['mlatraise', 'vbarpush'], 'Upper A: lateral raise and pushdown only');
    assert.deepEqual(ub.filter((i) => i.drops.length).map((i) => i.id), ['mlatraise', 'mpreacher'], 'Upper B: the lateral raise (5th set) and the preacher curl (4th set); not the overhead extension');
    assert.deepEqual(ub.find((i) => i.id === 'mlatraise').drops, [4]); assert.deepEqual(ub.find((i) => i.id === 'mpreacher').drops, [3]);
  }
  const dl = await plan(0, 5); assert.ok(dl.every((i) => i.drops.length === 0), 'deload: no drop sets');
  assert.deepEqual(await ev(page, () => [X.vbarpush.dropOk, X.pushdown.dropOk, X.mpreacher.dropOk, !!X.ohtri.dropOk, !!X.baycurl.dropOk]), [true, true, true, false, false],
    'pin-loaded: cable pushdowns and the preacher machine can drop; the overhead extension and Bayesian curl (facing away from the stack) do not');
  assert.deepEqual(errors, []); await ctx.close();
});

test('the workouts: Upper A, Upper B and Lower A as planned; the overhead extension has its long-head note and can go back to the pushdown', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const w = await ev(page, () => { S.week = 1; const out = {}; for (const si of [0, 1, 2]) { startWorkout(si); out[si] = S.workout.items.map((i) => `${i.id}:${i.sets.length}`); S.workout = null; } render(); return out; });
  assert.deepEqual(w[0], ['lyingchest:3', 'pullup:3', 'plshpress:3', 'tbarrow:3', 'mlatraise:4', 'pecdeck:2', 'vbarpush:4', 'baycurl:4']);
  assert.deepEqual(w[1], ['squat:4', 'legext:3', 'hipadd:3', 'seatcurl:3', 'calf:4', 'crunch:3']);
  assert.deepEqual(w[2], ['inclmpress:3', 'npulldown:3', 'stchest:3', 'highrow:3', 'mlatraise:5', 'cablerdf:3', 'mpreacher:4', 'ohtri:4']);
  const oh = await ev(page, () => ({ n: PROGRAMS[4].sessions[2].items[7].n, note: NOTES.longHead.en, alts: ALTS.ohtri, avail: available(S, 'ohtri'), push: available(S, 'vbarpush') }));
  assert.equal(oh.n, 'longHead'); assert.equal(oh.note, 'Long-head stretch'); assert.equal(oh.avail, true);
  assert.deepEqual(oh.alts, ['saohtri', 'dbohtri', 'skull', 'mohtri', 'vbarpush'], 'the existing alternatives kept in order; the straight-bar pushdown added last');
  /* a standing swap of the slot back to the straight-bar pushdown */
  const sw = await ev(page, () => { S.slotSwap.ohtri = 'vbarpush'; startWorkout(2); const r = S.workout.items.map((i) => i.id); S.workout = null; delete S.slotSwap.ohtri; render(); return r; });
  assert.deepEqual(sw.slice(-2), ['mpreacher', 'vbarpush']);
  assert.deepEqual(errors, []); await ctx.close();
});

test('existing history drives the changed slots: last time and suggestions come from each exercise\'s own records', { skip }, async () => {
  const { page, ctx, errors } = await app();
  /* one earlier record per exercise (as if logged in an older layout), then the new workouts pick them up */
  const r = await ev(page, () => {
    const mk = (id, w, r) => ({ id, w, r });
    const recs = [['seatcurl', 45, 10], ['ohtri', 25, 10], ['mpreacher', 30, 10], ['vbarpush', 35, 10], ['baycurl', 12.5, 10]];
    const day = 86400000; let t = Date.now() - 6 * day;
    for (const [id, w, n] of recs) {
      const rec = { id: Store.newId(), date: t, startedAt: t - 3600000, unit: 'kg', prog: 4, si: 0, name: { he: 'x', en: 'x' }, week: 1, blockId: S.blockId,
        items: [{ id, slot: id, sets: [mk(id, w, n), mk(id, w, n)].map((q) => ({ w: q.w, r: q.r, rir: 1, done: true })) }] };
      Store.put(rec); S.history.unshift(rec); t += 3600000;
    }
    S.week = 1; const out = {};
    for (const si of [0, 1, 2]) { startWorkout(si); for (const it of S.workout.items) if (['seatcurl', 'ohtri', 'mpreacher', 'vbarpush', 'baycurl'].includes(it.id)) out[it.id] = { w: it.sets[0].w, code: it.sug.code }; S.workout = null; }
    render(); return out;
  });
  assert.deepEqual(Object.keys(r).sort(), ['baycurl', 'mpreacher', 'ohtri', 'seatcurl', 'vbarpush']);
  for (const [id, w] of [['seatcurl', 45], ['ohtri', 25], ['mpreacher', 30], ['vbarpush', 35], ['baycurl', 12.5]]) {
    assert.ok(r[id].w >= w, `${id}: starts from its own last weight (${w} kg) or one step up, got ${r[id].w}`);
    assert.notEqual(r[id].code, 'first', `${id}: not treated as a first time`);
  }
  assert.deepEqual(errors, []); await ctx.close();
});
