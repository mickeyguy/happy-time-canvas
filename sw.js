/* 分享码从 SW 自身注册 URL 动态解析（SW 由 index.html 用 addCode('./sw.js') 注册，
   URL 自带 ?sharecode=xxx）；老站/新站各自带各自的码，不硬编码。
   本地无码时 Q 为空串，行为退化为无参数。 */
const CODE = (function(){
  try{
    const m=/[?&]sharecode=([^&]+)/.exec(self.location.search||'');
    if(m)return decodeURIComponent(m[1]);
  }catch(e){}
  return '';
})();
const CACHE = 'hpyx-v60';
const ROOT = new URL('./', self.location.href).href;
const Q = CODE ? ('?sharecode=' + CODE) : '';
/* 只预缓存「打开就必须有」的几样东西。背景图（1.6MB）和 10 个图案包
   改成用到才缓存：首次打开不用先等 1.6MB 下完，玩到哪关存哪关。 */
const ASSETS = [
  ROOT + Q,
  ROOT + 'index.html' + Q,
  ROOT + 'apple-touch-icon.png' + Q,
  ROOT + 'icon-192.png' + Q,
  ROOT + 'manifest.webmanifest' + Q
];
/* 联网没响应超过 3.5s 就直接吃缓存：iOS 上弱网/抖动时，
   否则导航请求会一直挂住，页面白屏甚至被系统杀掉（表现为「闪退」） */
const NET_TIMEOUT = 3500;
function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('net timeout')), ms))
  ]);
}
/* 图案包和背景图内容稳定、URL 带版本串，走「缓存优先 + 后台刷新」，
   第二次进同一关是秒开；其余资源仍旧「联网优先」，保证改动能立刻生效。 */
const STATIC_RE = /\/(tiles\/|bg-lv\d+\.jpg)/;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(ASSETS.map(async (u) => {
      try {
        const r = await withTimeout(fetch(u, { cache: 'reload' }), NET_TIMEOUT);
        if (r && r.ok) await c.put(u, r.clone());
      } catch (_) {}
    }));
    try { await self.skipWaiting(); } catch (_) {}
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    try { await self.clients.claim(); } catch (_) {}
  })());
});

// 联网取最新；失败、403 或超时就回缓存；断网导航兜底到首页
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    /* 老站静态资源不带 sharecode 一律 403，这里统一补上（仅在有码时） */
    if (CODE && !u.searchParams.has('sharecode')) u.searchParams.set('sharecode', CODE);
    const key = u.href;
    const isStatic = STATIC_RE.test(u.pathname);

    /* 静态包优先吃缓存，同时在后台悄悄更新（下次进来就是新的） */
    if (isStatic) {
      const cached = await caches.match(key);
      if (cached) {
        fetch(key, { credentials: 'same-origin' })
          .then((r) => { if (r && r.ok && r.type !== 'opaque') c.put(key, r.clone()).catch(() => {}); })
          .catch(() => {});
        return cached;
      }
    }

    try {
      /* 用补过 sharecode 的 key 去取，否则首次请求（无分享码）必然 403，
         缓存没建好时就取不到图 */
      const res = await withTimeout(fetch(key, { credentials: 'same-origin' }), NET_TIMEOUT);
      if (res && res.ok && res.type !== 'opaque') {
        c.put(key, res.clone()).catch(() => {});
        return res;
      }
    } catch (_) {}

    const hit = (await caches.match(key)) || (await caches.match(req));
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const home = (await caches.match(ROOT + Q)) || (await caches.match(ROOT + 'index.html' + Q));
      if (home) return home;
    }
    return new Response('offline', { status: 503, statusText: 'offline' });
  })());
});