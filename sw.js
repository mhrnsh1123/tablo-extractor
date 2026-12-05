// نسخه را با هر تغییر فایل‌ها یکی بالا ببرید تا گوشی‌ها نسخه‌ی جدید را بگیرند
const CACHE = 'tablo-v15';
const FILES = ['./','index.html','parser.js','manifest.webmanifest','lib/pdf.min.js','lib/pdf.worker.min.js','lib/exceljs.min.js','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','fonts/Vazirmatn-Regular.woff2','fonts/Vazirmatn-Bold.woff2'];
self.addEventListener('install', e => {
  // cache:'reload' تا نسخه‌ی تازه از سرور گرفته شود، نه کپی قدیمی مرورگر
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fetch(new Request(f, {cache: 'reload'})).then(r => { if (!r.ok) throw new Error(f); return c.put(f, r); })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // صفحه و کد برنامه: اول اینترنت (برای گرفتن آخرین نسخه)، اگر نبود از حافظه
  const fresh = req.mode === 'navigate' || /\/(index\.html|parser\.js|sw\.js)?(\?.*)?$/.test(new URL(req.url).pathname + new URL(req.url).search) || req.url.endsWith('parser.js');
  if (fresh) {
    e.respondWith(fetch(req, {cache: 'no-cache'}).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req.mode === 'navigate' ? 'index.html' : req, copy)); }
      return res;
    }).catch(() => caches.match(req, {ignoreSearch: true}).then(h => h || caches.match('index.html'))));
    return;
  }
  // کتابخانه‌ها و آیکون‌ها: اول از حافظه
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
