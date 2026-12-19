/* The 4-day program change approved on 19 Dec 2026, as an exact transformation of the sessions it touches. Tests that used to require
 * "Upper A / Upper B / Lower A unchanged since an earlier build" now require: the earlier session, with exactly these changes applied,
 * equals today's session. Anything else that differs still fails. The 3-day and 5-day programs are compared unchanged, as before.
 *   Upper A: straight-bar pushdown 3 → 4 sets with a drop set (weeks 3–4); Bayesian curl 3 → 4; 79 → 84 min.
 *   Upper B: lateral-raise machine 4 → 5; rear-delt fly 2 → 3; machine preacher 2 → 4 with a drop set (pin-loaded); straight-bar pushdown 2 → overhead cable
 *            triceps extension 4 × 8–12 with the long-head note; 68 → 83 min.
 *   Lower A: lying leg curl → seated leg curl (same sets, reps and options).
 * Weekly sets 86 → 94. */
const clone = (o) => JSON.parse(JSON.stringify(o));
const item = (s, ex) => { const i = s.items.find((x) => x.ex === ex); if (!i) throw new Error(`${s.id}: no ${ex}`); return i; };
export function dec19(sessionJson) {
  const s = clone(typeof sessionJson === 'string' ? JSON.parse(sessionJson) : sessionJson);
  if (s.id === 'UA') {
    s.min = 84; Object.assign(item(s, 'vbarpush'), { sets: 4, drop: true }); item(s, 'baycurl').sets = 4;
  } else if (s.id === 'UB') {
    s.min = 83; item(s, 'mlatraise').sets = 5; item(s, 'cablerdf').sets = 3; Object.assign(item(s, 'mpreacher'), { sets: 4, drop: true });
    Object.assign(item(s, 'vbarpush'), { ex: 'ohtri', sets: 4, n: 'longHead' });
  } else if (s.id === 'LA') {
    item(s, 'lyingcurl').ex = 'seatcurl';
  }
  return s;
}
export const DEC19_TOTAL = 94;
export const DEC19_SETS = [26, 20, 28, 20];
export const DEC19_MIN = [84, 65, 83, 59];
export const UA4 = ['lyingchest:3:5–8', 'pullup:3:5–8', 'plshpress:3:6–10', 'tbarrow:3:6–10', 'mlatraise:4:10–15', 'pecdeck:2:8–12', 'vbarpush:4:8–12', 'baycurl:4:8–12'];
export const UB4 = ['inclmpress:3:6–10', 'npulldown:3:6–10', 'stchest:3:8–12', 'highrow:3:8–12', 'mlatraise:5:10–15', 'cablerdf:3:10–15', 'mpreacher:4:8–12', 'ohtri:4:8–12'];
export const LA4 = ['squat:4:5–8', 'legext:3:10–15', 'hipadd:3:10–15', 'seatcurl:3:8–12', 'calf:4:8–12', 'crunch:3:10–15'];
