/* Phase Two (approved 30 Nov 2026), end to end in a real Chrome on the iPhone-app code path (FakeNative), Israel time:
 *  - set delete (swipe → Delete, Hebrew and English) with a 6 s Undo; counts, progress, Live Activity; deleted sets are not saved;
 *  - the per-exercise weight step (chip in the Weight column): + and −, entered/saved weights untouched, saved and exported,
 *    the suggested jump follows it, defaults unchanged;
 *  - the 4-day program as changed in Phase Three (1 Dec 2026) and on 10 Dec 2026 (the RDL moved to the start of Lower B): Lower A squat 4
 *    sets, then the leg extension, the lying leg curl; Lower B RDL first, then the leg extension 4 sets (quads 11 direct sets a week);
 *    never twice in one workout; 3-day and 5-day unchanged;
 *    rotation, blocks and deload unchanged;
 *  - completion: one PR per exercise, the factual headline order, "vs last time", deload/re-entry without comparisons, confetti rule;
 *  - live PR badge; Coach notes with too little and with enough data; exercise list; weekly working sets (deload marked);
 *  - one font (system), no web-font request; the Live Activity uses the same system font design;
 *  - backward compatibility: storage written by build 1.0 (18) (fixtures/build18-storage.json, produced by running commit 8704725)
 *    loads unchanged: records byte-identical, settings, program position, block week, the open workout. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { FakeNative, IOS, PUBLIC, REPO, click, ev, findChrome, openApp, serve, testSite, tick } from './helpers.mjs';
import { dec19, DEC19_TOTAL, DEC19_SETS, DEC19_MIN, UA4, UB4, LA4 } from './program-dec19.mjs';

const chrome = await findChrome();
const skip = chrome ? false : 'no Chrome/Chromium found (set CHROME_PATH)';
let browser, cur;
before(async () => { if (skip) return; browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); cur = await serve(testSite()); });
after(async () => { if (browser) await browser.close(); if (cur) await cur.close(); });

const at = (d, hm = '19:00') => Date.parse(`${d}T${hm}:00+02:00`);
async function app(lang = 'en', time = at('2026-10-31', '10:00'), native = new FakeNative()) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  const o = await openApp(browser, cur.url, { context: ctx, time, native, lang, prog: 4 });
  await ev(o.page, () => { switchProgram(S, 4); persist(); });
  return { ...o, ctx, native };
}
const goTo = async (page, ts) => { await page.clock.pauseAt(ts); await tick(page, 60); };
/* one whole session through the app's own start and finish code; o.ex[id] = { w, r } per exercise, o.w / o.r for all */
const log = (page, si, o = {}) => ev(page, ({ si, o }) => {
  startWorkout(si);
  S.workout.items.forEach((it) => { if (!it.id) return; const x = (o.ex && o.ex[it.id]) || {}; it.sets.forEach((s) => { const w = x.w != null ? x.w : o.w; const r = x.r != null ? x.r : o.r; if (w != null) s.w = w; else if (!(s.w > 0)) s.w = 20; if (r != null) s.r = r; s.done = true; }); });
  finishWorkout(); const sm = S.summary; S.summary = null; S.sheet = null; S.tab = 'today'; S.workoutOpen = false; render();
  return { head: sm.head, prs: sm.prs, cmp: sm.cmp, light: sm.light, celebrate: sm.celebrate, weekDone: sm.weekDone };
}, { si, o });
const WEEKS = [['2026-11-01', '2026-11-02', '2026-11-04', '2026-11-05'], ['2026-11-08', '2026-11-09', '2026-11-11', '2026-11-12'], ['2026-11-15', '2026-11-16', '2026-11-18', '2026-11-19'],
  ['2026-11-22', '2026-11-23', '2026-11-25', '2026-11-26'], ['2026-11-29', '2026-11-30', '2026-12-02', '2026-12-03'], ['2026-12-06', '2026-12-07', '2026-12-09', '2026-12-10']];
const html18 = () => { try { return execFileSync('git', ['-C', REPO, 'show', '8704725:public/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return null; } };

/* ---------------- program ---------------- */
test('4-day program (Phase Three, RDL moved 10 Dec, 19 Dec changes): Lower A squat 4 + leg extension + seated curl; Lower B RDL first, leg extension 4; 3-day and 5-day unchanged', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const p = await ev(page, () => ({
    la: PROGRAMS[4].sessions[1].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`), lb: PROGRAMS[4].sessions[3].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`),
    ua: PROGRAMS[4].sessions[0].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`), ub: PROGRAMS[4].sessions[2].items.map((i) => `${i.ex}:${i.sets}:${i.reps}`),
    total: PROGRAMS[4].total, sets: PROGRAMS[4].sessions.map(sessSets), min: PROGRAMS[4].sessions.map((s) => sessMinutes(S, s)),
    quads: plannedSplit(4).d.quads, five: JSON.stringify(PROGRAMS[5]), three: JSON.stringify(PROGRAMS[3]) }));
  assert.deepEqual(p.la, LA4);
  assert.deepEqual(p.lb, ['rdl:3:6–10', 'legext:4:10–15', 'hipabd:3:10–15', 'lyingcurl:3:8–12', 'calf:4:8–12', 'hlr:3:10–15']);
  assert.deepEqual(p.ua, UA4); assert.deepEqual(p.ub, UB4, '19 Dec: Upper B trains the triceps with the overhead extension; the pushdown is Upper A\'s');
  assert.equal(p.total, DEC19_TOTAL); assert.deepEqual(p.sets, DEC19_SETS); assert.equal(p.quads, 11, '11 direct quad sets a week (squat 4 + leg extension 3 + 4)');
  assert.deepEqual(p.min, DEC19_MIN);
  const old = html18();
  if (old) {   /* the 3-day and 5-day programs are exactly those of build 18 */
    const s18 = await serve(testSite(old)); const c18 = await browser.newContext();
    const o = await openApp(browser, s18.url, { context: c18, time: at('2026-11-29', '10:00') });
    const q = await ev(o.page, () => ({ five: JSON.stringify(PROGRAMS[5]), three: JSON.stringify(PROGRAMS[3]), ua: JSON.stringify(PROGRAMS[4].sessions[0]), ub: JSON.stringify(PROGRAMS[4].sessions[2]) }));
    assert.equal(p.five, q.five, '5-day program unchanged'); assert.equal(p.three, q.three, '3-day program unchanged');
    /* Upper A and Upper B: build 18's sessions with exactly the 19 Dec changes, nothing else */
    assert.deepEqual(await ev(page, () => PROGRAMS[4].sessions[0]), dec19(q.ua)); assert.deepEqual(await ev(page, () => PROGRAMS[4].sessions[2]), dec19(q.ub));
    await c18.close(); await s18.close();
  }
  /* the workout itself */
  await goTo(page, at('2026-11-30'));
  const w = await ev(page, () => { startWorkout(1); return S.workout.items.map((i) => `${i.id}:${i.sets.length}`); });
  assert.deepEqual(w, ['squat:4', 'legext:3', 'hipadd:3', 'seatcurl:3', 'calf:4', 'crunch:3']);
  await ev(page, () => { S.workout = null; render(); });
  assert.deepEqual(errors, []); await ctx.close();
});

test('the added leg extension is never done twice: squat slot swapped (next block) or swapped in the workout', { skip }, async () => {
  const { page, ctx, errors } = await app();
  await goTo(page, at('2026-11-30'));
  /* a standing swap of the squat slot to the leg extension: Lower A has it once, with the time estimate of that case */
  const a = await ev(page, () => { S.slotSwap.squat = 'legext'; const s = PROGRAMS[4].sessions[1]; startWorkout(1);
    const r = { ids: S.workout.items.map((i) => i.id), min: sessMinutes(S, s), sets: sessSets(s), quads: muscleSplit(s.items.filter((i) => !dupSlot(S, s, i)).map((i) => [slotExercise(S, i.ex).id, i.sets])).d.quads };
    S.workout = null; delete S.slotSwap.squat; render(); return r; });
  assert.deepEqual(a.ids, ['legext', 'hipadd', 'seatcurl', 'calf', 'crunch']); assert.equal(a.ids.filter((x) => x === 'legext').length, 1);
  assert.equal(a.min, 47); assert.equal(a.sets, 17); assert.equal(a.quads, 4);
  /* in the open workout: the squat swapped to the leg extension → the added slot steps aside; swapped back → it returns */
  await ev(page, () => { startWorkout(1); S.workout.cur = 0; render(); });
  await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, '[data-a="swap-pick"][data-v="legext"]');
  let st = await ev(page, () => S.workout.items.map((i) => `${i.id}:${i.why || ''}`));
  assert.deepEqual(st.slice(0, 3), ['legext:', 'null:dup', 'hipadd:']);
  await click(page, '[data-a="sheet"][data-v="swap"]'); await click(page, '[data-a="swap-pick"][data-v="squat"]');
  st = await ev(page, () => S.workout.items.map((i) => `${i.id}:${i.sets.length}`));
  assert.deepEqual(st.slice(0, 3), ['squat:4', 'legext:3', 'hipadd:3']);
  await ev(page, () => { S.workout = null; render(); });
  assert.deepEqual(errors, []); await ctx.close();
});

test('rotation, 4/4 weeks, block weeks and the deload are unchanged with the new Lower sessions', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const seen = [];
  for (let k = 0; k < 6; k++) for (let i = 0; i < 4; i++) {
    await goTo(page, at(WEEKS[k][i]));
    const pre = await ev(page, () => ({ next: PROGRAMS[S.prog].sessions[nextPlan().si].en, week: S.week, block: S.blockId }));
    const r = await log(page, null);
    seen.push(`${pre.next}@${pre.block}.${pre.week}`);
    if (i === 3) assert.deepEqual(r.weekDone, { done: 4, n: 4 });
  }
  assert.deepEqual(seen.filter((x, k) => k % 4 === 0).map((x) => x.split('@')[1]), ['1.1', '1.2', '1.3', '1.4', '1.5', '2.1']);
  assert.ok(seen.every((x, k) => x.startsWith(['Upper A', 'Lower A', 'Upper B', 'Lower B'][k % 4])), seen.join(' '));
  /* the deload week (block week 5) halves the sets, the added leg extension included (3 → 2) */
  const dl = await ev(page, () => S.history.find((w) => w.deload && w.name.en === 'Lower A').items.map((i) => `${i.id}:${i.sets.length}`));
  assert.ok(dl.includes('legext:2'), dl.join(' '));
  assert.deepEqual(errors, []); await ctx.close();
});

/* ---------------- removing an added set (⊖) + undo ---------------- */
/* Only a set added with "+ Add set" shows ⊖ and can be removed; a prescribed set never can, by any route. No swipe. */
const rowsInfo = (page) => page.evaluate(() => [...document.querySelectorAll('.sets > .set:not(.drop)')].map((r) => {
  const b = r.querySelector('[data-k="setdel"]'); const rb = r.getBoundingClientRect(); const bb = b && b.getBoundingClientRect();
  return { del: !!b, side: bb ? (bb.left + bb.width / 2 > rb.left + rb.width / 2 ? 'right' : 'left') : null, hit: bb ? Math.round(Math.min(bb.width, bb.height)) : 0 }; }));
for (const lang of ['he', 'en']) {
  test(`remove an added set with ⊖ (${lang === 'he' ? 'Hebrew, right-to-left' : 'English'}): prescribed sets never; counts, Live Activity, Undo, not saved`, { skip }, async () => {
    const n = new FakeNative(); const { page, ctx, errors } = await app(lang, at('2026-11-29', '10:00'), n);
    await ev(page, () => { startWorkout(0); S.workout.items[0].sets.forEach((s) => { s.w = 50; s.r = 8; }); render(); });
    /* prescribed sets: no control at all, and no swipe */
    assert.deepEqual((await rowsInfo(page)).map((r) => r.del), [false, false, false]);
    assert.equal(await page.locator('.swrow, .swdel').count(), 0, 'the swipe and its hidden button are gone');
    const box = await page.locator('.sets > .set').nth(1).boundingBox();
    await page.mouse.move(box.x + 200, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 80, box.y + box.height / 2, { steps: 8 }); await page.mouse.up(); await tick(page, 200);
    assert.equal(await ev(page, () => S.workout.items[0].sets.length), 3, 'a sideways drag removes nothing');
    /* any other route to a prescribed set is refused: a crafted button, a forged mark on a prescribed set */
    await page.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'set-del'; b.dataset.i = '0'; b.id = 'forged'; b.textContent = 'remove'; document.querySelector('.sets').append(b); });
    await page.locator('#forged').click(); await tick(page, 60);
    await ev(page, () => { S.workout.items[0].sets[1].added = true; render(); });
    assert.deepEqual((await rowsInfo(page)).map((r) => r.del), [false, false, false], 'a prescribed set with a forged mark still shows no ⊖');
    await page.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'set-del'; b.dataset.i = '1'; b.id = 'forged2'; b.textContent = 'remove'; document.querySelector('.sets').append(b); });
    await page.locator('#forged2').click(); await tick(page, 60);
    assert.equal(await ev(page, () => S.workout.items[0].sets.length), 3, 'prescribed sets cannot be removed');
    assert.equal(await ev(page, () => S.toast), null);
    await ev(page, () => { delete S.workout.items[0].sets[1].added; render(); });
    /* add two sets: only they show ⊖, on the row's leading corner, with a full touch area */
    await click(page, '[data-a="tick"][data-i="0"]'); await click(page, '[data-a="rest-skip"]');
    await click(page, '[data-a="addset"]'); await click(page, '[data-a="addset"]');
    let rows = await rowsInfo(page);
    assert.deepEqual(rows.map((r) => r.del), [false, false, false, true, true]);
    assert.equal(rows[3].side, lang === 'he' ? 'right' : 'left', 'leading corner: right in Hebrew, left in English');
    assert.ok(rows[3].hit >= 44, `touch area ${rows[3].hit} px`);
    assert.match(await page.locator('[data-k="setdel"]').first().getAttribute('aria-label'), lang === 'he' ? /הסרת סט 4/ : /Remove set 4/);
    await ev(page, () => { const it = S.workout.items[0]; it.sets[3].w = 60; it.sets[3].r = 10; render(); });
    await click(page, '[data-a="tick"][data-i="3"]'); await click(page, '[data-a="rest-skip"]');
    const t0 = await ev(page, () => totals(S.workout));
    /* remove the ticked added set 4 */
    await click(page, '[data-k="setdel"][data-i="3"]');
    let st = await ev(page, () => ({ sets: S.workout.items[0].sets.map((s) => `${s.w}x${s.r}:${s.done}:${!!s.added}`), t: totals(S.workout), sub: document.querySelector('.wk-title .sub').textContent, quiet: !!document.querySelector('.toast.quiet .toast-act') }));
    assert.deepEqual(st.sets, ['50x8:true:false', '50x8:false:false', '50x8:false:false', '60x8:false:true'], 'the prescribed sets and the other added set remain (ticking set 4 carried its 60 kg forward, as always)');
    assert.deepEqual(st.t, { d: t0.d - 1, n: t0.n - 1 }); assert.match(st.sub, new RegExp(`${t0.d - 1}/${t0.n - 1}`)); assert.ok(st.quiet, 'a small Undo note');
    assert.match(n.liveCalls().at(-1).opts.state.detail, lang === 'he' ? /2.*4/ : /Set 2 of 4/, 'Live Activity follows the new count');
    /* Undo (within 6 s) restores that exact set, in its place */
    await tick(page, 5500); await click(page, '.toast-act');
    st = await ev(page, () => ({ s: S.workout.items[0].sets[3], n: S.workout.items[0].sets.length, t: totals(S.workout) }));
    assert.deepEqual({ w: st.s.w, r: st.s.r, done: st.s.done, added: st.s.added }, { w: 60, r: 10, done: true, added: true }); assert.equal(st.n, 5); assert.deepEqual(st.t, t0);
    /* remove both added sets; the note goes away by itself after 6 s */
    await click(page, '[data-k="setdel"][data-i="4"]'); await click(page, '[data-k="setdel"][data-i="3"]');
    assert.equal(await ev(page, () => S.workout.items[0].sets.length), 3);
    await tick(page, 6200); assert.equal(await ev(page, () => S.toast), null);
    /* save: removed sets are not in the record; the record keeps its format (no mark) */
    await click(page, '[data-a="addset"]'); await click(page, '[data-a="tick"][data-i="3"]');
    await ev(page, () => { finishWorkout(); render(); });
    const rec = await ev(page, () => S.history[0].items[0]);
    assert.equal(rec.sets.length, 2); assert.equal(rec.presc, 3); assert.deepEqual(Object.keys(rec.sets[1]).sort(), ['drop', 'r', 'rir', 'w']);
    assert.deepEqual(errors, []); await ctx.close();
  });
}
test('an added set without the mark (open workout from an older build) is not removable; deload: only the added set', { skip }, async () => {
  const { page, ctx, errors } = await app();
  await ev(page, () => { startWorkout(0); S.workout.items[0].sets.push({ w: 40, r: 8, rir: null, done: false, drop: null }); render(); });
  assert.equal(await page.locator('[data-k="setdel"]').count(), 0, 'unmarked: kept as it is');
  await ev(page, () => { S.workout = null; S.week = 5; persist(); startWorkout(0); render(); });
  assert.equal(await ev(page, () => S.workout.items[0].presc), 2, 'deload halves the prescription (3 → 2)');
  await click(page, '[data-a="addset"]');
  assert.deepEqual((await rowsInfo(page)).map((r) => r.del), [false, false, true]);
  await click(page, '[data-k="setdel"]'); assert.equal(await ev(page, () => S.workout.items[0].sets.length), 2);
  assert.deepEqual(errors, []); await ctx.close();
});

/* ---------------- weight step ---------------- */
test('weight step per exercise: chip → sheet, + and − use it, entered weights untouched, saved, exported, jump follows it', { skip }, async () => {
  const { page, ctx, errors } = await app();
  await goTo(page, at('2026-11-30'));
  await ev(page, () => { S.comfort.squat = { st: 'ok', since: 0 }; S.comfort.legext = { st: 'ok', since: 0 }; persist(); });   /* past the squat's comfort introduction */
  await ev(page, () => { startWorkout(1); S.workout.cur = 0; S.workout.items[0].sets.forEach((s, i) => { s.w = 100 + i; }); render(); });   /* squat (barbell, lower body) */
  assert.equal((await page.locator('[data-k="stepchip"]').textContent()).trim(), '±2.5', 'Phase Three: the back squat has its own default, 2.5 kg');
  await click(page, '[data-a="w+"][data-i="0"]'); assert.equal(await ev(page, () => S.workout.items[0].sets[0].w), 102.5);
  await click(page, '[data-k="stepchip"]');
  const opts = await page.locator('[data-k="stepopts"] [data-a="step-set"]').evaluateAll((b) => b.map((x) => x.dataset.v));
  assert.deepEqual(opts, ['0.5', '1', '1.25', '2', '2.5', '5']);
  assert.equal(await page.locator('[data-k="stepopts"] [data-a="step-set"][data-v="2.5"] .stepdef').count(), 1, '2.5 is marked as the default');
  await click(page, '[data-a="step-set"][data-v="5"]');
  assert.deepEqual(await ev(page, () => S.workout.items[0].sets.map((s) => s.w)), [102.5, 101, 102, 103], 'changing the step never changes an entered weight');
  await click(page, '[data-a="w+"][data-i="1"]'); await click(page, '[data-a="w-"][data-i="2"]');
  assert.deepEqual(await ev(page, () => S.workout.items[0].sets.map((s) => s.w)), [102.5, 106, 97, 103]);   /* four squat sets in Lower A */
  assert.equal((await page.locator('[data-k="stepchip"]').textContent()).trim(), '±5');
  /* saved with the settings, exported with the backup, back after a reload; other exercises keep their defaults */
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ironlog.v2.state')).data.stepEx);
  assert.deepEqual(saved, { squat: { kg: 5 } });
  assert.deepEqual(await ev(page, () => exportPayload().state.stepEx), { squat: { kg: 5 } });
  assert.equal(await ev(page, () => incKg(S, 'rdl')), 5); assert.equal(await ev(page, () => incKg(S, 'stchest')), 2);
  await page.reload(); await tick(page, 1500);
  assert.equal(await ev(page, () => incKg(S, 'squat')), 5, 'kept after a relaunch');
  /* the suggested jump follows the step: top of the range on every set → +5 (the person's step) next time */
  await ev(page, () => { S.workout = null; render(); });
  await log(page, 1, { ex: { squat: { w: 100, r: 8 } } });
  const sug = await ev(page, () => { startWorkout(1); const s = S.workout.items[0].sug; S.workout = null; return s; });
  assert.equal(sug.code, 'up'); assert.equal(sug.w, 105);
  /* reset to the default (2.5 kg) → the jump is +2.5; lb has its own step (default 5 lb) and options */
  await ev(page, () => { startWorkout(1); S.workout.cur = 0; render(); });
  await click(page, '[data-k="stepchip"]'); await click(page, '[data-a="step-clear"]');
  assert.equal(await ev(page, () => incKg(S, 'squat')), 2.5); assert.equal(await ev(page, () => S.stepEx && S.stepEx.squat), undefined);
  assert.equal(await ev(page, () => S.workout.items[0].sug.w), 102.5, 'default step: +2.5 kg');
  await ev(page, () => { S.unit = 'lb'; render(); });
  assert.ok(Math.abs(await ev(page, () => incKg(S, 'squat')) - 5 / 2.2046226218) < 1e-9, 'lb default: 5 lb');
  await click(page, '[data-k="stepchip"]');
  assert.deepEqual(await page.locator('[data-k="stepopts"] [data-a="step-set"]').evaluateAll((b) => b.map((x) => x.dataset.v)), ['1', '2.5', '5', '10']);
  await click(page, '[data-a="step-set"][data-v="10"]');
  assert.ok(Math.abs(await ev(page, () => incKg(S, 'squat')) - 10 / 2.2046226218) < 1e-9); assert.deepEqual(await ev(page, () => S.stepEx.squat), { lb: 10 });
  await ev(page, () => { S.unit = 'kg'; render(); }); assert.equal(await ev(page, () => incKg(S, 'squat')), 2.5, 'kg default untouched by the lb choice');
  /* a machine keeps its machine step (machStep), as before */
  await ev(page, () => { S.workout.cur = 2; render(); });   /* hip adduction machine (third in Lower A since 10 Dec) */
  await click(page, '[data-k="stepchip"]'); await click(page, '[data-a="step-set"][data-v="1.25"]');
  assert.equal(await ev(page, () => S.machStep.hipadd), 1.25);
  assert.deepEqual(errors, []); await ctx.close();
});

/* ---------------- completion ---------------- */
test('completion: PR once per exercise, headline order, vs last time, deload without comparisons, confetti only for milestones', { skip }, async () => {
  const { page, ctx, errors } = await app();
  const base = { w: 50, r: 8 };
  await goTo(page, at(WEEKS[0][0])); let r = await log(page, 0, base);
  assert.equal(r.head, null, 'first workout: nothing true to claim → the usual lines'); assert.deepEqual(r.prs, []); assert.equal(r.celebrate, false);
  assert.ok(r.cmp.every((c) => c.k === 'first'));
  await goTo(page, at(WEEKS[0][1])); await log(page, 1, base);
  await goTo(page, at(WEEKS[0][2])); await log(page, 2, base);
  /* Lower B the same as nothing before: completes the week → "Week complete · 4/4" */
  await goTo(page, at(WEEKS[0][3])); r = await log(page, 3, base);
  assert.equal(r.head.main.k, 'week'); assert.equal(r.celebrate, true);
  /* Upper A again: same → no PR, no headline */
  await goTo(page, at(WEEKS[1][0])); r = await log(page, 0, base);
  assert.equal(r.head, null); assert.ok(r.cmp.every((c) => c.k === 'same')); assert.equal(r.celebrate, false);
  /* Lower A: +2 reps on two exercises, heavier on one → PR first; one PR row per exercise (the heavier one is the standing calf raise
     since the RDL moved to Lower B on 10 Dec) */
  await goTo(page, at(WEEKS[1][1]));
  r = await log(page, 1, { w: 50, r: 8, ex: { calf: { w: 52.5, r: 8 }, hipadd: { w: 50, r: 10 }, seatcurl: { w: 50, r: 10 } } });
  assert.equal(r.head.main.k, 'prN'); assert.equal(r.head.main.n, 3); assert.deepEqual(r.prs.map((p) => p.id).sort(), ['calf', 'hipadd', 'seatcurl']);
  assert.deepEqual(r.prs.find((p) => p.id === 'calf'), { id: 'calf', w: 52.5, r: 8 });
  const k = Object.fromEntries(r.cmp.map((c) => [c.id, c.k]));
  assert.equal(k.calf, 'upW'); assert.equal(k.hipadd, 'upR'); assert.equal(k.squat, 'same');
  /* the summary screen: one row per PR, the vs-last-time list */
  await ev(page, () => { startWorkout(2); S.workout.items.forEach((it) => it.sets.forEach((s) => { s.w = 55; s.r = 8; s.done = true; })); finishWorkout(); render(); });
  assert.equal(await page.locator('.summary-hero [data-k="win"]').textContent(), (await ev(page, () => headText(S.summary.head.main))));
  assert.equal(await page.locator('[data-k="vslast"] .pr').count(), await ev(page, () => S.summary.cmp.length));
  const rows = await page.locator('.section-label:text("New records") + .group .pr').count();
  assert.equal(rows, await ev(page, () => S.summary.prs.length)); assert.equal(rows, await ev(page, () => new Set(S.summary.prs.map((p) => p.id)).size));
  await ev(page, () => { S.summary = null; render(); });
  /* a deload workout: lighter on purpose, no comparisons, no PRs */
  await ev(page, () => { S.week = 5; persist(); });
  await goTo(page, at(WEEKS[1][3])); r = await log(page, 3, { w: 80, r: 12 });
  assert.equal(r.light, 'deload'); assert.equal(r.cmp, null); assert.deepEqual(r.prs, []);
  /* the headline order */
  const order = await ev(page, () => [
    summaryHead({ prs: [{ id: 'rdl', w: 60, r: 8 }], cmp: [{ k: 'upW' }, { k: 'upR' }], week: { d: 4, n: 4 }, block: 2, count: 50 }).main.k,
    summaryHead({ prs: [], cmp: [{ k: 'upW' }, { k: 'upR' }], week: { d: 4, n: 4 }, block: 2, count: 50 }).main.k,
    summaryHead({ prs: [], cmp: [{ k: 'upW' }, { k: 'upR' }, { k: 'same' }], week: null, block: 2, count: 50 }).main.k,
    summaryHead({ prs: [], cmp: [{ k: 'upW' }, { k: 'same' }, { k: 'same' }], week: null, block: 2, count: 50 }).main.k,
    summaryHead({ prs: [], cmp: [], week: null, block: null, count: 50 }).main.k,
    summaryHead({ prs: [], cmp: [], week: null, block: null, count: 49 })]);
  assert.deepEqual(order, ['pr1', 'week', 'beat', 'block', 'mile', null]);
  assert.deepEqual(errors, []); await ctx.close();
});

test('live PR badge: shown when a ticked set beats every earlier set; not twice for the same set; never in a deload', { skip }, async () => {
  const { page, ctx, errors } = await app();
  await goTo(page, at(WEEKS[0][0])); await log(page, 0, { w: 50, r: 8 });
  await goTo(page, at(WEEKS[1][0]));
  await ev(page, () => { startWorkout(0); S.workout.cur = 0; S.workout.items[0].sets.forEach((s) => { s.w = 50; s.r = 8; }); render(); });
  await click(page, '[data-a="tick"][data-i="0"]'); assert.equal(await page.locator('[data-k="livepr"]').count(), 0, 'same as before: no PR');
  await ev(page, () => { S.workout.rest = null; S.workout.items[0].sets[1].r = 9; render(); });
  await click(page, '[data-a="tick"][data-i="1"]'); assert.equal(await page.locator('.sets > .set').nth(1).locator('[data-k="livepr"]').count(), 1);
  await ev(page, () => { S.workout.rest = null; S.workout.items[0].sets[2].r = 9; render(); });
  await click(page, '[data-a="tick"][data-i="2"]'); assert.equal(await page.locator('[data-k="livepr"]').count(), 1, 'repeating 50 × 9 is not a second PR');
  await click(page, '[data-a="tick"][data-i="1"]'); assert.equal(await page.locator('[data-k="livepr"]').count(), 1, 'unticked set 2 → set 3 is now the record');
  assert.equal(await page.locator('.sets > .set').nth(2).locator('[data-k="livepr"]').count(), 1);
  await ev(page, () => { S.workout.deload = true; render(); }); assert.equal(await page.locator('[data-k="livepr"]').count(), 0, 'deload: no PRs');
  await ev(page, () => { S.workout = null; render(); });
  assert.deepEqual(errors, []); await ctx.close();
});

/* ---------------- Progress tab ---------------- */
test('Progress: Coach notes wait for enough data, then at most 3 rule-based notes; exercise list; weekly sets with the deload marked', { skip }, async () => {
  const { page, ctx, errors } = await app();
  for (let i = 0; i < 3; i++) { await goTo(page, at(WEEKS[0][i])); await log(page, i, { w: 40, r: 8 }); }
  await ev(page, () => { S.tab = 'progress'; render(); });
  assert.equal(await page.locator('[data-k="coach-wait"]').count(), 1, 'too little data: no insight, only when notes will start');
  assert.equal(await page.locator('[data-k^="coach-"]:not([data-k="coach-wait"])').count(), 0);
  /* five more weeks; the squat goes up every week, the pulldown never moves */
  await goTo(page, at(WEEKS[0][3])); await log(page, 3, { w: 40, r: 8 });
  for (let k = 1; k < 6; k++) for (let i = 0; i < 4; i++) { await goTo(page, at(WEEKS[k][i])); await log(page, i, { w: 40, r: 8, ex: { squat: { w: 60 + k * 5, r: 8 }, npulldown: { w: 40, r: 6 } } }); }
  await goTo(page, at('2026-12-11', '20:00'));
  await ev(page, () => { S.tab = 'progress'; render(); });
  const notes = await page.locator('.coachrow').evaluateAll((r) => r.map((x) => x.dataset.k));
  assert.ok(notes.length >= 1 && notes.length <= 3, notes.join(','));
  assert.equal(notes[0], 'coach-up'); assert.match(await page.locator('[data-k="coach-up"]').textContent(), /Barbell back squat/);
  assert.ok(notes.includes('coach-streak'), 'weeks in a row at 4/4');
  const order = await page.locator('.screen > section, .screen > .seg').evaluateAll((e) => e.map((x) => x.dataset.k || x.className));
  assert.deepEqual(order.slice(0, 3), ['coach', 'exprogress', 'seg range']);
  /* exercise list: squat with its 4-week change, tap opens the exercise page */
  assert.equal(await page.locator('.exlist2').first().locator('.exprow').count(), 6, 'six in view, the rest behind "Show more"');
  await click(page, '[data-a="ex-more"]'); assert.equal(await ev(page, () => S.exMore), true);
  const sq = page.locator('.exprow[data-v="squat"]'); assert.equal(await sq.count(), 1);
  assert.match(await sq.locator('.expch').textContent(), /^\+/);
  await click(page, '.exprow[data-v="squat"]'); assert.equal(await ev(page, () => S.libId), 'squat');
  await ev(page, () => { S.tab = 'progress'; S.libId = null; render(); });
  /* weekly working sets: 6 weeks of data (no bars before the first workout), the block-1 deload week marked */
  const wk = await ev(page, () => weeklySets(S.history, Date.now()));
  assert.equal(wk.length, 6); assert.deepEqual(wk.map((w) => w.deload), [false, false, false, false, true, false]);
  assert.equal(wk[0].sets, await ev(page, () => S.history.filter((w) => w.date < Date.parse('2026-11-08T00:00:00+02:00')).reduce((a, w) => a + w.items.reduce((b, i) => b + i.sets.length, 0), 0)));
  assert.equal(await page.locator('[data-k="weeklysets"] rect[fill="url(#dlhatch)"]').count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

test('stalled exercise note: no gain over 4 sessions → named, with what the workout screen offers', { skip }, async () => {
  const { page, ctx } = await app();
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) { await goTo(page, at(WEEKS[k][i])); await log(page, i, { w: 40, r: 8 }); }
  const n = await ev(page, () => coachNotes(S.history, Date.parse('2026-11-27T12:00:00+02:00')));
  assert.ok(n.some((x) => x.k === 'stall'), JSON.stringify(n));
  await ctx.close();
});

/* ---------------- typography ---------------- */
test('one font: the iPhone system font, no web-font request; the Live Activity uses the default system design', () => {
  const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic|IBM Plex|@font-face/);
  assert.match(html, /--font: -apple-system, BlinkMacSystemFont, "SF Pro Text"/); assert.match(html, /--font-d: var\(--font\);/);
  const fams = [...html.matchAll(/font-family:\s*([^;"]+)/g)].map((m) => m[1].trim());
  assert.ok(fams.every((f) => /^var\(--font(-d)?(, var\(--font\))?\)$/.test(f)), fams.join(' | '));
  const swift = readFileSync(join(IOS, 'WorkoutActivity', 'WorkoutLiveActivity.swift'), 'utf8');
  assert.doesNotMatch(swift, /design:\s*\.rounded|\.custom\(/);
});
test('the app loads no font from the network', { skip }, async () => {
  const ctx = await browser.newContext(); const page = await ctx.newPage(); const reqs = [];
  page.on('request', (r) => reqs.push(r.url())); await page.goto(cur.url, { waitUntil: 'load' }); await page.waitForTimeout(800);
  assert.deepEqual(reqs.filter((u) => !u.startsWith(cur.url)), []);
  const fam = await page.evaluate(() => getComputedStyle(document.body).fontFamily); assert.match(fam, /^-apple-system/);
  await ctx.close();
});

/* ---------------- backward compatibility (build 18) ---------------- */
test('build 1.0 (18) data loads unchanged: records byte-identical, settings, program position, block week, the open workout', { skip }, async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/build18-storage.json', import.meta.url), 'utf8'));
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  await ctx.addInitScript((st) => { if (localStorage.getItem('__fixture')) return; for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); localStorage.setItem('__fixture', '1'); }, fx.storage);
  const n = new FakeNative();
  const { page, errors } = await openApp(browser, cur.url, { context: ctx, time: fx.at + 15 * 60000, native: n, onboard: false });
  await tick(page, 3500);
  const now = await page.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });
  assert.equal(now['ironlog.v2.records'], fx.storage['ironlog.v2.records'], 'records byte-identical after opening, rendering and saving state');
  assert.deepEqual(JSON.parse(now['ironlog.v2.state']).data, JSON.parse(fx.storage['ironlog.v2.state']).data, 'settings and program position unchanged (no new keys)');
  assert.deepEqual(JSON.parse(now['ironlog.v2.draft']), JSON.parse(fx.storage['ironlog.v2.draft']), 'the open workout is unchanged');
  const s = await ev(page, () => ({ week: S.week, blockId: S.blockId, prog: S.prog, history: S.history.length, next: nextPlan().si, draftItems: S.workout && S.workout.items.length,
    first: S.workout && S.workout.items[0].sets[0], lang: S.lang, machStep: S.machStep, rest: S.rest.iso, note: S.notes.highrow, bw: S.bodyWeight.length, stepEx: S.stepEx }));
  assert.deepEqual({ week: s.week, blockId: s.blockId, prog: s.prog, history: s.history, next: s.next, draftItems: s.draftItems }, fx.meta);
  assert.equal(s.first.w, 62.5); assert.equal(s.first.done, true); assert.equal(s.lang, 'he');
  assert.deepEqual(s.machStep, { tbarrow: 2.5, mlatraise: 1.25 }); assert.equal(s.rest, 105); assert.equal(s.note, 'מושב 4'); assert.equal(s.bw, 1); assert.equal(s.stepEx, undefined);
  /* every screen opens on the old data */
  for (const tab of ['today', 'program', 'progress', 'history', 'settings']) await ev(page, (tb) => { S.tab = tb; render(); }, tab);
  await ev(page, () => { S.workoutOpen = true; render(); });
  /* finishing the open workout adds one record and changes none of the old ones; the export carries all of them */
  await ev(page, () => { S.workout.items.forEach((it) => it.sets.forEach((q) => { if (!q.done) { q.w = q.w || 20; q.done = true; } })); finishWorkout(); render(); });
  const recs = JSON.parse(await page.evaluate(() => localStorage.getItem('ironlog.v2.records'))).recs; const old = JSON.parse(fx.storage['ironlog.v2.records']).recs;
  assert.equal(Object.keys(recs).length, Object.keys(old).length + 1);
  for (const [id, r] of Object.entries(old)) assert.deepEqual(recs[id], r, `record ${id} unchanged`);
  assert.equal(await ev(page, () => exportPayload().workouts.length), Object.keys(old).length + 1);
  assert.deepEqual(errors, []); await ctx.close();
});

test('rollback stays possible: build 18 opens data written by this build (records and settings)', { skip: skip || (html18() ? false : 'build 18 (8704725) not in this clone') }, async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/build18-storage.json', import.meta.url), 'utf8'));
  const both = { b18: html18(), now: readFileSync(join(PUBLIC, 'index.html'), 'utf8') };
  const { testSites } = await import('./helpers.mjs'); const root = await serve(testSites(both));
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Jerusalem' });
  await ctx.addInitScript((st) => { if (localStorage.getItem('__fixture')) return; for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); localStorage.setItem('__fixture', '1'); }, fx.storage);
  const a = await openApp(browser, root.url + 'now/', { context: ctx, time: fx.at + 15 * 60000, onboard: false });
  await ev(a.page, () => { S.stepEx = { squat: { kg: 2.5 } }; S.workout.items.forEach((it) => it.sets.forEach((q) => { q.w = q.w || 20; q.done = true; })); finishWorkout(); S.summary = null; render(); });
  const written = await a.page.evaluate(() => localStorage.getItem('ironlog.v2.records'));
  const b = await openApp(browser, root.url + 'b18/', { context: ctx, time: fx.at + 30 * 60000, onboard: false });
  const r = await ev(b.page, () => ({ n: S.history.length, week: S.week, prog: S.prog, machStep: S.machStep }));
  assert.equal(r.n, fx.meta.history + 1); assert.equal(r.prog, 4); assert.deepEqual(r.machStep, { tbarrow: 2.5, mlatraise: 1.25 });
  assert.equal(await b.page.evaluate(() => localStorage.getItem('ironlog.v2.records')), written, 'build 18 keeps the records as written');
  assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []); await ctx.close(); await root.close();
});
