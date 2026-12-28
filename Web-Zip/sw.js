// Cache the app only. Files chosen by users never enter the request or cache APIs.
const prefix = 'web-zip-' + self.registration.scope + '-'
const version = prefix + 'v1'
const urls = [
  './', 'index.html', 'theme.js', 'style.css', 'app.js', 'io.js', 'files.js',
  'art/web-zip.svg', 'art/folder.svg', 'vendor/outfit.woff2', 'worker.js',
  'engine/codec.js', 'vendor/zip.min.js', 'vendor/archive.js', 'vendor/archive.wasm',
].map(path => new URL(path, self.registration.scope).href)

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(urls.map(url => new Request(url, { cache: 'reload' })))
  ))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== version) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || !urls.includes(request.url)) return
  event.respondWith(caches.open(version).then(cache =>
    cache.match(request).then(hit => hit || fetch(request))
  ))
})
