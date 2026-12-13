const CACHE='kandil-clinic-v89';
const ASSETS=['./','./index.html','./manifest.webmanifest','./cloud.js?v=20261214aa','./xlsx.full.min.js',
  './icons/icon-192.png','./icons/icon-512.png','./icons/icon-maskable-512.png','./icons/icon-180.png','./icons/icon-32.png'];
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(a=>new Request(a,{cache:'reload'})))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x))))
    .then(()=>self.clients.claim())
    /* a new copy has taken over: tell every open page to reload itself, so a phone that was
       only closed and reopened never keeps showing the previous build */
    .then(()=>self.clients.matchAll({type:'window'}))
    .then(cs=>{ (cs||[]).forEach(c=>{ try{ c.postMessage({type:'reload'}); }catch(e){} }); }));
});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const url=e.request.url;
  if(url.indexOf('/m/')>=0 || url.indexOf('/m.html')>=0) return;
  // never intercept anything that is not this site: the database lives on another origin
  // and a cached reply would show stale records
  try{ if(new URL(url).origin!==self.location.origin) return; }catch(e){ return; }
  const isNav = e.request.mode==='navigate' || url.endsWith('/index.html') || url.endsWith('/');
  const isCode = url.indexOf('/cloud.js') >= 0;
  if(isNav||isCode){
    e.respondWith(
      fetch(new Request(e.request,{cache:'reload'})).then(resp=>{const cp=resp.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));return resp;})
        .catch(()=>caches.match(e.request).then(r=>r||caches.match('./index.html')))
    );
    return;
  }
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(resp=>{
    const cp=resp.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));return resp;
  })));
});
