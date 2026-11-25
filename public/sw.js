/* Iron Log service worker: notifications only. No caching and no fetch handling, so it never changes how the app loads or updates.
   iOS requires every push to show a notification, so one is always shown, with a safe default if the message is missing or bad. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { try { d = { body: event.data.text() }; } catch (x) { d = {}; } }
  if (!d || typeof d !== 'object') d = {};
  const he = d.lang !== 'en';
  const title = typeof d.title === 'string' && d.title.trim() ? d.title.slice(0, 80) : 'Iron Log';
  const body = typeof d.body === 'string' && d.body.trim() ? d.body.slice(0, 240) : (he ? 'הגיע הזמן להתאמן.' : 'Time to train.');
  event.waitUntil(self.registration.showNotification(title, { body, tag: typeof d.tag === 'string' ? d.tag.slice(0, 40) : 'ironlog-reminder',
    icon: '/icon-192.png', badge: '/icon-192.png', lang: he ? 'he' : 'en', dir: he ? 'rtl' : 'ltr', data: { url: '/' } }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow ? self.clients.openWindow('/') : undefined;
  })());
});
