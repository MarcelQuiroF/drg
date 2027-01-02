'use strict';

// CORS (#179, S-2 del ADR-010). El frontend se sirve desde la misma API, así que sus peticiones son del
// mismo origen y CORS no interviene. CORS solo hace falta para otro origen que sí deba llamar a la API
// (más adelante la app móvil o la PWA). Por eso solo se aceptan los orígenes de CORS_ORIGINS y,
// si no está, los de desarrollo local. Un origen no listado no recibe cabeceras CORS y el navegador
// bloquea la respuesta; no se responde con error para no estorbar a curl, a Postman ni a las pruebas.
const cors = require('cors');

// Un origen es esquema + servidor + puerto, sin ruta (https://mesadragon.example, http://localhost:3000)
function normalizarOrigen(texto, variable = 'CORS_ORIGINS') {
    let url;
    try {
        url = new URL(texto);
    } catch {
        throw new Error(`${variable}: "${texto}" no es un origen válido (ejemplo: https://mesadragon.example).`);
    }
    const esOrigen = (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === texto.replace(/\/$/, '');
    if (!esOrigen) {
        throw new Error(
            `${variable}: "${texto}" tiene que ser solo esquema, servidor y puerto, sin ruta (ejemplo: https://mesadragon.example).`
        );
    }
    return url.origin;
}

// Lista de orígenes permitidos. "*" no se acepta: abriría la API a cualquier sitio, que es lo que se
// quita con #179.
function leerOrigenesPermitidos(env = process.env) {
    const configurado = (env.CORS_ORIGINS || '')
        .split(',')
        .map((origen) => origen.trim())
        .filter(Boolean);

    if (configurado.length === 0) {
        const puerto = env.PORT || 3000;
        return [`http://localhost:${puerto}`, `http://127.0.0.1:${puerto}`];
    }
    return [...new Set(configurado.map((origen) => normalizarOrigen(origen)))];
}

function crearCors(env = process.env) {
    const permitidos = leerOrigenesPermitidos(env);
    return cors({
        origin: (origen, callback) => callback(null, !origen || permitidos.includes(origen))
    });
}

// CORS de la ruta pública del catálogo (#218), aparte del CORS_ORIGINS de arriba. Hoy la landing sale del
// mismo servidor (ADR-021) y no lo necesita; solo hace falta si se publica en otro origen, porque ahí el
// navegador exige CORS. Va en su propia variable, LANDING_ORIGINS, para que abrir la landing NO abra el
// resto de la API a ese origen: el login, el POS y el panel siguen sin cabeceras CORS. Sin la variable no se acepta
// ningún origen (no hay un valor por defecto de desarrollo: la landing local usa el proxy de Vite).
function leerOrigenesLanding(env = process.env) {
    const configurado = (env.LANDING_ORIGINS || '')
        .split(',')
        .map((origen) => origen.trim())
        .filter(Boolean);
    return [...new Set(configurado.map((origen) => normalizarOrigen(origen, 'LANDING_ORIGINS')))];
}

// Solo GET y HEAD, sin credenciales: la ruta es anónima y de solo lectura, así que no hay cookie ni
// token que proteger, y el navegador no manda ninguno. Con `origin` como función, el paquete cors agrega
// `Vary: Origin`: una caché no le entrega a un origen la respuesta pensada para otro.
function crearCorsLanding(env = process.env) {
    const permitidos = leerOrigenesLanding(env);
    return cors({
        origin: (origen, callback) => callback(null, Boolean(origen) && permitidos.includes(origen)),
        methods: ['GET', 'HEAD'],
        credentials: false,
        maxAge: 600
    });
}

module.exports = { crearCors, leerOrigenesPermitidos, crearCorsLanding, leerOrigenesLanding };
