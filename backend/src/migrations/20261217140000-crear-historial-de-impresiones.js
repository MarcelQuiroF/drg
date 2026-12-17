'use strict';

/**
 * #293 (RF-15, ADR-016 decisión 6): historial de impresiones de la comanda.
 *
 * El personal imprime la comanda de una orden por zona, eligiendo qué productos y cuántas unidades. El
 * historial recuerda lo impreso para no imprimirlo dos veces, y "desmarcar" lo vuelve a dejar pendiente.
 *
 * - `impresion`: cada vez que alguien imprime (`IMPRESION`) o desmarca (`DESMARCADO`) unidades de una zona.
 *   Es un historial: no se edita ni se borra. Desmarcar no borra la impresión, agrega un registro.
 *   - `clave` UUID NOT NULL y ÚNICA (`impresion_clave_unica`): cada impresión tiene la suya desde el
 *     principio, para que el modo sin internet suba la operación `IMPRIMIR` sin duplicarla (ADR-016,
 *     decisión 6). La genera la caja y la reusa al reintentar. `huella`: SHA-256 de lo pedido, para
 *     distinguir un reintento (misma huella) de otra cosa con una clave ya usada (409 CLAVE_USADA).
 *   - `tipo` y `zona` con CHECK. La lista de zonas repite `producto_zona_valida` (config/zonasProducto.js).
 *   - `ocurrio_en`: cuándo se imprimió. En línea es la hora del servidor; sin internet será la de la caja,
 *     acotada al día (ADR-016, decisión 4). `createdAt`: cuándo llegó al servidor.
 * - `impresion_linea`: cuántas unidades de cada línea de la orden (`contenedor_producto`) se imprimieron
 *   o desmarcaron. `cantidad` > 0 (CHECK); una línea aparece una vez por impresión (UNIQUE).
 *
 * Lo impreso de una línea = Σ IMPRESION − Σ DESMARCADO. No se guarda un contador en `contenedor_producto`:
 * un contador se puede desincronizar del historial, y el historial ya es la verdad (como los puntos, ADR-011).
 *
 * FK: `impresion.orden_id` y `impresion_linea.impresion_id` CASCADE (son parte de la orden, como `pedido`);
 * `impresion_linea.contenedor_producto_id` CASCADE (la aplicación nunca borra líneas físicamente: las da de
 * baja con borrado lógico y el historial se conserva); `impresion.empleado_id` RESTRICT (historial, #28).
 *
 * `down` borra las dos tablas: se pierde el historial de lo impreso (después del `down`, todo vuelve a
 * figurar como pendiente de imprimir). Ninguna orden, línea ni monto cambia.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.createTable(
                'impresion',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    orden_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'orden', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    tipo: { type: Sequelize.STRING(12), allowNull: false },
                    zona: { type: Sequelize.STRING(20), allowNull: false },
                    clave: { type: Sequelize.UUID, allowNull: false },
                    huella: { type: Sequelize.CHAR(64), allowNull: false },
                    empleado_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'empleado', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    ocurrio_en: { type: Sequelize.DATE, allowNull: false },
                    createdAt: {
                        allowNull: false,
                        type: Sequelize.DATE,
                        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
                    }
                },
                { transaction }
            );

            await queryInterface.createTable(
                'impresion_linea',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    impresion_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'impresion', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    contenedor_producto_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'contenedor_producto', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    cantidad: { type: Sequelize.INTEGER, allowNull: false }
                },
                { transaction }
            );

            await queryInterface.sequelize.query(
                `ALTER TABLE impresion ADD CONSTRAINT impresion_clave_unica UNIQUE (clave);
                 ALTER TABLE impresion ADD CONSTRAINT impresion_tipo_valido
                     CHECK (tipo IN ('IMPRESION', 'DESMARCADO'));
                 ALTER TABLE impresion ADD CONSTRAINT impresion_zona_valida
                     CHECK (zona IN ('COCINA', 'CAFETERIA'));
                 CREATE INDEX impresion_orden ON impresion (orden_id);
                 ALTER TABLE impresion_linea ADD CONSTRAINT impresion_linea_cantidad_positiva CHECK (cantidad > 0);
                 ALTER TABLE impresion_linea ADD CONSTRAINT impresion_linea_una_por_impresion
                     UNIQUE (impresion_id, contenedor_producto_id);
                 CREATE INDEX impresion_linea_contenedor_producto ON impresion_linea (contenedor_producto_id);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.dropTable('impresion_linea', { transaction });
            await queryInterface.dropTable('impresion', { transaction });
        });
    }
};
