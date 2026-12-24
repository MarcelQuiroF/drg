'use strict';

// Estados de una unidad de comanda (#204, plan de la PWA del personal §4, RF-64 y RF-65). Son los
// cuatro contadores que ya existen en contenedor_producto, con el nombre que usan la API y la
// pantalla. Las columnas NO se renombran (sería una migración y tocar el cobro y las reglas de #43
// y #44 sin ganar nada): el nombre de la API y el de la columna se separan solo aquí.
//
// Por qué "Entregado" y no "Recibido" como estado final: en la base cantidad_recibido ya significa
// "recibido por cocina" (Pendiente); con Recibido al final, la misma palabra nombraría dos cosas
// opuestas.
const ESTADOS = Object.freeze({
    PENDIENTE: 'cantidad_recibido',
    PREPARANDO: 'cantidad_preparando',
    LISTO: 'cantidad_terminado',
    ENTREGADO: 'cantidad_enviado'
});

// Lo que mueve la cocina o la cafetería (comandas.preparar), solo en su zona: hacia adelante, y el
// deshacer de UN paso, porque en una pantalla táctil un toque equivocado tiene que ser seguro.
// Pendiente → Listo es directo para lo que no se prepara (una gaseosa); su deshacer es el de un paso
// (Listo → En preparación), como en el diagrama del plan.
const PASOS_DE_PREPARACION = Object.freeze([
    ['PENDIENTE', 'PREPARANDO'],
    ['PREPARANDO', 'LISTO'],
    ['PENDIENTE', 'LISTO'],
    ['PREPARANDO', 'PENDIENTE'],
    ['LISTO', 'PREPARANDO']
]);

// Lo que mueve quien lo llevó a la mesa (comandas.entregar), o lo deshace: el mesero, el cajero y el admin, de
// cualquier zona; cocina y cafetería, solo de la suya (#423).
const PASO_DE_ENTREGA = Object.freeze(['LISTO', 'ENTREGADO']);

const esPasoDePreparacion = (desde, hacia) => PASOS_DE_PREPARACION.some(([d, h]) => d === desde && h === hacia);

// Los cuatro contadores de una línea con el nombre de la API
function contadores(linea) {
    return {
        pendiente: linea[ESTADOS.PENDIENTE],
        preparando: linea[ESTADOS.PREPARANDO],
        listo: linea[ESTADOS.LISTO],
        entregado: linea[ESTADOS.ENTREGADO]
    };
}

module.exports = { ESTADOS, PASOS_DE_PREPARACION, PASO_DE_ENTREGA, esPasoDePreparacion, contadores };
