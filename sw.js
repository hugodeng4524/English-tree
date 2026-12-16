/* 英语知识树 · Service Worker
 * 策略：
 *   - 页面外壳（HTML/manifest/图标）预缓存，保证离线可打开
 *   - 导航请求 network-first，离线回退缓存首页
 *   - 音频 audio/*.mp3 采用 cache-first 按需缓存：朗读过的自动缓存，离线可重听
 *   - 页面可主动发消息批量缓存当前页音频
 * 版本升级：修改 VERSION 即可让新 SW 安装并清理旧缓存。
 */
const VERSION = 'v3';
const SHELL_CACHE = 'english-tree-shell-' + VERSION;
const AUDIO_CACHE = 'english-tree-audio';
const DATA_CACHE = 'english-tree-data-' + VERSION;
const SCOPE = self.registration.scope;

const CDN_HOSTS=['cdn.jsdelivr.net','gcore.jsdelivr.net'];
function allowedOrigin(origin){
  if(origin===self.location.origin) return true;
  try{var h=new URL(origin).hostname;return CDN_HOSTS.some(c=>h===c||h.endsWith('.'+c));}catch(e){return false;}
}

const URL_INDEX = new URL('./index.html', SCOPE).toString();
const URL_MANIFEST = new URL('./manifest.webmanifest', SCOPE).toString();
const SHELL_URLS = [
  URL_INDEX,
  URL_MANIFEST,
  new URL('./icons/icon-192.png', SCOPE).toString(),
  new URL('./icons/icon-512.png', SCOPE).toString(),
  new URL('./icons/icon-maskable-512.png', SCOPE).toString(),
  new URL('./icons/apple-touch-icon.png', SCOPE).toString()
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then((c) => c.addAll(SHELL_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => (k.startsWith('english-tree-shell-') || k.startsWith('english-tree-data-')) && k !== SHELL_CACHE && k !== DATA_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!allowedOrigin(url.origin)) return;

  // 音频：cache-first 按需缓存
  if (/\/audio\/[^/]+\.mp3$/i.test(url.pathname)) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) {
          try { await cache.put(req, res.clone()); } catch (err) {}
        }
        return res;
      })
    );
    return;
  }

  // 词库数据 data/*.js：cache-first 按需缓存，访问过的天/音频映射离线可用
  if (/\/data\/(days\/day_\d+\.js|audio\.js)$/i.test(url.pathname)) {
    e.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) {
          try { await cache.put(req, res.clone()); } catch (err) {}
        }
        return res;
      })
    );
    return;
  }

  // 导航：network-first，离线回退首页
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(URL_INDEX, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(URL_INDEX))
    );
    return;
  }

  // 外壳静态资源：cache-first
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }))
  );
});

// 页面主动批量缓存音频
self.addEventListener('message', (e) => {
  const data = e.data || {};
  if (data.type !== 'CACHE_AUDIO' || !Array.isArray(data.urls)) return;
  const urls = data.urls.slice(0, 2000);
  const total = urls.length;
  (async () => {
    const cache = await caches.open(AUDIO_CACHE);
    let done = 0;
    for (const u of urls) {
      try {
        var rel=String(u).replace(/^\.\//,'');
        var abs=(/^(audio|data)\//.test(rel))?(CDN_HOSTS.length?('https://'+CDN_HOSTS[0]+'/gh/hugodeng4524/English-tree@main/'+rel):new URL(rel,SCOPE).toString()):new URL(u,SCOPE).toString();
        if (!(await cache.match(abs))) {
          const res = await fetch(abs);
          if (res && res.ok) await cache.put(abs, res.clone());
        }
      } catch (err) {}
      done++;
      const clients = await self.clients.matchAll();
      clients.forEach((c) => c.postMessage({ type: 'CACHE_PROGRESS', done, total }));
    }
    const clients = await self.clients.matchAll();
    clients.forEach((c) => c.postMessage({ type: 'CACHE_DONE', done, total }));
  })();
});
