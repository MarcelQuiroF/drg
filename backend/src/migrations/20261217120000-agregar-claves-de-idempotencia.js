'use strict';

// #282 (ADR-016, decisión 14): claves de idempotencia al abrir una orden, prestar un juego y cobrar.
//
// En `orden`, `contenedor_juego` y `cobro`:
// - `clave` (UUID): la que manda la caja al empezar la acción y reusa en cada reintento.
// - `huella` (SHA-256 de lo pedido): distingue un reintento (misma huella) de otra cosa con una clave ya
//   usada (409 CLAVE_USADA).
// - CHECK `<tabla>_clave_con_huella`: van juntas. Las dos nulas en todas las filas de antes y en lo que
//   se crea sin clave.
// - UNIQUE `<tabla>_clave_unica`: "no puede haber dos filas con la misma clave" lo cuida la base, no
//   solo el servicio (AGENTS.md). Si dos reintentos llegan a la vez y se cuelan entre los bloqueos, el
//   segundo choca aquí y el servicio responde como reintento. UNIQUE admite muchas filas con NULL.
//   Abarca también las filas borradas (borrado lógico): un reintento de una orden que después se
//   borró responde esa orden, no abre otra.
//
// Mismo patrón que `descuento` (#248), `pedido` (#202) y `operacion_puntos` (#164).
//
// Las columnas son nuevas y opcionales: no se toca ninguna fila existente.
// `down`: quita las restricciones y las columnas. Se pierden las claves y huellas guardadas (después de
// un down, un reintento ya no se reconoce), pero ninguna orden, préstamo ni cobro.

const TABLAS = ['orden', 'contenedor_juego', 'cobro'];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const tabla of TABLAS) {
                await queryInterface.sequelize.query(
                    `ALTER TABLE ${tabla}
                         ADD COLUMN clave UUID,
                         ADD COLUMN huella CHAR(64);
                     ALTER TABLE ${tabla} ADD CONSTRAINT ${tabla}_clave_con_huella
                         CHECK ((clave IS NULL) = (huella IS NULL));
                     ALTER TABLE ${tabla} ADD CONSTRAINT ${tabla}_clave_unica UNIQUE (clave);`,
                    { transaction }
                );
            }
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const tabla of [...TABLAS].reverse()) {
                await queryInterface.sequelize.query(
                    `ALTER TABLE ${tabla} DROP CONSTRAINT ${tabla}_clave_unica;
                     ALTER TABLE ${tabla} DROP CONSTRAINT ${tabla}_clave_con_huella;
                     ALTER TABLE ${tabla} DROP COLUMN huella, DROP COLUMN clave;`,
                    { transaction }
                );
            }
        });
    }
};
