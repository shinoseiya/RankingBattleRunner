const prefix = 'ranking-battle-runner:' + self.registration.scope + ':';
const cacheName = prefix + 'release-1';
const shell = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './assets/icon-192.png', './assets/icon-512.png', './data/categories.json',
  './js/main.js', './js/config.js', './js/game-engine.js', './js/question-generator.js',
  './js/ranking-manager.js', './js/renderer.js', './js/audio-manager.js', './js/storage.js', './js/ui.js'
];
const asRequest = file=>new Request(new URL(file,self.registration.scope),{cache:'reload'});
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll(shell.map(asRequest));
      const manifest = await cache.match(new URL('./data/categories.json',self.registration.scope));
      const {categories} = await manifest.json();
      await cache.addAll(categories.filter(category=>category.enabled!==false)
        .map(category=>asRequest('./data/rankings/'+category.file)));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names = await caches.keys();
    await Promise.all(names.filter(name=>name.startsWith(prefix)&&name!==cacheName).map(name=>caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async()=>{
    const cache = await caches.open(cacheName);
    const saved = await cache.match(event.request);
    if (saved) return saved;
    if (event.request.mode==='navigate') return (await cache.match(new URL('./index.html',self.registration.scope))) ?? fetch(event.request);
    return fetch(event.request);
  })());
});
