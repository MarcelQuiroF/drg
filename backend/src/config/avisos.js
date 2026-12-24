'use strict';

// Avisos de "Listo" con la app del personal minimizada (#386, RF-65, ADR-019). Se activan con las tres variables
// AVISOS_*: sin ellas el sistema funciona igual y la app no los ofrece.
const crypto = require('crypto');

// Quién recibe el aviso: los mismos que lo ven con la app abierta, o sea los que tienen la pantalla de mesas
// (`esMesero` en frontend/pedidos/meseroLogica.js; una prueba compara las dos listas).
// ⚠ Si conviene avisar solo a quien tomó el pedido, pendiente de definir con el dueño.
const PERMISOS_PARA_RECIBIR = Object.freeze(['ordenes.ver', 'ordenes.tomar', 'comandas.ver', 'comandas.entregar']);

const leer = (nombre) => process.env[nombre]?.trim() || null;

// La clave pública que corresponde a una privada, o null si la privada no sirve
function publicaDe(privada) {
    try {
        const curva = crypto.createECDH('prime256v1');
        curva.setPrivateKey(Buffer.from(privada, 'base64url'));
        return curva.getPublicKey('base64url');
    } catch {
        return null;
    }
}

/**
 * Las claves VAPID (RFC 8292), que identifican a este servidor ante los servicios de Google, Apple y Mozilla. Se
 * leen en cada uso para que las pruebas las cambien. Lanza si están a medias o no son pareja: el servidor no arranca
 * (config/env.js), en lugar de que ningún aviso llegue y nadie sepa por qué.
 * @returns {{ publicKey: string, privateKey: string, subject: string }|null} null = avisos apagados
 */
function leerClaves() {
    const publicKey = leer('AVISOS_CLAVE_PUBLICA');
    const privateKey = leer('AVISOS_CLAVE_PRIVADA');
    const subject = leer('AVISOS_CONTACTO');
    if (!publicKey && !privateKey && !subject) return null;
    if (!publicKey || !privateKey || !subject) {
        throw new Error(
            'AVISOS_CLAVE_PUBLICA, AVISOS_CLAVE_PRIVADA y AVISOS_CONTACTO van las tres juntas (o ninguna, y no hay avisos).'
        );
    }
    if (publicaDe(privateKey) !== publicKey) {
        throw new Error('AVISOS_CLAVE_PUBLICA y AVISOS_CLAVE_PRIVADA no son pareja: genera las dos otra vez.');
    }
    // Apple rechaza los avisos si el contacto no es una de estas dos cosas
    if (!/^(https:\/\/|mailto:)[^\s]+$/.test(subject)) {
        throw new Error('AVISOS_CONTACTO tiene que ser la dirección https:// del sitio o un mailto:.');
    }
    return { publicKey, privateKey, subject };
}

module.exports = { leerClaves, PERMISOS_PARA_RECIBIR };
