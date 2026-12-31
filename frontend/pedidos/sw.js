const PREFIJO_CACHE = 'drg-pedidos-';
// Versionar el almacenamiento cuando cambie su estructura.
const CACHE = `${PREFIJO_CACHE}v3`;
const alcance = new URL(self.registration.scope);
const cascara = [
    'index.html',
    'estilos.css',
    'tema.js',
    'pedidos.js',
    'sonidoListos.js',
    'avisos.js',
    'api.js',
    'consulta.js',
    'logica.js',
    'carrito.js',
    'meseroLogica.js',
    'mesero.js',
    'cocina.js',
    'partes.js',
    'manifest.webmanifest',
    '/css/base/variables.css',
    '/css/base/reset.css',
    '/css/base/fuentes.css',
    '/css/componentes/botones.css',
    '/css/componentes/formularios.css',
    '/css/componentes/modales.css',
    '/css/componentes/accesibilidad.css',
    '/js/utils.js',
    '/js/reservaMesa.js',
    '/js/valorDescuento.js',
    '/puntos/img/logo.webp',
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
    // La app lo pregunta antes de suscribirse: una versión anterior de este archivo no sabe mostrar avisos (#386)
    if (evento.data === 'AVISOS') evento.ports[0].postMessage('AVISOS');
});

// Aviso de "Listo" con la app minimizada o el celular bloqueado (RF-65, #386, ADR-019).
async function mostrarAviso(evento) {
    let datos;
    try {
        datos = evento.data.json();
    } catch {
        // Sin datos legibles se muestra igual, con el texto de abajo.
    }
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const aLaVista = ventanas.some(
        ({ url, visibilityState }) => visibilityState === 'visible' && url.startsWith(alcance.href)
    );
    // Se muestra SIEMPRE: iPhone quita el permiso a la app que recibe un aviso y no lo muestra. Con la app a la vista va
    // en silencio, porque ella ya suena y vibra.
    await self.registration.showNotification(datos?.titulo || 'Pedidos · Mesa Dragón', {
        body: datos?.texto || 'Hay un pedido listo.',
        icon: new URL('/puntos/img/icono-192.png', alcance).href,
        lang: 'es-BO',
        silent: aLaVista,
        ...(datos?.tag ? { tag: datos.tag, renotify: !aLaVista } : {}),
        ...(aLaVista ? {} : { vibrate: [200, 100, 200] })
    });
}

async function abrirPedidos() {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const abierta = ventanas.find(({ url }) => url.startsWith(alcance.href));
    return abierta ? abierta.focus() : self.clients.openWindow(alcance.href);
}

self.addEventListener('push', (evento) => evento.waitUntil(mostrarAviso(evento)));

self.addEventListener('notificationclick', (evento) => {
    evento.notification.close();
    evento.waitUntil(abrirPedidos());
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
