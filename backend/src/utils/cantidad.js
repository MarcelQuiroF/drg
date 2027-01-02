'use strict';

// Unidades que se agregan a una orden de una vez: un producto, un juego o una línea de un pedido (#202, #563).
const { errorConEstado } = require('./orderUtils');

// Límite técnico, no del negocio (plan de la PWA, §7): cuida que un error de tipeo no mande 500 hamburguesas.
// Lo usan también los pedidos de la PWA y lo que sube la caja sin internet.
const MAX_UNIDADES = 50;

const esCantidadValida = (valor) => Number.isInteger(valor) && valor >= 1 && valor <= MAX_UNIDADES;

// Devuelve la cantidad o lanza 400. No convierte textos: con parseInt, "2abc" sumaba 2 y 1.5 sumaba 1 (#563).
function leerCantidad(valor) {
    if (!esCantidadValida(valor)) {
        throw errorConEstado(400, `La cantidad tiene que ser un número entero de 1 a ${MAX_UNIDADES}.`);
    }
    return valor;
}

module.exports = { MAX_UNIDADES, esCantidadValida, leerCantidad };
