/* Machine overhead triceps extension (10 Dec 2026), end to end in a real Chrome on the iPhone-app code path (FakeNative), Israel time:
 *  - one exercise id ('mohtri') offered as an alternative to every direct triceps exercise in the catalogue, in every program's swap sheet;
 *  - the same id, and so the same records and progression, wherever it is picked;
 *  - its equipment keeps the existing "not available" status until the person marks it; a machine step (pin gap) like other machines;
 *  - no default workout, prescribed set or weekly volume changes. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { FakeNative, REPO, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';
import { dec19 } from './program-dec19.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
async function app(prog = 4) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-10-31', '10:00'), native: new FakeNative(), lang: 'en', prog });
  await ev(o.page, (prog) => { switchProgram(S, prog); persist(); }, prog);
  return { ...o, ctx };
}
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
const parentHtml = () => { try { return execFileSync('git', ['-C', REPO, 'show', '296a3bc:public/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return null; } };
const DIRECT_TRICEPS = ['dbohtri', 'ohtri', 'pushdown', 'saohtri', 'sapushdown', 'skull', 'vbarpush'];

test('machine overhead triceps extension: one id, an alternative to every direct triceps exercise; equipment not confirmed; machine step; demo and cues', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const d = await ev(page, () => {
    const direct = Object.keys(X).filter((id) => id !== 'mohtri' && !X[id].historyOnly && !X[id].excluded && X[id].mus[0].length === 1 && X[id].mus[0][0] === 'triceps');
    return { direct: direct.sort(), missing: direct.filter((id) => !X[id].alts.includes('mohtri')), en: X.mohtri.en, alt: X.mohtri.alt, inc: X.mohtri.inc, rc: X.mohtri.rc, rir: X.mohtri.rir, mus: X.mohtri.mus,
      eq: X.mohtri.eq, eqSt: eqStatus(S, 'ohtrim'), avail: available(S, 'mohtri'), step: incKg(S, 'mohtri'), demo: !!DEMO3D.mohtri, cue: !!(X.mohtri.cue && X.mohtri.cue.en && X.mohtri.cue.he), avoid: !!(X.mohtri.avoid && X.mohtri.avoid.he),
      machines: Object.keys(X).filter((id) => X[id].eq.includes('ohtrim')), group: groupOf('mohtri') === groupOf('vbarpush'), warm: warmCount('mohtri'), primary: primaryOf('mohtri') && primaryOf('mohtri').id };
  });
  assert.deepEqual(d.direct, DIRECT_TRICEPS, 'the direct triceps exercises in the catalogue');
  assert.deepEqual(d.missing, [], 'every one of them offers the machine');
  assert.equal(d.en, 'Machine overhead triceps extension'); assert.equal(d.alt, true);
  assert.deepEqual(d.machines, ['mohtri'], 'one exercise id for the overhead triceps machine');
  assert.deepEqual(d.mus, [['triceps'], []]); assert.equal(d.rc, 'iso'); assert.equal(d.rir, '1 (last 0)'); assert.equal(d.group, true, 'listed with the other arm exercises'); assert.equal(d.warm, 0);
  assert.deepEqual(d.eq, ['ohtrim']); assert.equal(d.eqSt, 'na', 'equipment status unchanged: not confirmed at the gym'); assert.equal(d.avail, false);
  assert.equal(d.inc, 'mach'); assert.equal(d.step, null, 'a pin machine: its step is set once, on first use');
  assert.ok(d.demo && d.cue && d.avoid, '3D demonstration and how-to text in both languages'); assert.ok(d.primary);
  await ev(page, () => { S.machStep.mohtri = 5; }); assert.equal(await ev(page, () => incKg(S, 'mohtri')), 5);
  assert.equal(await ev(page, () => incKg(S, 'vbarpush')), null, 'its step is its own');
  assert.deepEqual(errors, []); await ctx.close();
});

test('every direct triceps slot in every program shows it in the swap sheet; once marked available, picking it anywhere uses the same records', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const slots = await ev(page, () => Object.entries(PROGRAMS).flatMap(([p, P]) => P.sessions.flatMap((s, si) => s.items.filter((i) => X[i.ex].mus[0].length === 1 && X[i.ex].mus[0][0] === 'triceps').map((i) => ({ p: +p, si, sid: s.id, ex: i.ex })))));
  assert.ok(slots.length >= 7, 'triceps slots in the 3-, 4- and 5-day programs');
  for (const sl of slots) {
    await ev(page, ({ p, si, ex }) => { switchProgram(S, p); startWorkout(si); S.workout.cur = S.workout.items.findIndex((i) => i.slot === ex); S.workoutOpen = true; render(); }, sl);
    await click(page, '[data-a="sheet"][data-v="swap"]');
    const rows = await page.locator('[data-a="swap-pick"]').evaluateAll((bs) => bs.map((b) => ({ v: b.dataset.v, dis: b.disabled })));
    assert.deepEqual(rows.filter((r) => r.v === 'mohtri'), [{ v: 'mohtri', dis: true }], `${sl.p}-day ${sl.sid}, ${sl.ex}: listed, not selectable while its equipment is "not available"`);
    await ev(page, () => { S.sheet = null; S.workout = null; S.workoutOpen = false; render(); });
  }
  /* the person marks the machine available (Settings → Equipment profile) → it can be picked; still never chosen by itself */
  await ev(page, () => { S.equip.ohtrim = 'conf'; persist(); switchProgram(S, 4); });
  assert.equal(await ev(page, () => slotExercise(S, 'vbarpush').id), 'vbarpush');
  await goTo(page, at('2026-11-01'));
  await ev(page, () => { startWorkout(0); S.workout.cur = S.workout.items.findIndex((i) => i.slot === 'vbarpush'); S.workoutOpen = true; render(); });
  await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, '[data-a="swap-pick"][data-v="mohtri"]');
  let it = await ev(page, () => { const x = S.workout.items[S.workout.cur]; return { id: x.id, slot: x.slot, sets: x.sets.length, reps: x.reps }; });
  assert.deepEqual(it, { id: 'mohtri', slot: 'vbarpush', sets: 4, reps: '8–12' }, 'Upper A: the slot keeps its 4 × 8–12 (4 sets since 19 Dec)');
  await ev(page, () => { S.workout.items.forEach((x) => { if (!x.id) return; x.sets.forEach((s) => { s.w = x.id === 'mohtri' ? 35 : (s.w > 0 ? s.w : 20); s.r = x.id === 'mohtri' ? 12 : (s.r || 10); s.done = true; }); }); finishWorkout(); S.summary = null; S.workoutOpen = false; render(); });
  /* the 5-day Push skull-crusher slot: the same exercise, the same records and suggestion */
  await ev(page, () => { switchProgram(S, 5); });
  await goTo(page, at('2026-11-04'));
  const si = await ev(page, () => PROGRAMS[5].sessions.findIndex((s) => s.id === 'Pu'));
  await ev(page, (si) => { startWorkout(si); S.workout.cur = S.workout.items.findIndex((i) => i.slot === 'skull'); S.workoutOpen = true; render(); }, si);
  await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, '[data-a="swap-pick"][data-v="mohtri"]');
  it = await ev(page, () => { const x = S.workout.items[S.workout.cur]; return { id: x.id, slot: x.slot, sets: x.sets.length, last: exposures(S.history, x.id).map((e) => e.it.sets.map((q) => `${q.w}x${q.r}`)), code: x.sug.code }; });
  assert.equal(it.id, 'mohtri'); assert.equal(it.slot, 'skull'); assert.equal(it.sets, 2, 'Push keeps its 2 sets');
  assert.deepEqual(it.last, [['35x12', '35x12', '35x12', '35x12']], 'the records from Upper A (its 4 sets since 19 Dec)');
  assert.equal(it.code, 'needStep', 'progression asks for the pin step before adding load (as every new machine does)');
  assert.equal((await page.locator('.lastl .lv').first().textContent()).replace(/\s+/g, ' ').trim(), '35×12 35×12 35×12 35×12');
  await ev(page, () => { S.machStep.mohtri = 5; S.workout = null; render(); startWorkout(PROGRAMS[5].sessions.findIndex((s) => s.id === 'Pu')); });
  /* (the person's standing slot choice is not changed by a one-workout swap) */
  assert.equal(await ev(page, () => S.workout.items.find((i) => i.slot === 'skull').id), 'skull');
  assert.deepEqual(errors, []); await ctx.close();
});

test('no default workout, prescribed set or weekly volume changes', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const now = await ev(page, () => ({ inProg: Object.values(PROGRAMS).some((P) => P.sessions.some((s) => s.items.some((i) => i.ex === 'mohtri'))),
    split: [3, 4, 5].map((p) => plannedSplit(p)), totals: [3, 4, 5].map((p) => PROGRAMS[p].total), sets: [3, 4, 5].map((p) => PROGRAMS[p].sessions.reduce((a, s) => a + sessSets(s), 0)),
    p3: JSON.stringify(PROGRAMS[3]), p5: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]),
    defaults: Object.values(PROGRAMS).flatMap((P) => P.sessions.flatMap((s) => s.items.map((i) => slotExercise(S, i.ex).id))).filter((x) => x === 'mohtri') }));
  assert.equal(now.inProg, false); assert.deepEqual(now.defaults, []);
  const old = parentHtml();
  if (old) {
    const s0 = await serve(testSite(old)); const c0 = await browser.newContext();
    const o = await openApp(browser, s0.url, { context: c0, time: at('2026-10-31', '10:00') });
    const was = await ev(o.page, () => ({ split: [3, 4, 5].map((p) => plannedSplit(p)), totals: [3, 4, 5].map((p) => PROGRAMS[p].total), sets: [3, 4, 5].map((p) => PROGRAMS[p].sessions.reduce((a, s) => a + sessSets(s), 0)),
      p3: JSON.stringify(PROGRAMS[3]), p5: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]) }));
    /* 3-day and 5-day: unchanged; 4-day: only the 19 Dec changes (+8 sets; per-muscle deltas checked exactly in phase7) */
    assert.deepEqual([now.split[0], now.split[2]], [was.split[0], was.split[2]], 'weekly direct and indirect sets per muscle, 3-day and 5-day');
    assert.deepEqual(now.totals, [was.totals[0], was.totals[1] + 8, was.totals[2]]); assert.deepEqual(now.sets, [was.sets[0], was.sets[1] + 8, was.sets[2]]);
    assert.equal(now.p3, was.p3); assert.equal(now.p5, was.p5); assert.deepEqual(JSON.parse(now.ua), dec19(was.ua)); assert.deepEqual(JSON.parse(now.ub), dec19(was.ub));
    await c0.close(); await s0.close();
  }
  assert.deepEqual(errors, []); await ctx.close();
});
