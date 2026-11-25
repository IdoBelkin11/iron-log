/* TEST SITE ONLY — never deployed to production. Every 10 minutes between 08:00 and 23:00 Israel time, the same decision as the 19:00 sender (the phone's yes/no for
   today's Israel date), at any hour, at most once per 10-minute slot, with "בדיקה ·" / "Test ·" in front of the text.
   It records its own field (lastTest) so it never affects the real 19:00 sender's once-a-day rule. */
import webpush from 'web-push';
import { runSend, localParts } from '../lib/push-core.mjs';
import { blobStore } from '../lib/blob-store.mjs';
import { getVapid, vapidSubject } from '../lib/vapid.mjs';
export default async () => {
  const { publicKey, privateKey } = await getVapid(); webpush.setVapidDetails(vapidSubject(), publicKey, privateKey);
  const now = Date.now(); const { date, hour } = localParts(now);
  if (hour < 8 || hour >= 23) { console.log('test reminders: quiet hours (Israel ' + hour + ':00)'); return; }   /* nothing at night */ const slot = date + 'T' + new Date(now).toISOString().slice(11, 15);   /* 10-minute slot */
  const out = await runSend({ store: blobStore(), now: () => now, force: true, log: (...a) => console.warn(...a), mark: { field: 'lastTest', value: slot, prefix: 'בדיקה · ' },
    send: (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 600, urgency: 'high', timeout: 10000 }) });
  console.log('test reminders', JSON.stringify(out));
};
export const config = { schedule: '*/10 * * * *' };
