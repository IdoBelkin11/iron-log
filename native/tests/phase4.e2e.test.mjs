/* 10 Dec 2026 program updates, end to end in a real Chrome on the iPhone-app code path (FakeNative), Israel time:
 *  - the pec deck: the existing id 'pecdeck' is shown as "Pec Deck, Seated"; a separate exercise "Pec Deck, 45° Incline" (pecdeck45) is its
 *    first alternative; the two keep separate records, last-time lines, suggestions and machine steps; the swap sheet marks the one used last;
 *  - the confirmed 45° plate-loaded leg press (legpress45) appears only behind the squat slot's "Higher knee demand" flag, never by itself,
 *    rated like the squat; the old excluded 'legpress', the hack squat and the Bulgarian split squat stay out;
 *  - Lower A / Lower B: the RDL moved (same item) from Lower A to the first slot of Lower B; weekly sets per muscle unchanged;
 *  - data written by build 1.0 (18) still drives the RDL's and the seated pec deck's progression. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { FakeNative, REPO, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';
import { dec19, DEC19_TOTAL, DEC19_SETS, DEC19_MIN, LA4 } from './program-dec19.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
async function app(lang = 'en') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time: at('2026-10-31', '10:00'), native: new FakeNative(), lang, prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); });
  return { ...o, ctx };
}
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
const parentHtml = () => { try { return execFileSync('git', ['-C', REPO, 'show', '296a3bc:public/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return null; } };
/* start a session, open the given slot and (optionally) pick another exercise for it in the swap sheet, through the UI */
async function openSlot(page, si, slot, pick) {
  const i = await ev(page, ({ si, slot }) => { startWorkout(si); const k = S.workout.items.findIndex((it) => it.slot === slot); S.workout.cur = k; S.workoutOpen = true; render(); return k; }, { si, slot });
  if (pick) { await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, `[data-a="swap-pick"][data-v="${pick}"]`); }
  return i;
}
/* every set of the open workout done (the given exercise at w × r, others at 20 × 10), then the app's own finish */
const finishAll = (page, id, w, r) => ev(page, ({ id, w, r }) => {
  S.workout.items.forEach((it) => { if (!it.id) return; it.sets.forEach((s) => { if (it.id === id) { s.w = w; s.r = r; } else { s.w = s.w > 0 ? s.w : 20; s.r = s.r || 10; } s.done = true; }); });
  finishWorkout(); S.summary = null; S.sheet = null; S.workoutOpen = false; S.tab = 'today'; render();
}, { id, w, r });
const swapRows = (page) => page.locator('[data-a="swap-pick"]').evaluateAll((bs) => bs.map((b) => ({ v: b.dataset.v, knee: !!b.closest('details.kneeflag'), last: !!b.querySelector('[data-k="lastused"]') })));

test('pec deck: "Pec Deck, Seated" keeps its id; "Pec Deck, 45° Incline" is a separate exercise and its first alternative; Upper A unchanged', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const d = await ev(page, () => ({ seated: X.pecdeck.en, inc: X.pecdeck45.en, incHe: X.pecdeck45.he, alts: X.pecdeck.alts, eq: X.pecdeck45.eq, avail: available(S, 'pecdeck45'),
    mus: X.pecdeck45.mus, inc45: X.pecdeck45.inc, ua: PROGRAMS[4].sessions[0].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`), ids: Object.keys(X).filter((k) => X[k].fam === 'pecdeck') }));
  assert.equal(d.seated, 'Pec Deck, Seated'); assert.equal(d.inc, 'Pec Deck, 45° Incline'); assert.ok(d.incHe.includes('45°'));
  assert.deepEqual(d.alts, ['pecdeck45', 'crossover', 'lowcablefly', 'dbfly'], '45° first; the existing alternatives kept, in order');
  assert.deepEqual(d.eq, ['pecdeck45m']); assert.equal(d.avail, true); assert.deepEqual(d.mus, [['chest'], ['fdelt']]); assert.equal(d.inc45, 'mach');
  assert.deepEqual(d.ids.sort(), ['pecdeck', 'pecdeck45'], 'exactly two pec deck machines (one family), two ids');
  assert.ok(d.ua.includes('pecdeck:2:8–12'), 'Upper A still prescribes the seated pec deck 2 × 8–12');
  const old = parentHtml();
  if (old) {   /* every session of every program is exactly as it was at 296a3bc, except Lower A and Lower B of the 4-day program, and Upper A / Upper B only by the 19 Dec changes */
    const s0 = await serve(testSite(old)); const c0 = await browser.newContext();
    const o = await openApp(browser, s0.url, { context: c0, time: at('2026-10-31', '10:00') });
    const was = await ev(o.page, () => ({ p3: JSON.stringify(PROGRAMS[3]), p5: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]) }));
    const now = await ev(page, () => ({ p3: JSON.stringify(PROGRAMS[3]), p5: JSON.stringify(PROGRAMS[5]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]) }));
    assert.deepEqual({ p3: now.p3, p5: now.p5 }, { p3: was.p3, p5: was.p5 }, '3-day and 5-day unchanged');
    assert.deepEqual(JSON.parse(now.ua), dec19(was.ua), 'Upper A: only the 19 Dec changes'); assert.deepEqual(JSON.parse(now.ub), dec19(was.ub), 'Upper B: only the 19 Dec changes');
    await c0.close(); await s0.close();
  }
  assert.deepEqual(errors, []); await ctx.close();
});

test('pec deck variations keep separate records, last time, suggestions and machine steps; the swap sheet marks the one used last', { skip }, async () => {
  const { page, ctx, errors } = await app();
  /* week 1: no history yet → nothing marked; the swap list is seated, 45°, then the existing alternatives */
  await goTo(page, at('2026-11-01'));
  await openSlot(page, 0, 'pecdeck');
  await click(page, '[data-a="sheet"][data-v="swap"]');
  let rows = await swapRows(page);
  assert.deepEqual(rows.map((r) => r.v), ['pecdeck', 'pecdeck45', 'crossover', 'lowcablefly', 'dbfly']); assert.ok(rows.every((r) => !r.last && !r.knee));
  await click(page, '[data-a="sheet-close"]');
  await finishAll(page, 'pecdeck', 40, 12);                       /* seated: 40 × 12 */
  /* week 2: the 45° machine, picked in the swap sheet → its own empty history, its own step */
  await goTo(page, at('2026-11-08'));
  await openSlot(page, 0, 'pecdeck', 'pecdeck45');
  let s = await ev(page, () => { const it = S.workout.items[S.workout.cur]; return { id: it.id, slot: it.slot, sets: it.sets.length, reps: it.reps, sug: it.sug.code, w: it.sug.w }; });
  assert.deepEqual({ id: s.id, slot: s.slot, sets: s.sets, reps: s.reps }, { id: 'pecdeck45', slot: 'pecdeck', sets: 2, reps: '8–12' }, 'the slot keeps its 2 × 8–12');
  assert.notEqual(s.w, 40, 'the seated weight is not carried over to the 45° machine');
  assert.equal((await page.locator('.lastl .lv').first().textContent()).trim(), '—', 'no last time on the 45° machine yet');
  await ev(page, () => { S.machStep.pecdeck = 2.5; });
  assert.equal(await ev(page, () => incKg(S, 'pecdeck45')), null, 'machine step is per machine'); assert.equal(await ev(page, () => incKg(S, 'pecdeck')), 2.5);
  await finishAll(page, 'pecdeck45', 30, 10);                     /* 45°: 30 × 10 */
  const recs = await ev(page, () => ({ seated: exposures(S.history, 'pecdeck').map((e) => e.it.sets.map((q) => `${q.w}x${q.r}`)), inc: exposures(S.history, 'pecdeck45').map((e) => e.it.sets.map((q) => `${q.w}x${q.r}`)) }));
  assert.deepEqual(recs, { seated: [['40x12', '40x12']], inc: [['30x10', '30x10']] }, 'each machine has only its own records');
  /* week 3: the slot starts on the seated pec deck again, from the seated history; the 45° one is marked as used last */
  await goTo(page, at('2026-11-15'));
  await openSlot(page, 0, 'pecdeck');
  s = await ev(page, () => { const it = S.workout.items[S.workout.cur]; return { id: it.id, w: it.sug.w, code: it.sug.code }; });
  assert.equal(s.id, 'pecdeck'); assert.equal(s.code, 'up'); assert.equal(s.w, 42.5, 'seated: top of the range → +2.5 from 40 (its own step), not from 30');
  assert.equal((await page.locator('.lastl .lv').first().textContent()).replace(/\s+/g, ' ').trim(), '40×12 40×12');
  await click(page, '[data-a="sheet"][data-v="swap"]');
  rows = await swapRows(page);
  assert.deepEqual(rows.filter((r) => r.last).map((r) => r.v), ['pecdeck45'], '"Last used" on the 45° machine only');
  assert.equal(await page.locator('[data-k="lastused"]').first().textContent(), 'Last used');
  await click(page, '[data-a="swap-pick"][data-v="pecdeck45"]');
  s = await ev(page, () => { const it = S.workout.items[S.workout.cur]; return { id: it.id, w: it.sug.w }; });
  assert.equal(s.id, 'pecdeck45'); assert.equal((await page.locator('.lastl .lv').first().textContent()).replace(/\s+/g, ' ').trim(), '30×10 30×10', 'the 45° last time');
  /* back to the seated machine for this workout, logged → now the seated one is marked */
  await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, '[data-a="swap-pick"][data-v="pecdeck"]');
  await finishAll(page, 'pecdeck', 42.5, 10);
  await goTo(page, at('2026-11-22'));
  await openSlot(page, 0, 'pecdeck');
  await click(page, '[data-a="sheet"][data-v="swap"]');
  rows = await swapRows(page);
  assert.deepEqual(rows.filter((r) => r.last).map((r) => r.v), ['pecdeck']);
  /* nothing mixed: the 45° records are still exactly the one 45° workout */
  assert.deepEqual(await ev(page, () => exposures(S.history, 'pecdeck45').length), 1);
  assert.deepEqual(await ev(page, () => exposures(S.history, 'pecdeck').map((e) => e.it.sets[0].w)), [42.5, 40]);
  assert.deepEqual(errors, []); await ctx.close();
});

test('45° plate-loaded leg press: only behind the squat\'s "Higher knee demand" flag, rated like the squat; excluded machines stay out', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const d = await ev(page, () => ({ en: X.legpress45.en, eq: X.legpress45.eq, eqSt: eqStatus(S, 'legpress45pl'), avail: available(S, 'legpress45'),
    alts: X.squat.alts, knee: X.squat.altsKnee, oldExcl: !!X.legpress.excluded, oldEq: eqStatus(S, 'legpress'), rate: KNEE.legpress45, squatRate: KNEE.squat,
    inProgram: Object.values(PROGRAMS).some((p) => p.sessions.some((s) => s.items.some((i) => ['legpress45', 'legpress', 'hack'].includes(i.ex)))),
    slot: slotExercise(S, 'squat').id, inAnyAlts: Object.keys(X).filter((k) => (X[k].alts || []).includes('legpress45') || ((X[k].altsKnee || []).includes('legpress45') && k !== 'squat')) }));
  assert.equal(d.en, '45° Plate-Loaded Leg Press'); assert.deepEqual(d.eq, ['legpress45pl']); assert.equal(d.eqSt, 'conf'); assert.equal(d.avail, true);
  assert.ok(d.knee.includes('legpress45') && d.knee.includes('pendsquat'), 'listed with the existing knee-flagged options');
  assert.ok(!d.alts.includes('legpress45'), 'not among the ordinary alternatives');
  assert.ok(!d.knee.includes('hack') && !d.knee.includes('bss') && !d.knee.includes('legpress'), 'hack squat, Bulgarian split squat and the old leg press stay out');
  assert.equal(d.oldExcl, true); assert.equal(d.oldEq, 'excl');
  assert.equal(d.rate, d.squatRate, 'rated like the squat, not as easier on the knee');
  assert.equal(d.inProgram, false, 'no program prescribes it'); assert.equal(d.slot, 'squat', 'never picked automatically'); assert.deepEqual(d.inAnyAlts, []);
  /* in the workout: the squat's swap sheet shows it only inside the flagged section, with the warning */
  await goTo(page, at('2026-11-02'));
  await openSlot(page, 1, 'squat');
  await click(page, '[data-a="sheet"][data-v="swap"]');
  const rows = await swapRows(page);
  assert.deepEqual(rows.filter((r) => r.v === 'legpress45'), [{ v: 'legpress45', knee: true, last: false }]);
  assert.equal(await page.locator('details.kneeflag summary').textContent(), await ev(page, () => t('kneeFlagTitle')));
  assert.equal(await page.locator('details.kneeflag .note').textContent(), await ev(page, () => t('kneeFlagNote')));
  await page.locator('details.kneeflag summary').click(); await tick(page, 60);
  await click(page, '[data-a="swap-pick"][data-v="legpress45"]');
  const it = await ev(page, () => { const x = S.workout.items[0]; return { id: x.id, slot: x.slot, sets: x.sets.length, reps: x.reps }; });
  assert.deepEqual(it, { id: 'legpress45', slot: 'squat', sets: 4, reps: '5–8' }, 'replaces the squat for this workout only; the slot keeps 4 × 5–8');
  assert.deepEqual(await ev(page, () => PROGRAMS[4].sessions[1].items[0].ex), 'squat');
  assert.deepEqual(errors, []); await ctx.close();
});

test('Lower A / Lower B: the RDL moved to the start of Lower B, once in the week; sets, weekly muscle volume and times', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const p = await ev(page, () => ({ la: PROGRAMS[4].sessions[1].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`), lb: PROGRAMS[4].sessions[3].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`),
    rdl: PROGRAMS[4].sessions.flatMap((s) => s.items.filter((i) => i.ex === 'rdl').map((i) => [s.id, s.items.indexOf(i), JSON.stringify(i)])),
    sets: PROGRAMS[4].sessions.map(sessSets), min: PROGRAMS[4].sessions.map((s) => sessMinutes(S, s)), total: PROGRAMS[4].total, split: plannedSplit(4) }));
  assert.deepEqual(p.la, LA4);
  assert.deepEqual(p.lb, ['rdl:3:6–10', 'legext:4:10–15', 'hipabd:3:10–15', 'lyingcurl:3:8–12', 'calf:4:8–12', 'hlr:3:10–15']);
  assert.equal(p.rdl.length, 1, 'one RDL in the week'); assert.deepEqual(p.rdl[0].slice(0, 2), ['LB', 0], 'first in Lower B');
  assert.deepEqual(p.sets, DEC19_SETS); assert.equal(p.total, DEC19_TOTAL); assert.deepEqual(p.min, DEC19_MIN);
  const old = parentHtml();
  if (old) {   /* the RDL item itself is exactly that of 296a3bc; weekly sets per muscle and totals differ from 296a3bc only by the 19 Dec changes (checked exactly in phase7) */
    const s0 = await serve(testSite(old)); const c0 = await browser.newContext();
    const o = await openApp(browser, s0.url, { context: c0, time: at('2026-10-31', '10:00') });
    const was = await ev(o.page, () => ({ rdl: JSON.stringify(PROGRAMS[4].sessions[1].items.find((i) => i.ex === 'rdl')), split: plannedSplit(4), total: PROGRAMS[4].total,
      sets: PROGRAMS[4].sessions.reduce((a, s) => a + sessSets(s), 0) }));
    assert.equal(p.rdl[0][2], was.rdl, 'the same RDL item (sets, reps, options), moved');
    assert.equal(p.total, was.total + 8); assert.equal(p.sets.reduce((a, b) => a + b, 0), was.sets + 8);
    await c0.close(); await s0.close();
  }
  /* the workouts themselves: Lower B starts with the RDL and its warm-ups; Lower A has none */
  await goTo(page, at('2026-11-02'));
  let w = await ev(page, () => { startWorkout(1); const r = S.workout.items.map((i) => i.id); S.workout = null; return r; });
  assert.deepEqual(w, ['squat', 'legext', 'hipadd', 'seatcurl', 'calf', 'crunch']);
  w = await ev(page, () => { startWorkout(3); const r = { ids: S.workout.items.map((i) => i.id), warm: warmCount(S.workout.items[0].id), rest: S.workout.items[0].id && X.rdl.rc }; S.workout = null; return r; });
  assert.deepEqual(w.ids, ['rdl', 'legext', 'hipabd', 'lyingcurl', 'calf', 'hlr']); assert.equal(w.warm, 3); assert.equal(w.rest, 'mid');
  assert.deepEqual(errors, []); await ctx.close();
});

test('existing history: build 1.0 (18) records keep driving the RDL (now in Lower B) and the seated pec deck; nothing goes to the 45° machine', { skip }, async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/build18-storage.json', import.meta.url), 'utf8'));
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  await ctx.addInitScript((st) => { if (localStorage.getItem('__fixture')) return; for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); localStorage.setItem('__fixture', '1'); }, fx.storage);
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: fx.at + 15 * 60000, native: new FakeNative(), onboard: false });
  await tick(page, 3500);
  assert.equal(await page.evaluate(() => localStorage.getItem('ironlog.v2.records')), fx.storage['ironlog.v2.records'], 'records byte-identical');
  const r = await ev(page, () => {
    const out = { rdl: exposures(S.history, 'rdl').length, seated: exposures(S.history, 'pecdeck').length, inc: exposures(S.history, 'pecdeck45').length, n: S.history.length };
    const draft = S.workout; S.workout = null;
    startWorkout(3); const rd = S.workout.items[0]; out.lb = { id: rd.id, code: rd.sug.code, w: rd.sug.w, last: exposures(S.history, 'rdl')[0].it.sets.map((q) => q.w) }; S.workout = null;
    startWorkout(0); const pd = S.workout.items.find((i) => i.slot === 'pecdeck'); out.ua = { id: pd.id, code: pd.sug.code, w: pd.sug.w, last: exposures(S.history, 'pecdeck')[0].it.sets.map((q) => q.w) };
    out.lastUsed = lastUsedInFamily(S.history, ['pecdeck', ...X.pecdeck.alts]); S.workout = draft; render(); return out; });
  assert.ok(r.rdl > 0 && r.seated > 0, 'the fixture holds RDL and pec deck workouts'); assert.equal(r.inc, 0);
  assert.equal(r.lb.id, 'rdl'); assert.notEqual(r.lb.code, 'intro'); assert.ok(r.lb.w > 0 && Math.abs(r.lb.w - Math.max(...r.lb.last)) <= 10, 'RDL suggestion follows its old (Lower A) records');
  assert.equal(r.ua.id, 'pecdeck'); assert.notEqual(r.ua.code, 'intro'); assert.ok(r.ua.w > 0 && Math.abs(r.ua.w - Math.max(...r.ua.last)) <= 10, 'seated pec deck suggestion follows its old records');
  assert.equal(r.lastUsed, 'pecdeck', 'old pec deck records belong to the seated machine');
  assert.equal(await page.evaluate(() => localStorage.getItem('ironlog.v2.records')), fx.storage['ironlog.v2.records'], 'still byte-identical');
  assert.deepEqual(errors, []); await ctx.close();
});
