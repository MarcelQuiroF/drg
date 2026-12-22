'use strict';

// Límite de intentos fallidos de CI y contraseña (#174, S-1 del plan de puntos). Lo usan el login y
// toda firma con credenciales (abrir, cerrar y reabrir el día, aprobar y anular asistencias, llegada).
//
// El problema: la CI de un empleado no es secreta, así que solo protege la contraseña. Con el sistema
// abierto a internet (ADR-010), un bot puede probar miles de contraseñas por hora.
// El otro problema: si el límite fuera solo "por CI", cualquiera podría bloquear a un empleado a
// propósito escribiendo su CI mal a cada rato. El compromiso son tres contadores de FALLOS:
//   1. Por IP: una IP que falla mucho (con cualquier CI) se frena sola.
//   2. Por CI + IP: frena a quien adivina la contraseña de una CI desde una IP. Como la clave incluye la
//      IP, un atacante de afuera no bloquea al empleado que entra desde el local. Tiene dos ventanas
//      (15 min y 24 h), la segunda es la "espera creciente": quien insiste pierde el día.
//   3. Por CI, de todas las IP: frena el ataque repartido en muchas IP. Es el único que puede dejar
//      afuera al empleado de verdad, y por eso es alto: hacen falta al menos 2 IP y dura 1 hora como máximo.
// Cuando algo está bloqueado se responde 429 SIN comprobar la contraseña (aunque sea la correcta);
// si no, el atacante seguiría probando. Un inicio correcto borra el contador de esa CI en esa IP.
//
// ⚠ Todos los valores son de prueba, pendientes de definir con el dueño. Viven en memoria (ver
// limiteDeIntentos.js): un reinicio del proceso los borra.
const { crearLimitador } = require('./limiteDeIntentos');
const { errorConEstado } = require('./orderUtils');
const { registrarAcceso } = require('./registroDeAccesos');

const MINUTO = 60 * 1000;
const LIMITES = {
    POR_IP: { maximo: 20, ventanaMs: 15 * MINUTO },
    POR_CI_E_IP: { maximo: 5, ventanaMs: 15 * MINUTO },
    POR_CI_E_IP_DIA: { maximo: 15, ventanaMs: 24 * 60 * MINUTO },
    POR_CI: { maximo: 30, ventanaMs: 60 * MINUTO }
};

const porIp = crearLimitador(LIMITES.POR_IP);
const porCiEIp = crearLimitador(LIMITES.POR_CI_E_IP);
const porCiEIpDia = crearLimitador(LIMITES.POR_CI_E_IP_DIA);
const porCi = crearLimitador(LIMITES.POR_CI);

// Misma CI escrita distinto (espacios, minúsculas) = misma clave; si no, se evade cambiando una letra
const normalizar = (ci) =>
    String(ci ?? '')
        .trim()
        .toUpperCase()
        .slice(0, 64);
const ipDe = (ip) => String(ip ?? 'sin-ip');

/**
 * Lanza 429 (con `Retry-After`) si esa IP o esa CI ya agotó sus intentos fallidos. No cuenta nada, pero queda
 * en el registro de accesos (#192): `evento` es 'login' o 'firma'.
 */
function exigirCupo(ip, ci, evento) {
    const clave = normalizar(ci);
    const revisiones = [
        porIp.consultar(ipDe(ip)),
        porCiEIp.consultar(ipDe(ip), clave),
        porCiEIpDia.consultar(ipDe(ip), clave),
        porCi.consultar(clave)
    ];
    const bloqueo = revisiones
        .filter((r) => !r.permitido)
        .sort((a, b) => b.reintentarEnSegundos - a.reintentarEnSegundos)[0];
    if (!bloqueo) return;
    registrarAcceso(evento, 'bloqueado', { ip, ci });
    const minutos = Math.ceil(bloqueo.reintentarEnSegundos / 60);
    const error = errorConEstado(429, `Demasiados intentos fallidos. Intenta de nuevo en ${minutos} minuto(s).`);
    error.headers = { 'Retry-After': String(bloqueo.reintentarEnSegundos) };
    error.datos = { codigo: 'DEMASIADOS_INTENTOS' };
    throw error;
}

/** Cuenta un intento fallido en los cuatro contadores. */
function registrarFallo(ip, ci) {
    const clave = normalizar(ci);
    porIp.registrar(ipDe(ip));
    porCiEIp.registrar(ipDe(ip), clave);
    porCiEIpDia.registrar(ipDe(ip), clave);
    porCi.registrar(clave);
}

/** Un inicio correcto limpia lo de esa CI en esa IP (no lo de la IP ni el global de la CI). */
function registrarExito(ip, ci) {
    const clave = normalizar(ci);
    porCiEIp.olvidar(ipDe(ip), clave);
    porCiEIpDia.olvidar(ipDe(ip), clave);
}

// Solo para las pruebas
function reiniciarLimites() {
    [porIp, porCiEIp, porCiEIpDia, porCi].forEach((l) => l.reiniciar());
}

module.exports = { exigirCupo, registrarFallo, registrarExito, reiniciarLimites, LIMITES };
