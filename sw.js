/* tasmee service worker — shell cache + downloaded audio cache (offline mode). */
const CACHE = 'tasmee-v17-71';
const RECOGNITION = 'tasmea-recognition-v1';
const AUDIO = 'tas16-audio';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => fetch(new Request(u, { cache: 'reload' }))
        .then((r) => {
          if (!r.ok) throw new Error('Could not cache '+u);
          return c.put(u, r);
        }).catch((err) => {
          if (u === './index.html') throw err;
        }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tasmee-v') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cachedAudio(request, response) {
  const range = request.headers.get('Range');
  if (!range || response.status !== 200) return response;

  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  const audio = await response.blob();
  const size = audio.size;
  const invalid = () => new Response(null, {
    status: 416,
    headers: { 'Content-Range': 'bytes */' + size }
  });
  if (!match || (!match[1] && !match[2]) || !size) return invalid();
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start >= size || end < start) return invalid();
  const type = response.headers.get('Content-Type') || 'audio/mpeg';
  return new Response(audio.slice(start, end + 1, type), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size
    }
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // downloaded ayah audio (cross-origin, cached by the app's download manager)
  if (url.hostname === 'everyayah.com') {
    e.respondWith(
      caches.open(AUDIO).then((c) => c.match(req, { ignoreSearch: false })).then((hit) => {
        if (hit) return cachedAudio(req, hit);
        return fetch(req).catch(() => new Response('', { status: 504 }));
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return; // never touch other cross-origin requests

  const appRoot = new URL('./', self.registration.scope);
  const appIndex = new URL('index.html', appRoot);
  const recognitionPath = url.pathname.startsWith(new URL('offline/', appRoot).pathname) ||
    url.pathname.startsWith(new URL('bench/model/', appRoot).pathname);
  if (recognitionPath) {
    e.respondWith(caches.match(req, { cacheName: RECOGNITION }).then(hit => hit || fetch(req)));
    return;
  }
  if (req.mode === 'navigate' && [appRoot.pathname, appIndex.pathname].includes(url.pathname)) {
    e.respondWith((async () => {
      let response;
      try {
        response = await fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }));
      } catch (_) {}
      if (response?.ok) {
        try {
          const cache = await caches.open(CACHE);
          await cache.put('./index.html', response.clone());
        } catch (_) {}
        return response;
      }
      const cached = await caches.match('./index.html', { cacheName: CACHE });
      return cached || response || new Response('', { status: 504 });
    })());
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && url.pathname.includes('/icons/')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }))
  );
});
