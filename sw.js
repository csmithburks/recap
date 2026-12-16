// Offline app shell. Bump VERSION when you change files so devices pick up the update.
const VERSION = 'recap-v2';
const SHELL = [
  './', './index.html', './styles.css', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png',
  './js/app.js', './js/ai.js', './js/calendar.js', './js/db.js', './js/gemini.js', './js/livepreview.js', './js/markdown.js',
  './js/recorder.js', './js/session.js', './js/settings.js', './js/store.js', './js/sync.js', './js/templates.js', './js/transcriber.js', './js/ui.js',
  './js/views/home.js', './js/views/meeting.js', './js/views/ask.js', './js/views/people.js', './js/views/library.js', './js/views/settings.js',
];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // never cache API calls
  // Network first (so updates arrive), falling back to cache when offline.
  e.respondWith(fetch(e.request).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return res; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
});
