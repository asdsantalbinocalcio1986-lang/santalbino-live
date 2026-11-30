const CACHE_PREFIX = 'santa-live-shell-';
const CACHE = `${CACHE_PREFIX}v38`;
const SHELL = [
  './home.html',
  './index.html',
  './regia.html',
  './preview.html',
  './config.js',
  './manifest.webmanifest',
  './santa-live-icon.svg?v=7',
  './hydra-goal.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const cachePromise = caches.open(CACHE);
  const network = fetch(request).then(async response => {
    if (response.ok) {
      const cache = await cachePromise;
      await cache.put(request, response.clone());
    }
    return response;
  });

  if (request.mode === 'navigate') {
    event.waitUntil(network.then(() => undefined).catch(() => undefined));
    event.respondWith(
      network.catch(async () => {
        const cache = await cachePromise;
        return (await cache.match(request)) || (await cache.match('./home.html'));
      })
    );
    return;
  }

  event.waitUntil(network.then(() => undefined).catch(() => undefined));
  event.respondWith(
    cachePromise
      .then(cache => cache.match(request))
      .then(cached => cached || network)
  );
});


self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (error) { data = {}; }
  event.waitUntil(self.registration.showNotification(String(data.title || 'SANTA Live').slice(0,100), {
    body:String(data.body || 'È disponibile un nuovo aggiornamento.').slice(0,220),
    icon:'./santa-live-icon.svg?v=7', badge:'./santa-live-icon.svg?v=7',
    tag:String(data.tag || 'santalive-update').slice(0,120), renotify:false,
    data:{url:String(data.url || './home.html')}, timestamp:Number(data.timestamp || Date.now()),
    vibrate:[120,60,120]
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async()=>{
    const fallback=new URL('./home.html',self.registration.scope);
    let target;
    try{target=new URL(event.notification.data?.url || fallback.href,self.registration.scope);if(target.origin!==self.location.origin)target=fallback}
    catch(e){target=fallback}
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of windows){if('focus'in client){try{if('navigate'in client)await client.navigate(target.href);return await client.focus()}catch(e){}}}
    if(self.clients.openWindow)return self.clients.openWindow(target.href);
  })());
});
