// Keeps one whole copy of the game, for opening it without a connection. With a connection everything still comes
// from the site, so a new version is never held back. A script added to js/ has to be added here too.
const KEPT = 'quiet-pines', THREE = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
const FILES = ['./', ...['main', 'audio', 'places', 'post', 'props', 'shaders', 'tree', 'trees', 'util', 'world'].map(n => `js/${n}.js`), THREE].map(u => new URL(u, location).href);
const HOME = FILES[0], away = new Set(); // away: pages that were opened from the copy, and so take everything from it

// all of it or nothing, so that the copy never mixes two versions
async function keep() {
  const box = await caches.open(KEPT), got = await Promise.all(FILES.map(async u => {
    if (u === THREE && await box.match(u)) return null; // (this one never changes)
    const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u); return [u, new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') } })];
  }));
  for (const pair of got) if (pair) await box.put(...pair);
}
const kept = async u => (await (await caches.open(KEPT)).match(u)) || Response.error();

async function open(e) {
  let late; const slow = new Promise((_, no) => { late = setTimeout(no, 5000); });
  try { return await Promise.race([fetch(e.request), slow]); }
  catch { const r = await kept(HOME); if (r.type === 'error') return fetch(e.request); away.add(e.resultingClientId); return r; }
  finally { clearTimeout(late); }
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => { if (e.data === 'keep') e.waitUntil(keep().catch(() => {})); });
self.addEventListener('fetch', e => {
  const u = e.request.url.split(/[?#]/)[0]; if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') { if (u === HOME || u === HOME + 'index.html') e.respondWith(open(e)); return; }
  if (FILES.includes(u)) e.respondWith(away.has(e.clientId) ? kept(u) : fetch(e.request).catch(() => kept(u)));
});
