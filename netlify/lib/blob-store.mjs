/* Netlify Blobs adapter with the shape push-core expects. Strong consistency, so a register followed at once by an update sees it. */
import { getStore } from '@netlify/blobs';
export function blobStore() {
  const s = getStore({ name: 'ironlog-push', consistency: 'strong' });
  return {
    get: (k) => s.get(k, { type: 'json' }),
    set: (k, v) => s.setJSON(k, v),
    delete: (k) => s.delete(k),
    async list(prefix) { const out = []; for await (const page of s.list({ prefix, paginate: true })) for (const b of page.blobs) out.push(b.key); return out; },
  };
}
