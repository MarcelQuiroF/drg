'use strict';

// #322 (ADR-016, decisión 11): cuándo cambió por última vez la cantidad de una línea de la orden.
//
// Pedir más unidades de algo que la mesa ya tenía suma a la línea que existe (#124): no hay fila nueva, y el
// aviso CAMBIO_DURANTE_EL_CORTE, que solo miraba "createdAt" y "deletedAt", no se enteraba. "updatedAt" no
// sirve: también lo mueve el avance de cocina, que no es un pedido nuevo.
//
// `cantidad_cambiada_en` en `contenedor_producto` y `contenedor_juego` (la entrada por persona también suma
// en su línea). La escribe el modelo (utils/cambioDeCantidad.js). NULL = no cambió desde que se creó la
// línea, o cambió antes de esta migración: de esas no se sabe la hora, y no se inventa.
//
// La columna es nueva y opcional: no se toca ninguna fila existente.
// `down`: quita la columna. Se pierden solo esas horas; ninguna línea, cantidad ni total.

const TABLAS = ['contenedor_producto', 'contenedor_juego'];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const tabla of TABLAS) {
                await queryInterface.sequelize.query(
                    `ALTER TABLE ${tabla} ADD COLUMN cantidad_cambiada_en TIMESTAMPTZ;`,
                    { transaction }
                );
            }
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const tabla of [...TABLAS].reverse()) {
                await queryInterface.sequelize.query(`ALTER TABLE ${tabla} DROP COLUMN cantidad_cambiada_en;`, {
                    transaction
                });
            }
        });
    }
};
