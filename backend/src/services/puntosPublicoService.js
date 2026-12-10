'use strict';

// Consulta pública del saldo de Dragomonedas (#170, I-8 del plan de puntos §7). Es la única lectura de
// datos de clientes que se hace SIN sesión, así que devuelve lo mínimo: el saldo y nada más. Un número
// que no es cliente responde 0, igual que un cliente con saldo 0: la respuesta no revela quién es cliente.
const { Cliente } = require('../models');
const { errorConEstado } = require('../utils/orderUtils');
const { normalizarTelefono, esCelularBoliviano } = require('../utils/telefono');

/**
 * Deja el número normalizado o lanza 400 NUMERO_INVALIDO. Solo acepta texto o número: un objeto o una
 * lista nunca son un teléfono (y no se convierten a texto para "adivinar" uno).
 * El mensaje no repite lo que mandó el cliente.
 */
function leerTelefonoPublico(valor) {
    const telefono = typeof valor === 'string' || typeof valor === 'number' ? normalizarTelefono(valor) : null;
    if (!esCelularBoliviano(telefono)) {
        const error = errorConEstado(400, 'Escribe tu número de celular de 8 dígitos.');
        error.datos = { codigo: 'NUMERO_INVALIDO' };
        throw error;
    }
    return telefono;
}

/** El saldo de un número ya normalizado. 0 si no existe. Solo lee. */
async function consultarSaldo(telefono) {
    const cliente = await Cliente.findOne({ where: { telefono }, attributes: ['puntos'] });
    return { puntos: cliente?.puntos ?? 0 };
}

module.exports = { leerTelefonoPublico, consultarSaldo };
