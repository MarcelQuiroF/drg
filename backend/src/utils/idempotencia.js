'use strict';

// Claves de idempotencia (#282, ADR-016 decisión 14) para abrir una orden, prestar un juego y cobrar.
//
// La caja manda una `clave` (UUID) que genera al empezar la acción y reusa en cada reintento. El
// servidor guarda la clave con la `huella` (SHA-256 de lo que se pidió) en la fila que crea:
// - misma clave y misma huella = reintento: se responde lo que se guardó, sin crear nada (200, repetido);
// - misma clave con otra huella = otra cosa con una clave ya usada: 409 CLAVE_USADA;
// - sin clave, todo funciona como antes.
//
// Es el mismo patrón que los descuentos (#248), los pedidos de la PWA (#202) y las Dragomonedas (#164).

const crypto = require('crypto');
const { UniqueConstraintError } = require('sequelize');
const { sequelize } = require('../models');
const { errorConEstado } = require('./orderUtils');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// null si no vino; 400 si no es un UUID. Se guarda en minúsculas: la misma clave escrita en mayúsculas
// es la misma clave.
function leerClave(clave, deQue) {
    if (clave === undefined || clave === null) return null;
    if (typeof clave !== 'string' || !UUID.test(clave)) {
        throw errorConEstado(400, `La clave ${deQue} tiene que ser un UUID.`);
    }
    return clave.toLowerCase();
}

// SHA-256 de lo que se pidió, ya normalizado: dos reintentos con lo mismo tienen la misma huella
const huellaDe = (contenido) => crypto.createHash('sha256').update(JSON.stringify(contenido)).digest('hex');

function errorClaveUsada(mensaje) {
    const error = errorConEstado(409, mensaje);
    error.datos = { codigo: 'CLAVE_USADA' };
    return error;
}

/**
 * Corre `trabajo(t)` en una transacción. Con clave, cuida que un reintento no duplique:
 * 1. Antes de bloquear nada, `revisar(t)` busca la clave: un reintento de algo ya guardado responde
 *    enseguida, aunque después se haya cerrado el día o cobrado la orden.
 * 2. `trabajo` vuelve a llamar a `revisar(t)` DESPUÉS de sus bloqueos: si el original estaba en curso,
 *    el reintento esperó en el mismo bloqueo y ahora lo ve.
 * 3. Si aun así dos llegan juntos (por ejemplo, la misma clave en dos mesas, que no comparten
 *    bloqueo), la restricción única de la clave hace fallar al segundo: se atrapa y se responde como
 *    en el paso 1.
 * @param {{ clave: string|null, restriccion: string, revisar: Function, trabajo: Function }} p
 */
async function conIdempotencia({ clave, restriccion, revisar, trabajo }) {
    if (!clave) return sequelize.transaction((t) => trabajo(t));
    try {
        return await sequelize.transaction(async (t) => (await revisar(t)) || trabajo(t));
    } catch (error) {
        if (error instanceof UniqueConstraintError && error.parent?.constraint === restriccion) {
            const repetido = await sequelize.transaction((t) => revisar(t));
            if (repetido) return repetido;
        }
        throw error;
    }
}

module.exports = { leerClave, huellaDe, errorClaveUsada, conIdempotencia };
