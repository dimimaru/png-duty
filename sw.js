const CACHE = 'png-duty-shell-v72-pairs';
const SHELL = ['./assets/med-expression71.webp','./assets/310c-0.webp','./assets/310c-1.webp','./assets/310c-2.webp','./assets/pitcha61.webp','./assets/tt14-0.webp','./assets/tt14-1.webp','./assets/kn14-0.webp','./assets/kn14-1.webp','./assets/pc14-0.webp','./assets/pc14-1.webp','./assets/yp14.webp','./assets/df14-0.webp','./assets/df14-1.webp','./assets/df14-2.webp','./assets/df14-3.webp','./assets/87c0-0.webp','./assets/87c0-1.webp','./assets/87c0-2.webp','./assets/87c0-3.webp','./assets/87c0-4.webp','./assets/87c0-5.webp','./assets/sk15-0.webp','./assets/sk15-1.webp','./assets/sk15-2.webp','./assets/charin15-0.webp','./assets/charin15-1.webp','./assets/charin15-2.webp','./assets/charin15-3.webp','./assets/a5eb-0.webp','./assets/a5eb-1.webp','./assets/a5eb-2.webp','./assets/lekpolo-0.webp','./assets/lekpolo-1.webp','./assets/lekpolo-2.webp','./assets/f24c-0.webp','./assets/f24c-1.webp','./assets/f24c-2.webp','./assets/99f7-0.webp','./assets/99f7-1.webp','./assets/99f7-2.webp','./assets/394c-0.webp','./assets/394c-1.webp','./assets/394c-2.webp','./assets/7ecc-0.webp','./assets/7ecc-1.webp','./assets/7ecc-2.webp','./assets/edbc-0.webp','./assets/edbc-1.webp','./assets/edbc-2.webp','./assets/ef09-0.webp','./assets/ef09-1.webp','./assets/ef09-2.webp','./assets/7b56-0.webp','./assets/7b56-1.webp','./assets/7b56-2.webp','./assets/33bb-0.webp','./assets/33bb-1.webp','./assets/33bb-2.webp','./assets/8ca4-0.webp','./assets/8ca4-1.webp','./assets/8ca4-2.webp','./assets/863e-0.webp','./assets/863e-1.webp','./assets/863e-2.webp','./assets/5b4f-0.webp','./assets/5b4f-1.webp','./assets/5b4f-2.webp','./assets/2f54-0.webp','./assets/2f54-1.webp','./assets/2f54-2.webp','./assets/481b-0.webp','./assets/481b-1.webp','./assets/481b-2.webp','./assets/9795-0.webp','./assets/9795-1.webp','./assets/9795-2.webp','./assets/c76a-0.webp','./assets/c76a-1.webp','./assets/c76a-2.webp','./assets/ch380.webp','./assets/ch381.webp','./assets/ch382.webp','./assets/ch383.webp','./assets/ch384.webp','./assets/ch385.webp','./assets/ch386.webp','./assets/ch387.webp','./assets/ch388.webp','./assets/1520.webp','./assets/1521.webp','./assets/1522.webp','./assets/1523.webp','./assets/1d50.webp','./assets/1d51.webp','./assets/1d52.webp','./assets/1d53.webp','./assets/39c0.webp','./assets/39c1.webp','./assets/39c2.webp','./assets/39c3.webp','./assets/62a0.webp','./assets/62a1.webp','./assets/62a2.webp','./assets/8a50.webp','./assets/8a51.webp','./assets/8a52.webp','./assets/8a53.webp','./assets/ef60.webp','./assets/ef61.webp','./assets/ef62.webp','./assets/sx0.webp','./assets/avatar-895-768.webp', './assets/avatar-ff1-768.webp', './assets/avatar-18f-768.webp','./assets/avatar-615-768.webp','./assets/avatar-482-768.webp','./assets/avatar-3d9-768.webp','./assets/avatar-b59-768.webp', './', './index.html', './style.css?v=pairs72', './app.js?v=pairs72', './birthday.js', './parser.js', './schedule.js', './sheets.js', './storage.js', './demo.js', './config.js', './opd.js', './or.js', './or-ui.js', './names.js', './er-sync.js', './er-sync-config.js', './manifest.webmanifest','./assets/icon-192.png','./assets/icon-512.png','./assets/icon-180.png','./assets/birthday-53.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('png-duty-shell-') && k !== CACHE).map(k => caches.delete(k)))), self.clients.claim()]));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith((async () => {
    try {
      const response=await fetch(event.request,{cache:'no-cache'});
      if(response.ok) {
        const cache=await caches.open(CACHE);
        await cache.put(event.request,response.clone());
      }
      return response;
    } catch {
      return (await caches.match(event.request)) || (event.request.mode==='navigate' ? await caches.match('./index.html') : undefined) || Response.error();
    }
  })());
});
