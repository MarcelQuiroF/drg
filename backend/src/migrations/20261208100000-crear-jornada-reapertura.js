'use strict';

/**
 * #35 (RF-56): reabrir un día cerrado. Reabrir es volver a poner la MISMA fila de `jornada` en
 * estado abierto (`cerrada_por`, `cerrada_en` y `resumen` en NULL), así el candado del día
 * (utils/jornada.js), el índice `jornada_una_abierta` y el cierre de #34 siguen igual. Esta tabla
 * guarda, por cada reapertura, lo que se deshizo y por qué:
 *
 * - `reabierta_por` / `reabierta_en` / `motivo`: quién reabrió (el que firmó con su CI y su
 *   contraseña), cuándo y por qué. El motivo es obligatorio: CHECK `jornada_reapertura_motivo`.
 * - `cierre_anterior_por` / `cierre_anterior_en` / `resumen_anterior`: el cierre que se deshizo y
 *   su resumen congelado. Al volver a cerrar, el resumen de la jornada se recalcula; el anterior
 *   queda aquí.
 *
 * Una tabla y no columnas en `jornada`: un día se puede reabrir más de una vez, y con columnas la
 * segunda reapertura borraría la primera.
 *
 * FK: a `empleado` con RESTRICT (es historial, #28); a `jornada` con CASCADE (la reapertura es parte
 * del día, como los ítems de una orden; la API no borra jornadas).
 *
 * No cambia `jornada` ni ninguna otra tabla. `down` borra la tabla y con ella el historial de
 * reaperturas (no hay otro lugar donde guardarlo). Las jornadas quedan como estén: una reabierta
 * sigue abierta y una vuelta a cerrar conserva su resumen recalculado.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const empleado = {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'empleado', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT'
            };
            await queryInterface.createTable(
                'jornada_reapertura',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    jornada_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'jornada', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    reabierta_por: empleado,
                    reabierta_en: { type: Sequelize.DATE, allowNull: false },
                    motivo: { type: Sequelize.STRING(255), allowNull: false },
                    cierre_anterior_por: empleado,
                    cierre_anterior_en: { type: Sequelize.DATE, allowNull: false },
                    resumen_anterior: { type: Sequelize.JSONB, allowNull: true },
                    createdAt: { allowNull: false, type: Sequelize.DATE },
                    updatedAt: { allowNull: false, type: Sequelize.DATE }
                },
                { transaction }
            );
            await queryInterface.sequelize.query(
                `ALTER TABLE jornada_reapertura ADD CONSTRAINT jornada_reapertura_motivo CHECK (btrim(motivo) <> '');
                 CREATE INDEX jornada_reapertura_jornada_id ON jornada_reapertura (jornada_id);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('jornada_reapertura');
    }
};
