const PREFIJO_CACHE = 'drg-pedidos-';
// Versionar el almacenamiento cuando cambie su estructura.
const CACHE = `${PREFIJO_CACHE}v2`;
const alcance = new URL(self.registration.scope);
const cascara = [
    'index.html',
    'estilos.css',
    'pedidos.js',
    'sonidoListos.js',
    'api.js',
    'consulta.js',
    'logica.js',
    'carrito.js',
    'meseroLogica.js',
    'mesero.js',
    'manifest.webmanifest',
    '/css/base/variables.css',
    '/css/base/reset.css',
    '/css/base/fuentes.css',
    '/css/componentes/botones.css',
    '/css/componentes/formularios.css',
    '/css/componentes/modales.css',
    '/js/utils.js',
    '/js/reservaMesa.js',
    '/puntos/img/icono-192.png',
    '/puntos/img/icono-512.png',
    '/puntos/img/icono-maskable-512.png',
    '/puntos/img/apple-touch-icon.png'
].map((ruta) => new URL(ruta, alcance).href);

self.addEventListener('install', (evento) => {
    evento.waitUntil(
        caches
            .open(CACHE)
            .then((cache) =>
                cache.addAll(cascara.map((url) => new Request(url, { cache: 'reload', redirect: 'error' })))
            )
    );
});

self.addEventListener('activate', (evento) => {
    evento.waitUntil(
        caches
            .keys()
            .then((claves) =>
                Promise.all(
                    claves
                        .filter((clave) => clave.startsWith(PREFIJO_CACHE) && clave !== CACHE)
                        .map((clave) => caches.delete(clave))
                )
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', (evento) => {
    if (evento.data === 'ACTUALIZAR') evento.waitUntil(self.skipWaiting());
});

async function obtenerRecurso(request, recurso) {
    let respuesta;
    try {
        respuesta = await fetch(request, { cache: 'no-cache' });
    } catch (error) {
        const cache = await caches.open(CACHE);
        const guardada = await cache.match(recurso);
        if (guardada) return guardada;
        throw error;
    }

    if (respuesta.status === 200 && !respuesta.redirected) {
        try {
            const cache = await caches.open(CACHE);
            await cache.put(recurso, respuesta.clone());
        } catch {
            // La respuesta de red se puede servir aunque falle el almacenamiento.
        }
    }
    return respuesta;
}

self.addEventListener('fetch', (evento) => {
    const { request } = evento;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== alcance.origin || url.pathname.startsWith('/api/')) return;
    const recurso = url.pathname === alcance.pathname ? cascara[0] : url.origin + url.pathname;
    if (!cascara.includes(recurso)) return;

    evento.respondWith(obtenerRecurso(request, recurso));
});
