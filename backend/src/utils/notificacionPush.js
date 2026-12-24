'use strict';

// El envío de una notificación Web Push (#386, ADR-019). Es el único archivo que usa la librería web-push, que cifra
// el mensaje (RFC 8291) y firma la petición (RFC 8292).
const webPush = require('web-push');

const LIMITE_MS = 10 * 1000;

// Servicios de notificaciones de los navegadores: Chrome, Edge y Samsung en Android (Google), Safari (Apple), Firefox
// (Mozilla) y Edge en Windows (Microsoft). El servidor le escribe a la dirección que manda el celular: sin esta
// lista, alguien con una sesión podría hacer que le escriba a cualquier máquina, también de su red interna (SSRF).
const SERVICIOS = ['fcm.googleapis.com', 'jmt17.google.com'];
const SERVICIOS_CON_SUBDOMINIO = ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];

function esServicioConocido(direccion) {
    if (!URL.canParse(direccion)) return false;
    const { protocol, hostname, port, username, password } = new URL(direccion);
    return (
        protocol === 'https:' &&
        !port &&
        !username &&
        !password &&
        (SERVICIOS.includes(hostname) || SERVICIOS_CON_SUBDOMINIO.some((final) => hostname.endsWith(final)))
    );
}

/**
 * @param {{ endpoint: string, p256dh: string, auth: string }} suscripcion
 * @param {object} contenido lo que lee el service worker (frontend/pedidos/sw.js)
 * @param {{ claves: object, segundos: number, tema: string }} opciones `segundos`: cuánto lo guarda el servicio si el
 *   celular no tiene señal. `tema`: un aviso sin entregar se reemplaza por otro del mismo tema.
 */
function enviar({ endpoint, p256dh, auth }, contenido, { claves, segundos, tema }) {
    return webPush.sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(contenido), {
        vapidDetails: claves,
        TTL: segundos,
        topic: tema,
        // Con el celular bloqueado, las de otra urgencia pueden esperar a que se despierte solo
        urgency: 'high',
        timeout: LIMITE_MS
    });
}

module.exports = { enviar, esServicioConocido };
