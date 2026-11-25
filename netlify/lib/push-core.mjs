/* Iron Log 19:00 reminder service: the rules, with no Netlify or network code in them (store, sender and clock are passed in),
   so the same code runs in the functions and in the tests.

   What is stored per phone (and nothing else):
     { v, secretHash, sub: { endpoint, keys: { p256dh, auth } }, schedule: [{ d: 'YYYY-MM-DD', n: true|false }], lang, created, updated,
       sentSlots: ['YYYY-MM-DD@HH', …] (today's sends only), offDate: 'YYYY-MM-DD' | null (today was reported "no": no more reminders today) }
   secretHash is SHA-256 of a random 256-bit secret that only the phone knows. No workouts, sets, weights, exercises, session names
   or statistics are ever received: the phone sends only dates with yes/no. */
import { createHash, timingSafeEqual } from 'node:crypto';

export const TZ = 'Asia/Jerusalem';
export const HOURS = [18, 19, 20];   /* Israel local time */
export const MAX_PER_DAY = HOURS.length;
export const STALE_DAYS = 30;          /* a phone that has not been heard from in 30 days is forgotten */
export const MAX_BODY = 4096;
export const DEFAULT_MAX_DEVICES = 20;
export const PREFIX = 'd/';
const ID_RE = /^[A-Za-z0-9_-]{22}$/;   /* 16 random bytes, base64url */
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;   /* 32 random bytes, base64url */
const B64U_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];

/* ---------- Israel local date and hour (Intl handles daylight saving time) ---------- */
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
export function localParts(ms) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const dayNum = (d) => { const [y, m, dd] = d.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, dd) / 864e5); };
const validDate = (d) => { if (!DATE_RE.test(d)) return false; const [y, m, dd] = d.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, dd)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === dd; };

export const hashSecret = (s) => createHash('sha256').update(String(s)).digest('hex');
function sameHash(a, b) { const A = Buffer.from(String(a), 'hex'), B = Buffer.from(String(b), 'hex'); return A.length === 32 && B.length === 32 && timingSafeEqual(A, B); }

/* ---------- input checks ---------- */
export function checkSubscription(sub, hosts = PUSH_HOSTS) {
  if (!sub || typeof sub !== 'object') return null;
  let u; try { u = new URL(sub.endpoint); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || String(sub.endpoint).length > 1024) return null;
  if (!hosts.some((h) => h.test(u.hostname))) return null;
  const k = sub.keys || {};
  if (typeof k.p256dh !== 'string' || typeof k.auth !== 'string' || !B64U_RE.test(k.p256dh) || !B64U_RE.test(k.auth)) return null;
  if (k.p256dh.length < 80 || k.p256dh.length > 100 || k.auth.length < 16 || k.auth.length > 32) return null;
  return { endpoint: String(sub.endpoint), keys: { p256dh: k.p256dh, auth: k.auth } };
}
export function checkSchedule(list, now) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 8) return null;
  const today = dayNum(localParts(now).date); const seen = new Set(); const out = [];
  for (const x of list) {
    if (!x || typeof x !== 'object' || typeof x.n !== 'boolean' || typeof x.d !== 'string' || !validDate(x.d)) return null;
    const k = Object.keys(x); if (k.length !== 2) return null;   /* exactly { d, n }: nothing else is accepted */
    const dn = dayNum(x.d); if (dn < today - 2 || dn > today + 9 || seen.has(x.d)) return null;   /* a phone a little behind or ahead of Israel is fine */
    seen.add(x.d); out.push({ d: x.d, n: x.n });
  }
  return out.sort((a, b) => (a.d < b.d ? -1 : 1));
}
const res = (status, body) => ({ status, body });
/* once the phone reports "no" for today (workout saved, rest day, weekly target reached), today stays off even if a later list says yes */
function offFor(schedule, now, rec) {
  const today = localParts(now).date; const t = schedule.find((x) => x.d === today);
  if (t && t.n === false) return today;
  return rec && rec.offDate === today ? today : null;
}
const todaySlots = (r, now) => (Array.isArray(r.sentSlots) ? r.sentSlots : []).filter((x) => typeof x === 'string' && x.startsWith(localParts(now).date + '@'));

/* ---------- POST /.netlify/functions/push-register ---------- */
/* req: { method, headers (lower-case keys), text }   deps: { store, now, maxDevices, allowedOrigins, hosts } */
export async function handleRegister(req, deps) {
  const { store } = deps; const now = deps.now();
  if (req.method !== 'POST') return res(405, { error: 'method' });
  const origin = req.headers.origin;
  if (deps.allowedOrigins && deps.allowedOrigins.length && !(origin && deps.allowedOrigins.includes(origin))) return res(403, { error: 'origin' });
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return res(415, { error: 'type' });
  if (typeof req.text !== 'string' || Buffer.byteLength(req.text) > MAX_BODY) return res(413, { error: 'size' });
  let b; try { b = JSON.parse(req.text); } catch (e) { return res(400, { error: 'json' }); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return res(400, { error: 'body' });
  const { action, id, secret } = b;
  if (!['register', 'update', 'unregister'].includes(action)) return res(400, { error: 'action' });
  if (typeof id !== 'string' || !ID_RE.test(id) || typeof secret !== 'string' || !SECRET_RE.test(secret)) return res(400, { error: 'id' });
  const key = PREFIX + id; const hash = hashSecret(secret);
  const rec = await store.get(key);
  const owns = rec && sameHash(rec.secretHash, hash);

  if (action === 'unregister') {
    if (!rec) return res(404, { error: 'unknown' });
    if (!owns) return res(403, { error: 'secret' });
    await store.delete(key); return res(200, { ok: true });
  }
  const lang = b.lang === 'en' ? 'en' : 'he';
  const schedule = checkSchedule(b.schedule, now); if (!schedule) return res(400, { error: 'schedule' });

  const offDate = offFor(schedule, now, rec);
  if (action === 'update') {
    if (!rec) return res(404, { error: 'unknown' });
    if (!owns) return res(403, { error: 'secret' });
    await store.set(key, { ...rec, schedule, lang, offDate, updated: now }); return res(200, { ok: true });
  }
  /* register: a new phone, or the same phone (same id AND secret) with a renewed subscription */
  const sub = checkSubscription(b.subscription, deps.hosts || PUSH_HOSTS); if (!sub) return res(400, { error: 'subscription' });
  if (rec && !owns) return res(403, { error: 'secret' });
  if (!rec) {
    /* the same push subscription registered again under a new id (the app's data was cleared and the switch turned on again):
       the old record would send a second notification, so it is replaced. Only a caller holding that subscription's private
       auth secret can match it. */
    const keys = await store.list(PREFIX); let count = 0;
    for (const k of keys) { const o = await store.get(k); if (!o) continue;
      if (o.sub && o.sub.endpoint === sub.endpoint && o.sub.keys && o.sub.keys.auth === sub.keys.auth) { await store.delete(k); continue; }
      count++; }
    if (count >= (deps.maxDevices || DEFAULT_MAX_DEVICES)) return res(503, { error: 'full' });
  }
  await store.set(key, { v: 2, secretHash: hash, sub, schedule, lang, created: rec ? rec.created : now, updated: now, sentSlots: rec ? todaySlots(rec, now) : [], offDate });
  return res(200, { ok: true });
}

/* ---------- the scheduled run (15:00–18:00 UTC every hour; only runs that are 18:00, 19:00 or 20:00 in Israel send) ---------- */
export const LINES = {
  he: ['הגיע הזמן להתאמן. המשקולות לא ירימו את עצמן.', 'היום יום אימון. 19:00 זו שעה מצוינת להתחיל.', 'האימון של היום מחכה לך.', 'עוד לא התאמנת היום. יאללה, קום ותזוז.', 'קצת ברזל לפני הערב? האימון מוכן.', 'לא צריך מוטיבציה, צריך להתחיל. האימון מחכה.'],
  en: ['Time to train. The weights won’t lift themselves.', 'Today is a training day. 19:00 is a fine time to start.', 'Today’s workout is waiting for you.', 'You haven’t trained yet today. Up you get.', 'A little iron before dinner? Your workout is ready.', 'You don’t need motivation, just a start. Your workout is waiting.'],
};
export function payloadFor(lang, date, prefix = '', hour = 0) {
  const L = LINES[lang === 'en' ? 'en' : 'he']; const i = (dayNum(date) + hour) % L.length;   /* a different line at each hour */
  return JSON.stringify({ title: 'Iron Log', body: prefix + L[i], lang: lang === 'en' ? 'en' : 'he', tag: 'ironlog-reminder' });
}
/* deps: { store, now, send(sub, payload) -> resolves or throws { statusCode }, log, hours?, force?, mark? }
   Real run: one send per phone per (date, hour), at most MAX_PER_DAY a day, recorded in sentSlots.
   mark (test site only): { field, value, prefix } — its own single field and slot, with a visible prefix; never touches sentSlots. */
export async function runSend(deps) {
  const now = deps.now(); const { date, hour } = localParts(now); const log = deps.log || (() => {});
  const out = { date, hour, sent: 0, skipped: 0, removed: 0, expired: 0, failed: 0, ran: false };
  const hours = deps.hours || HOURS;
  if (!hours.includes(hour) && !deps.force) return out;
  out.ran = true; const mark = deps.mark; const slot = date + '@' + String(hour).padStart(2, '0');
  const keys = await deps.store.list(PREFIX); const due = [];
  for (const k of keys) {
    const r = await deps.store.get(k); if (!r) continue;
    if (!(r.updated > now - STALE_DAYS * 864e5)) { await deps.store.delete(k); out.expired++; continue; }
    const today = (r.schedule || []).find((x) => x.d === date);
    if (!today || today.n !== true || r.offDate === date) { out.skipped++; continue; }
    if (mark ? r[mark.field] === mark.value : (todaySlots(r, now).includes(slot) || todaySlots(r, now).length >= MAX_PER_DAY)) { out.skipped++; continue; }
    due.push([k, r]);
  }
  for (let i = 0; i < due.length; i += 10) {   /* a few at a time, well inside the function's time limit */
    await Promise.all(due.slice(i, i + 10).map(async ([k, r]) => {
      try { await deps.send(r.sub, payloadFor(r.lang, date, mark ? mark.prefix : '', hour)); const cur = await deps.store.get(k);
        if (cur) await deps.store.set(k, mark ? { ...cur, [mark.field]: mark.value } : { ...cur, sentSlots: [...todaySlots(cur, now), slot] }); out.sent++; }
      catch (e) { const c = e && e.statusCode;
        if (c === 404 || c === 410) { await deps.store.delete(k); out.removed++; }   /* the phone unsubscribed or the subscription expired */
        else { out.failed++; log('push failed', c || (e && e.message)); } }   /* temporary: kept, and tried again on the next training day */
    }));
  }
  return out;
}

/* an in-memory store with the same shape as the Blobs adapter (used by the tests and by a fully local run) */
export function memoryStore() {
  const m = new Map();
  return { m, async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; }, async set(k, v) { m.set(k, JSON.stringify(v)); },
    async delete(k) { m.delete(k); }, async list(prefix) { return [...m.keys()].filter((k) => k.startsWith(prefix)); } };
}
