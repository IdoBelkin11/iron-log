/* GET: the VAPID PUBLIC key (safe to share). The private key stays on the server. */
import { getVapid } from '../lib/vapid.mjs';
export default async () => {
  try { const { publicKey } = await getVapid(); return Response.json({ publicKey }, { headers: { 'cache-control': 'no-store' } }); }
  catch (e) { console.error('push-key', e && e.message); return Response.json({ error: 'not configured' }, { status: 503, headers: { 'cache-control': 'no-store' } }); }
};
