// SquadLab offline crests. This worker only handles the local club crests
// (assets/clubs/*.png): they are cached at install and served from the cache,
// so they work offline. Every other request is left to the browser exactly as
// before (no app-wide caching, so app updates arrive as usual).

const CACHE = 'squadlab-crests-v5';
const CRESTS = ['assets/clubs/152.png','assets/clubs/154.png','assets/clubs/158.png','assets/clubs/185.png','assets/clubs/256.png','assets/clubs/284.png','assets/clubs/431.png','assets/clubs/460.png','assets/clubs/474.png','assets/clubs/505.png','assets/clubs/600.png','assets/clubs/602.png','assets/clubs/603.png','assets/clubs/609.png','assets/clubs/617.png','assets/clubs/618.png','assets/clubs/622.png','assets/clubs/630.png','assets/clubs/639.png','assets/clubs/642.png','assets/clubs/649.png','assets/clubs/654.png','assets/clubs/665.png','assets/clubs/667.png','assets/clubs/671.png','assets/clubs/676.png','assets/clubs/679.png','assets/clubs/680.png','assets/clubs/685.png','assets/clubs/688.png','assets/clubs/691.png','assets/clubs/692.png','assets/clubs/722.png','assets/clubs/728.png','assets/clubs/735.png','assets/clubs/740.png','assets/clubs/823.png','assets/clubs/826.png','assets/clubs/828.png','assets/clubs/844.png','assets/clubs/846.png','assets/clubs/856.png','assets/clubs/857.png','assets/clubs/858.png','assets/clubs/859.png','assets/clubs/862.png','assets/clubs/865.png','assets/clubs/866.png','assets/clubs/867.png','assets/clubs/868.png','assets/clubs/871.png','assets/clubs/872.png','assets/clubs/875.png','assets/clubs/882.png','assets/clubs/886.png','assets/clubs/893.png','assets/clubs/901.png','assets/clubs/903.png','assets/clubs/906.png','assets/clubs/908.png','assets/clubs/909.png','assets/clubs/912.png','assets/clubs/914.png','assets/clubs/916.png','assets/clubs/917.png','assets/clubs/920.png','assets/clubs/923.png','assets/clubs/944.png','assets/clubs/946.png','assets/clubs/947.png','assets/clubs/948.png','assets/clubs/960.png','assets/clubs/961.png','assets/clubs/966.png','assets/clubs/981.png','assets/clubs/982.png','assets/clubs/983.png','assets/clubs/992.png','assets/clubs/1013.png','assets/clubs/1028.png','assets/clubs/1099.png','assets/clubs/1100.png','assets/clubs/1106.png','assets/clubs/1108.png','assets/clubs/1111.png','assets/clubs/1114.png','assets/clubs/1123.png','assets/clubs/1125.png','assets/clubs/1129.png','assets/clubs/1132.png','assets/clubs/1135.png','assets/clubs/1139.png','assets/clubs/1140.png','assets/clubs/1141.png','assets/clubs/1148.png','assets/clubs/1150.png','assets/clubs/1155.png','assets/clubs/1174.png','assets/clubs/1177.png','assets/clubs/1179.png','assets/clubs/1293.png','assets/clubs/1421.png','assets/clubs/1455.png','assets/clubs/1478.png','assets/clubs/1487.png','assets/clubs/1489.png','assets/clubs/1567.png','assets/clubs/1637.png','assets/clubs/1661.png','assets/clubs/1664.png','assets/clubs/1680.png','assets/clubs/1685.png','assets/clubs/1686.png','assets/clubs/1688.png','assets/clubs/1705.png','assets/clubs/1707.png','assets/clubs/1708.png','assets/clubs/1710.png','assets/clubs/1717.png','assets/clubs/1724.png','assets/clubs/1725.png','assets/clubs/1726.png','assets/clubs/1728.png','assets/clubs/1729.png','assets/clubs/1730.png','assets/clubs/1734.png','assets/clubs/1741.png','assets/clubs/1742.png','assets/clubs/1747.png','assets/clubs/1754.png','assets/clubs/1773.png','assets/clubs/1777.png','assets/clubs/1845.png','assets/clubs/1868.png','assets/clubs/1871.png','assets/clubs/1894.png','assets/clubs/1970.png','assets/clubs/2005.png','assets/clubs/2047.png','assets/clubs/2061.png','assets/clubs/2096.png','assets/clubs/2194.png','assets/clubs/2199.png','assets/clubs/2201.png','assets/clubs/2215.png','assets/clubs/2238.png','assets/clubs/121182.png','assets/clubs/121198.png','assets/clubs/121199.png','assets/clubs/814087.png','assets/clubs/879225.png','assets/clubs/1101591.png','assets/clubs/3800057.png','assets/clubs/91013387.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CRESTS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('squadlab-crests-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const base = new URL('./', self.registration.scope).pathname;
  if (!url.pathname.startsWith(`${base}assets/clubs/`) || !url.pathname.endsWith('.png')) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) c.put(e.request, res.clone());
    return res;
  }));
});
