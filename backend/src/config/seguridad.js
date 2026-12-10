'use strict';

// Cabeceras de seguridad (#179, S-2 del ADR-010) con helmet. Lo único distinto de sus valores por
// defecto está en la CSP y se justifica abajo.
const helmet = require('helmet');

// Lo que el frontend carga de afuera (ver frontend/html y frontend/css): íconos Font Awesome (cdnjs),
// fuentes de Google y Chart.js (jsDelivr). Si se agrega otro CDN, va aquí y no en un HTML.
const CDN_ESTILOS = ['https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'];
const CDN_FUENTES = ['https://cdnjs.cloudflare.com', 'https://fonts.gstatic.com'];
const CDN_SCRIPTS = ['https://cdn.jsdelivr.net'];

const directivas = {
    defaultSrc: ["'self'"],
    // Sin 'unsafe-inline': un nombre o dato que se cuele como <script> no se ejecuta. Los manejadores
    // onclick="…" tampoco corren (script-src-attr 'none'); el frontend usa addEventListener.
    scriptSrc: ["'self'", ...CDN_SCRIPTS],
    scriptSrcAttr: ["'none'"],
    // Las hojas <link>/@import solo vienen de la propia app y de los CDN. Los atributos style="…" de los
    // HTML sí se permiten (display: none en varios), pero un <style> inyectado no.
    styleSrc: ["'self'", ...CDN_ESTILOS],
    styleSrcAttr: ["'unsafe-inline'"],
    fontSrc: ["'self'", ...CDN_FUENTES],
    // Los productos y juegos guardan la URL de su foto (cualquier http/https, ver urlSegura()); data: y
    // blob: son la vista previa de la imagen que se está subiendo.
    imgSrc: ["'self'", 'data:', 'blob:', 'http:', 'https:'],
    // El frontend y la PWA llaman solo a su propia API
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    // Helmet lo activa por defecto, pero el local puede servirse por HTTP dentro del WiFi (ADR-003) y ahí
    // el navegador pediría por HTTPS los CSS y scripts de la propia app y la dejaría en blanco. La
    // redirección a HTTPS la hace Nginx (S-3).
    upgradeInsecureRequests: null
};

const cabecerasDeSeguridad = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: directivas },
    // HSTS lo manda Nginx, que es quien termina el HTTPS (S-3). Si también lo mandara la app, quedarían
    // dos cabeceras iguales, y por HTTP plano el navegador la ignora de todos modos.
    strictTransportSecurity: false
});

module.exports = { cabecerasDeSeguridad, directivas };
