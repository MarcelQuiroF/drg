'use strict';

/**
 * #331 (RF-43, RF-44, RN-10, ADR-017).
 *
 * 1. `empleado.autoriza_asistencias` (boolean, nulo): la excepción de ese empleado al permiso
 *    `asistencia.aprobar`. NULL = lo que diga su rol, así que nadie gana ni pierde el permiso al migrar.
 * 2. `asistencia.aprobada_por` y `aprobada_en`: quién confirmó la llegada y cuándo. En las que ya estaban
 *    aprobadas quedan nulas: ese dato no se guardaba.
 * 3. `asistencia.descuento_quitado_por` y `descuento_quitado_en`: el administrador quitó el descuento. No se
 *    borra `descuento_id`, así se ve qué se quitó y se puede restaurar. Un CHECK exige las dos o ninguna.
 *
 * `down`: quita las columnas. Se pierden las excepciones de permiso, quién confirmó y qué descuentos se
 * quitaron (vuelven a contar). No se pierde ninguna asistencia ni ningún empleado.
 */

const CHECK = 'asistencia_descuento_quitado_completo';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query('ALTER TABLE empleado ADD COLUMN autoriza_asistencias BOOLEAN;', {
                transaction
            });
            await queryInterface.sequelize.query(
                `ALTER TABLE asistencia
                     ADD COLUMN aprobada_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ADD COLUMN aprobada_en TIMESTAMPTZ,
                     ADD COLUMN descuento_quitado_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ADD COLUMN descuento_quitado_en TIMESTAMPTZ,
                     ADD CONSTRAINT ${CHECK}
                         CHECK ((descuento_quitado_por IS NULL) = (descuento_quitado_en IS NULL));`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE asistencia
                     DROP CONSTRAINT ${CHECK},
                     DROP COLUMN descuento_quitado_en,
                     DROP COLUMN descuento_quitado_por,
                     DROP COLUMN aprobada_en,
                     DROP COLUMN aprobada_por;`,
                { transaction }
            );
            await queryInterface.sequelize.query('ALTER TABLE empleado DROP COLUMN autoriza_asistencias;', {
                transaction
            });
        });
    }
};
