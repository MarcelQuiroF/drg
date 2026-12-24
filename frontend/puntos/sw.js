const PREFIJO_CACHE = 'drg-puntos-';
// Versionar el almacenamiento cuando cambie su estructura.
const CACHE = `${PREFIJO_CACHE}v1`;
const alcance = new URL(self.registration.scope);
const cascara = [
    './index.html',
    './estilos.css',
    './puntos.js',
    './logica.js',
    './telefono.js',
    './manifest.webmanifest',
    './img/logo.webp',
    './img/dragon.webp',
    './img/icono-192.png',
    './img/icono-512.png',
    './img/icono-maskable-512.png',
    './img/apple-touch-icon.png',
    './fuentes/pirata-one.woff2',
    './fuentes/cinzel.woff2',
    './fuentes/quicksand.woff2'
].map((ruta) => new URL(ruta, alcance).href);
const entrada = cascara[0];

self.addEventListener('install', (evento) => {
    evento.waitUntil(
        caches.open(CACHE).then((cache) => cache.addAll(cascara.map((url) => new Request(url, { cache: 'reload' }))))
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
    );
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
            // Si el navegador impide guardar la copia, aún se puede servir la respuesta de red.
        }
    }
    return respuesta;
}

self.addEventListener('fetch', (evento) => {
    const { request } = evento;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== alcance.origin || !url.pathname.startsWith(alcance.pathname)) return;

    const recurso = url.pathname === alcance.pathname ? entrada : url.origin + url.pathname;
    if (!cascara.includes(recurso)) return;

    evento.respondWith(obtenerRecurso(request, recurso));
});
