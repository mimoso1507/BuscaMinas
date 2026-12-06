// Service worker mínimo: permite "instalar" la página (cuando el navegador lo admite).
// No guarda nada en caché: el juego necesita al anfitrión en la red.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
