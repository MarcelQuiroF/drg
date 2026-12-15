'use strict';

// Protecciones de la ruta pública GET /publico/catalogo (#218). A diferencia de /publico/puntos, aquí no
// hay datos de clientes: es el mismo catálogo que verá cualquiera en la landing. Por eso se puede cachear
// y el límite es más holgado. Orden en la ruta: CORS → cabeceras → límite por IP → consulta.
const { crearLimitador } = require('../utils/limiteDeIntentos');
const { errorConEstado } = require('../utils/orderUtils');

// ⚠ Valores técnicos de prueba, no reglas del negocio. La respuesta se cachea 5 minutos en el navegador,
// así que una persona normal consulta una vez por visita; 120 por minuto por IP solo frena a un script,
// aun si varios celulares comparten IP (CGNAT). Nginx pone su propio techo (drg_publico).
const VENTANA_MS = 60 * 1000;
const MAX_POR_IP = 120;
const SEGUNDOS_DE_CACHE = 300;

const limitePorIp = crearLimitador({ maximo: MAX_POR_IP, ventanaMs: VENTANA_MS });

// Se puede guardar y compartir (el catálogo es público), a diferencia del saldo de puntos, que va con
// no-store. Express agrega el ETag solo y responde 304 cuando llega If-None-Match con el mismo valor.
// helmet pone Cross-Origin-Resource-Policy: same-origin en toda la API; aquí se abre porque la landing
// (otro origen) tiene que poder leer esta respuesta y es información pública.
function cabeceras(req, res, next) {
    res.set('Cache-Control', `public, max-age=${SEGUNDOS_DE_CACHE}`);
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
}

function limitarPorIp(req, res, next) {
    const { permitido, reintentarEnSegundos } = limitePorIp.registrar(req.ip);
    if (permitido) return next();
    // Una respuesta 429 no debe quedar en caché: se vuelve a pedir cuando pase el límite
    res.set('Cache-Control', 'no-store');
    res.set('Retry-After', String(reintentarEnSegundos));
    const error = errorConEstado(429, 'Demasiadas consultas. Intenta de nuevo en un minuto.');
    error.datos = { codigo: 'DEMASIADAS_CONSULTAS' };
    next(error);
}

// Solo para las pruebas: cada una empieza sin consultas previas
function reiniciarLimites() {
    limitePorIp.reiniciar();
}

module.exports = { cabeceras, limitarPorIp, reiniciarLimites, LIMITES: { MAX_POR_IP, VENTANA_MS, SEGUNDOS_DE_CACHE } };
