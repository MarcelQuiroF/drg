importScripts('/html/archivos-caja.js');

const { archivos, version } = self.recursosCaja;
const prefijo = 'drg-caja-';
const nombre = prefijo + version;
self.addEventListener('install', (evento) => {
    evento.waitUntil(
        caches
            .open(nombre)
            .then((cache) =>
                cache.addAll(archivos.map((ruta) => new Request(ruta, { cache: 'reload', redirect: 'error' })))
            )
    );
});
self.addEventListener('activate', (evento) => {
    evento.waitUntil(
        (async () => {
            const claves = await caches.keys();
            await Promise.all(
                claves
                    .filter((clave) => clave.startsWith(prefijo) && clave !== nombre)
                    .map((clave) => caches.delete(clave))
            );
            await self.clients.claim();
        })()
    );
});
self.addEventListener('fetch', (evento) => {
    const { request } = evento;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin || !archivos.includes(url.pathname)) return;
    evento.respondWith(obtenerRecurso(request, url.pathname));
});

async function obtenerRecurso(request, ruta) {
    let respuesta;
    // El plazo es solo para que empiece la respuesta: una descarga lenta no se corta a la mitad.
    const corte = new AbortController();
    const plazo = setTimeout(() => corte.abort(), 3000);
    try {
        respuesta = await fetch(request, { cache: 'no-cache', signal: corte.signal });
    } catch (error) {
        const copia = await (await caches.open(nombre)).match(ruta);
        if (copia) return copia;
        throw error;
    } finally {
        clearTimeout(plazo);
    }
    if (respuesta.status === 200 && !respuesta.redirected) {
        try {
            const cache = await caches.open(nombre);
            await cache.put(ruta, respuesta.clone());
        } catch {
            // Un fallo de almacenamiento no impide usar la respuesta de red.
        }
    }
    return respuesta;
}
