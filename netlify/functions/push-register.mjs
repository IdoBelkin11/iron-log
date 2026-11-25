/* POST { action: register | update | unregister, id, secret, ... }: see netlify/lib/push-core.mjs for every rule. */
import { handleRegister, DEFAULT_MAX_DEVICES } from '../lib/push-core.mjs';
import { blobStore } from '../lib/blob-store.mjs';
const origins = () => (process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : [process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.DEPLOY_URL])
  .map((x) => (x || '').trim().replace(/\/$/, '')).filter(Boolean);
export default async (req) => {
  const text = req.method === 'POST' ? await req.text() : '';
  const headers = { origin: req.headers.get('origin') || '', 'content-type': req.headers.get('content-type') || '' };
  try {
    const r = await handleRegister({ method: req.method, headers, text }, { store: blobStore(), now: Date.now, allowedOrigins: origins(), maxDevices: Number(process.env.MAX_DEVICES) || DEFAULT_MAX_DEVICES });
    return Response.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
  } catch (e) { console.error('register error', e && e.message); return Response.json({ error: 'server' }, { status: 500 }); }
};
