'use strict';
/* NASM Study Guide service worker.
   Strategy: network-first for pages, scripts, styles, and data.js, so a
   deploy that adds a new chapter shows up on the next online visit, with
   the cache as the offline fallback. Icons are cache-first because they
   rarely change.
   Bump VERSION whenever the precache list changes; old caches are deleted
   on activate. Adding a chapter to data.js does NOT need a version bump,
   because data.js is network-first. All paths are relative so this works
   under a GitHub Pages subpath such as /nasm-quiz/. */
const VERSION = 'nasm-quiz-v11';
const PRECACHE = [
  '.',
  'index.html',
  'styles.css',
  'app.js',
  'data.js',
  'visuals.js',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      // Cache each file on its own so one missing file cannot block the rest.
      .then((cache) => Promise.all(PRECACHE.map((path) => cache.add(path).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isIcon = /\.(png|svg|ico)$/.test(url.pathname);

  if (isIcon) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Network-first for HTML / JS / CSS / data / manifest, cache offline.
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() =>
      caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
    )
  );
});
