'use strict';

/**
 * #36: `orden.cobrada_en`, el momento en que la orden quedó cobrada (con o sin pagos). El dashboard
 * y el resumen del cierre (#31, #34) buscaban las órdenes cobradas por la fecha de su ÚLTIMO PAGO:
 * una orden de total 0 (descuento del 100 %) se cierra sin pagos y no aparecía en ninguno de los
 * dos (hallazgo de la sesión 6.1). Con esta columna, toda orden cobrada tiene su fecha de cobro.
 *
 * CHECK `orden_cobrada_con_fecha`: `finalizado` y `cobrada_en` van juntos (una orden cobrada tiene
 * fecha de cobro; una abierta, no).
 *
 * Datos que ya existen: las órdenes cobradas toman la fecha de su último pago activo (lo mismo que
 * usaban el dashboard y el resumen); las que no tienen pagos, su `updatedAt`. ⚠ Las órdenes viejas
 * que quedaron `finalizado = true` sin pagos (de antes del DEFAULT false de #28) pasan a contar como
 * órdenes de 0 Bs en el dashboard.
 *
 * `down` quita la columna (y el CHECK). Las órdenes no cambian.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.addColumn(
                'orden',
                'cobrada_en',
                { type: Sequelize.DATE, allowNull: true },
                { transaction }
            );
            await queryInterface.sequelize.query(
                `UPDATE orden o SET cobrada_en = COALESCE(
                     (SELECT MAX(t.fecha) FROM contenedor_transaccion t
                      WHERE t.orden_id = o.id AND t."deletedAt" IS NULL),
                     o."updatedAt")
                 WHERE o.finalizado = true;
                 ALTER TABLE orden ADD CONSTRAINT orden_cobrada_con_fecha
                     CHECK (finalizado = (cobrada_en IS NOT NULL));`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE orden DROP CONSTRAINT orden_cobrada_con_fecha;
                 ALTER TABLE orden DROP COLUMN cobrada_en;`,
                { transaction }
            );
        });
    }
};
