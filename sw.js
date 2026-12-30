/* 離線快取：核心檔案安裝時就存，字型與轉檔元件在背景補齊 */
const V = 'reader-0.16.0-3dcdfeed', L = 'reader-lib-1';      // 改程式換 V；換字型或元件才需要換 L
const CORE = ['./', 'index.html', 'version.js', 'pair.js', 'md.js', 'speech.js', 'word.js', 'app.js', 'convert.js', 'formats.js', 'export.js', 'manifest.webmanifest', 'icon-192.png'];
const MORE = ['pdf.worker.js', 'cmaps.json', 'dict.1.bin', 'dict.2.bin', 'noto-tc-r.1.bin', 'noto-tc-r.2.bin', 'noto-tc-b.1.bin', 'noto-tc-b.2.bin', 'mammoth.browser.min.js', 'pdf.min.js', 'pdfmake.min.js', 'index.umd.js', 'jszip.min.js', 'xlsx.full.min.js', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('reader-') && k !== V && k !== L).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 頁面載入後才在背景補齊大型元件，不擋住開啟
self.addEventListener('message', e => { if (e.data === 'fill') e.waitUntil(caches.open(L).then(c => Promise.all(MORE.map(async u => { if (!await c.match(u)) await c.add(u).catch(() => { }); })))); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method === 'POST' && u.pathname.endsWith('/share')) {        // 從手機「分享」選單收到檔案
    e.respondWith((async () => { const f = (await r.formData()).get('file'); if (f) (await caches.open('shared')).put('file', new Response(f, { headers: { 'x-name': encodeURIComponent(f.name) } })); return Response.redirect('./?shared', 303); })());
    return;
  }
  if (r.method !== 'GET' || (u.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(u.host))) return;
  e.respondWith(caches.match(r, { ignoreSearch: r.mode === 'navigate' }).then(hit => hit || fetch(r).then(res => { if (res.ok || res.type === 'opaque') { const c = res.clone(); caches.open(u.origin === location.origin ? V : L).then(k => k.put(r, c)); } return res; })));
});
