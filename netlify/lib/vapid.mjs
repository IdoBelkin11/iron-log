/* The VAPID key pair. The private key is created on the server the first time it is needed and kept in the site's private
   Blobs store; it is never sent to the browser, never logged, and never leaves Netlify. Environment variables, if all set,
   take precedence. A conditional write makes sure that two first requests at the same moment still end up with one pair. */
import webpush from 'web-push';
import { getStore } from '@netlify/blobs';
const KEY = 'vapid-v1';
export async function getVapid() {
  const e = process.env;
  if (e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY) return { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY };
  const s = getStore({ name: 'ironlog-push-config', consistency: 'strong' });
  let k = await s.get(KEY, { type: 'json' });
  if (!k) { const n = webpush.generateVAPIDKeys(); await s.setJSON(KEY, { ...n, created: Date.now() }, { onlyIfNew: true }); k = await s.get(KEY, { type: 'json' }); }
  if (!k || typeof k.publicKey !== 'string' || typeof k.privateKey !== 'string') throw new Error('vapid unavailable');
  return { publicKey: k.publicKey, privateKey: k.privateKey };
}
export const vapidSubject = () => process.env.VAPID_SUBJECT || (process.env.ALLOWED_ORIGINS || '').split(',')[0].trim() || process.env.URL;
