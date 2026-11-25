/* The real web-push library, a real (local) HTTPS push endpoint, real encryption: the payload the phone would receive is decrypted
   here with the subscription's private key, and the VAPID signature is checked with the public key. Nothing leaves this machine. */
import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes, createPublicKey, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import webpush from 'web-push';
import { runSend, memoryStore, PREFIX } from '../netlify/lib/push-core.mjs';
const ece = createRequire(import.meta.url)('http_ece');

const dir = mkdtempSync(join(tmpdir(), 'wp-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });

function pushServer(status = 201) {
  const got = [];
  const srv = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => {
    const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { got.push({ url: req.url, headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(typeof status === 'function' ? status() : status); res.end(); });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, got, base: `https://127.0.0.1:${srv.address().port}` })));
}
function phone() {   /* what the browser keeps: an ECDH key pair and an auth secret */
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); const auth = randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}
const vapid = webpush.generateVAPIDKeys();
const agent = new https.Agent({ rejectUnauthorized: false });   /* only for the self-signed local test server */

test('a reminder is encrypted for the phone, signed with VAPID, and decrypts to the expected notification', async () => {
  const { srv, got, base } = await pushServer(201); const p = phone();
  webpush.setVapidDetails('mailto:dev@example.com', vapid.publicKey, vapid.privateKey);
  const s = memoryStore(); const sub = { endpoint: `${base}/push/abc`, keys: p.keys };
  await s.set(PREFIX + 'A'.repeat(22), { v: 1, secretHash: '0'.repeat(64), sub, schedule: [{ d: '2026-11-25', n: true }], lang: 'he', created: 1, updated: Date.parse('2026-11-25T10:00:00Z'), sentSlots: [] });
  const out = await runSend({ store: s, now: () => Date.parse('2026-11-25T17:00:00Z'), send: (x, payload) => webpush.sendNotification(x, payload, { TTL: 3600, urgency: 'normal', timeout: 10000, agent }) });
  srv.close();
  assert.equal(out.sent, 1); assert.equal(got.length, 1);
  const r = got[0]; assert.equal(r.url, '/push/abc'); assert.equal(r.headers['content-encoding'], 'aes128gcm'); assert.equal(r.headers.ttl, '3600');
  const plain = JSON.parse(ece.decrypt(r.body, { version: 'aes128gcm', privateKey: p.ecdh, authSecret: p.auth }).toString('utf8'));
  assert.equal(plain.title, 'Iron Log'); assert.equal(plain.lang, 'he'); assert.equal(plain.tag, 'ironlog-reminder'); assert.ok(plain.body.length > 5);
  assert.ok(!r.body.toString('latin1').includes('Iron Log'), 'the body on the wire is encrypted');
  /* VAPID: Authorization: vapid t=<JWT>, k=<public key> — the JWT is signed by our private key, for this push origin */
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(r.headers.authorization); assert.ok(m, 'vapid header'); assert.equal(m[2], vapid.publicKey);
  const [h, b, sig] = m[1].split('.'); const claims = JSON.parse(Buffer.from(b, 'base64url'));
  assert.equal(claims.aud, base); assert.equal(claims.sub, 'mailto:dev@example.com'); assert.ok(claims.exp * 1000 > Date.now() && claims.exp * 1000 <= Date.now() + 24 * 3600e3 + 60e3);
  const pub = Buffer.from(vapid.publicKey, 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(h + '.' + b), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'VAPID signature verifies');
  assert.deepEqual((await s.get(PREFIX + 'A'.repeat(22))).sentSlots, ['2026-11-25@19'], 'recorded as the 19:00 send');
});
test('a 410 from the push service removes the phone; a 500 keeps it', async () => {
  let code = 410; const { srv, base } = await pushServer(() => code); const p = phone();
  webpush.setVapidDetails('mailto:dev@example.com', vapid.publicKey, vapid.privateKey);
  const s = memoryStore(); const rec = (path) => ({ v: 1, secretHash: '0'.repeat(64), sub: { endpoint: `${base}/${path}`, keys: p.keys }, schedule: [{ d: '2026-11-25', n: true }], lang: 'en', created: 1, updated: Date.parse('2026-11-25T10:00:00Z'), sentSlots: [] });
  await s.set(PREFIX + 'B'.repeat(22), rec('gone'));
  const send = (x, payload) => webpush.sendNotification(x, payload, { TTL: 3600, timeout: 10000, agent });
  let o = await runSend({ store: s, now: () => Date.parse('2026-11-25T17:00:00Z'), send }); assert.equal(o.removed, 1); assert.equal(s.m.size, 0);
  code = 500; await s.set(PREFIX + 'C'.repeat(22), rec('flaky'));
  o = await runSend({ store: s, now: () => Date.parse('2026-11-25T17:00:00Z'), send, log: () => {} }); assert.equal(o.failed, 1); assert.equal(s.m.size, 1);
  srv.close();
});
