'use strict';

// Consulta pública del saldo de Dragomonedas (#170, I-8 del plan de puntos §7). Es la única lectura de
// datos de clientes que se hace SIN sesión, así que devuelve lo mínimo: el saldo y nada más. Un número
// que no es cliente responde 0, igual que un cliente con saldo 0: la respuesta no revela quién es cliente.
const { Cliente } = require('../models');
const { errorConEstado } = require('../utils/orderUtils');
const { leerCelular, telefonoGuardado } = require('../utils/telefono');

/**
 * Deja el número como se guarda en la base o lanza 400 NUMERO_INVALIDO. Solo acepta texto o número: un
 * objeto o una lista nunca son un teléfono (y no se convierten a texto para "adivinar" uno).
 * El mensaje no repite lo que mandó el cliente.
 */
function leerTelefonoPublico(valor) {
    const celular = leerCelular(valor);
    if (celular === null) {
        const error = errorConEstado(
            400,
            'Escribe tu número de celular. Si es de otro país, con + y el código de país.'
        );
        error.datos = { codigo: 'NUMERO_INVALIDO' };
        throw error;
    }
    return telefonoGuardado(celular);
}

/** El saldo de un número ya normalizado. 0 si no existe. Solo lee. */
async function consultarSaldo(telefono) {
    const cliente = await Cliente.findOne({ where: { telefono }, attributes: ['puntos'] });
    return { puntos: cliente?.puntos ?? 0 };
}

module.exports = { leerTelefonoPublico, consultarSaldo };
