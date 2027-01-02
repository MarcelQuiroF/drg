'use strict';

// Lo que un alta o una edición puede escribir (#584). El resto del cuerpo se ignora: si llegara entero
// al modelo, se podrían tocar columnas que maneja el sistema, como el estado de una mesa.
function soloCampos(datos, campos) {
    return Object.fromEntries(campos.filter((campo) => datos?.[campo] !== undefined).map((c) => [c, datos[c]]));
}

module.exports = { soloCampos };
