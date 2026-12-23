const prefix = 'ranking-battle-runner:' + self.registration.scope + ':';
const cacheName = prefix + 'kaido-release-9';
const masterPath = './data/masters/social_ranking_master_v03.json';
const masterUrl = new URL(masterPath,self.registration.scope).href;
const curriculumPath = './data/curriculum-mapping.json';
const curriculumUrl = new URL(curriculumPath,self.registration.scope).href;
const shell = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './assets/icon-192.png', './assets/icon-512.png', masterPath, curriculumPath, './js/curriculum.js',
  './js/travel.js','./js/travel-game.js',
  './data/masters/kaido_knowledge_master_v02.json','./data/masters/social_knowledge_master_v01.json','./data/masters/social_basic_question_pool_v01.json','./data/masters/social_basic_questions_v01.json',
  './assets/kaido/background_tokaido.webp','./assets/kaido/background_nakasendo.webp','./assets/kaido/background_checkpoint.webp','./assets/kaido/answer_gates_3variants.webp','./assets/kaido/traveler_running_4frames.webp','./assets/kaido/stamps_6designs.webp','./assets/kaido/rest_at_posttown.webp',
  './js/main.js', './js/config.js', './js/game-engine.js', './js/question-generator.js',
  './js/ranking-manager.js', './js/renderer.js', './js/audio-manager.js', './js/storage.js', './js/ui.js',
  './integration/nakama-sdk.js', './integration/adapter.js', './integration/game.json'
];
const asRequest = file=>new Request(new URL(file,self.registration.scope),{cache:'reload'});
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll(shell.map(asRequest));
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
    if (event.request.url === masterUrl || event.request.url === curriculumUrl) {
      try {
        const fresh = await fetch(event.request,{cache:'no-cache'});
        if (fresh.ok) {
          const data = await fresh.clone().json();
          const valid = event.request.url === masterUrl
            ? data.rules && Array.isArray(data.categories) && Array.isArray(data.rankings)
            : data.categories && data.rankings;
          if (typeof data.version==='string' && valid) {
            await cache.put(event.request,fresh.clone());
            return fresh;
          }
        }
      } catch {
        // Keep the last available master for offline sessions.
      }
      return saved ?? Response.error();
    }
    if (saved) return saved;
    if (event.request.mode==='navigate') return (await cache.match(new URL('./index.html',self.registration.scope))) ?? fetch(event.request);
    return fetch(event.request);
  })());
});
