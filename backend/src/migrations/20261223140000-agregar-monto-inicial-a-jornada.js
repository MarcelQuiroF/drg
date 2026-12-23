'use strict';

/**
 * #65 (RF-23): `jornada.monto_inicial`, el dinero que había en la caja al abrir el día.
 *
 * Es una columna porque el dato existe con el día abierto. Lo que se cuenta al cerrar nace con el cierre y va
 * en `resumen.caja` (JSONB): al reabrir (#35) el resumen pasa entero a `jornada_reapertura.resumen_anterior`,
 * y el arqueo viaja con él sin tocar esa tabla.
 *
 * NULL = no se anotó: los días de antes de este cambio, también uno que esté abierto al migrar. No se
 * completan con 0, porque "no se anotó" no es "no había dinero".
 *
 * `down` borra la columna y con ella los montos iniciales anotados (no están en otro lugar). Los días y sus
 * resúmenes, con lo contado, quedan como estén.
 */

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(
            `ALTER TABLE jornada
                 ADD COLUMN monto_inicial NUMERIC(10, 2),
                 ADD CONSTRAINT jornada_monto_inicial_no_negativo CHECK (monto_inicial >= 0);`
        );
    },

    async down(queryInterface) {
        // El CHECK se va con la columna
        await queryInterface.sequelize.query('ALTER TABLE jornada DROP COLUMN monto_inicial;');
    }
};
