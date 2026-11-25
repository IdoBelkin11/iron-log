/* Scheduled: 16:00 and 17:00 UTC every day. Exactly one of the two is 19:00 in Israel (17:00 UTC in winter, 16:00 UTC in summer);
   push-core checks the Israel hour and the other run does nothing. */
import webpush from 'web-push';
import { runSend } from '../lib/push-core.mjs';
import { blobStore } from '../lib/blob-store.mjs';
import { getVapid, vapidSubject } from '../lib/vapid.mjs';
export default async () => {
  const subj = vapidSubject(); if (!subj) { console.error('VAPID subject not configured'); return; }
  const { publicKey, privateKey } = await getVapid();
  webpush.setVapidDetails(subj, publicKey, privateKey);
  /* SEND_HOUR: for a TEST site only, so "Run now" in the Netlify UI can be tried at another hour. Not set = 19. */
  const hour = /^\d{1,2}$/.test(process.env.SEND_HOUR || '') ? Number(process.env.SEND_HOUR) : 19;
  const out = await runSend({ store: blobStore(), now: Date.now, hour, log: (...a) => console.warn(...a),
    send: (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', timeout: 10000 }) });
  console.log('reminders', JSON.stringify(out));   /* counts only, no device data */
};
export const config = { schedule: '0 16,17 * * *' };
