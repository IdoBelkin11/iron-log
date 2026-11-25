/* Scheduled every hour from 15:00 to 18:00 UTC. In Israel winter (UTC+2) that is 17,18,19,20 local; in summer (UTC+3) 18,19,20,21.
   push-core sends only on the runs that are 18:00, 19:00 or 20:00 in Israel (Intl, Asia/Jerusalem), so daylight saving needs no change here. */
import webpush from 'web-push';
import { runSend } from '../lib/push-core.mjs';
import { blobStore } from '../lib/blob-store.mjs';
import { getVapid, vapidSubject } from '../lib/vapid.mjs';
export default async () => {
  const subj = vapidSubject(); if (!subj) { console.error('VAPID subject not configured'); return; }
  const { publicKey, privateKey } = await getVapid();
  webpush.setVapidDetails(subj, publicKey, privateKey);
  const out = await runSend({ store: blobStore(), now: Date.now, log: (...a) => console.warn(...a),
    send: (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 1800, urgency: 'normal', timeout: 10000 }) });
  console.log('reminders', JSON.stringify(out));   /* counts only, no device data */
};
export const config = { schedule: '0 15,16,17,18 * * *' };
