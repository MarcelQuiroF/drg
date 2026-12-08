'use strict';

/**
 * #36 (RF-18): cobrar por persona. Un cobro es lo que paga UNA persona en un momento: una línea
 * EFECTIVO, una QR o las dos (pago mixto). Antes los pagos (`contenedor_transaccion`) colgaban solo
 * de la orden: no se sabía qué líneas eran de la misma persona ni qué ítems había pagado cada una.
 *
 * - `cobro`: la orden, la fecha, quién lo registró y quién lo anuló (desde la sesión). Anular es
 *   borrado lógico (`deletedAt`), como la asistencia (#30). El monto NO se guarda: es la suma de sus
 *   líneas en `contenedor_transaccion`, así no hay dos fuentes para el mismo número.
 * - `cobro_item`: qué unidades de qué líneas de la orden cubrió el cobro (solo en la cuenta por
 *   ítems). Dos FK reales (`contenedor_producto_id`, `contenedor_juego_id`) y no `(tipo, item_id)`:
 *   así la base no deja apuntar a un ítem que no existe. Exactamente una de las dos:
 *   CHECK `cobro_item_un_item`. `cantidad` > 0: CHECK `cobro_item_cantidad_positiva`.
 *   "Una unidad no se cobra dos veces" es una SUMA (unidades pagadas ≤ cantidad de la línea), no un
 *   "no puede haber dos": la sostiene el bloqueo de la orden (#124), no un índice único.
 * - `contenedor_transaccion.cobro_id`: el cobro al que pertenece cada línea de pago. CHECK
 *   `contenedor_transaccion_con_cobro`: solo un pago viejo sin orden puede quedar sin cobro.
 *
 * FK: `cobro.orden_id` RESTRICT (historial: una orden con cobros no se borra físicamente; la API
 * borra órdenes con borrado lógico); a `empleado` RESTRICT (#28); `cobro_item.cobro_id` y
 * `contenedor_transaccion.cobro_id` CASCADE (son parte del cobro); a los ítems RESTRICT.
 *
 * Datos que ya existen: un cobro por cada pago con orden, con su misma orden, fecha y `deletedAt`
 * (un pago anulado da un cobro anulado). Uno a uno porque hoy no se puede saber qué líneas de
 * `finalizar` eran de la misma persona. `registrado_por` y `anulado_por` quedan NULL.
 *
 * `down` quita la columna y las dos tablas: se pierde la agrupación de los pagos mixtos, los ítems
 * que cubrió cada cobro y quién cobró o anuló (no hay otro lugar donde guardarlo). Los pagos de
 * `contenedor_transaccion` quedan intactos, con su orden, monto, fecha y anulación.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const empleado = {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'empleado', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT'
            };
            await queryInterface.createTable(
                'cobro',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    orden_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'orden', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    fecha: { type: Sequelize.DATE, allowNull: false },
                    registrado_por: empleado,
                    anulado_por: empleado,
                    createdAt: { allowNull: false, type: Sequelize.DATE },
                    updatedAt: { allowNull: false, type: Sequelize.DATE },
                    deletedAt: { allowNull: true, type: Sequelize.DATE }
                },
                { transaction }
            );

            const item = (tabla) => ({
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: tabla, key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT'
            });
            await queryInterface.createTable(
                'cobro_item',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    cobro_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'cobro', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    contenedor_producto_id: item('contenedor_producto'),
                    contenedor_juego_id: item('contenedor_juego'),
                    cantidad: { type: Sequelize.INTEGER, allowNull: false },
                    createdAt: { allowNull: false, type: Sequelize.DATE },
                    updatedAt: { allowNull: false, type: Sequelize.DATE }
                },
                { transaction }
            );

            await queryInterface.addColumn(
                'contenedor_transaccion',
                'cobro_id',
                {
                    type: Sequelize.INTEGER,
                    allowNull: true,
                    references: { model: 'cobro', key: 'id' },
                    onUpdate: 'CASCADE',
                    onDelete: 'CASCADE'
                },
                { transaction }
            );

            // Un cobro por cada pago con orden. La columna temporal guarda de qué pago salió cada
            // cobro para poder enlazarlos; se quita al terminar.
            await queryInterface.sequelize.query(
                `ALTER TABLE cobro ADD COLUMN transaccion_migrada integer;
                 INSERT INTO cobro (orden_id, fecha, "createdAt", "updatedAt", "deletedAt", transaccion_migrada)
                     SELECT orden_id, fecha, "createdAt", "updatedAt", "deletedAt", id
                     FROM contenedor_transaccion WHERE orden_id IS NOT NULL;
                 UPDATE contenedor_transaccion t SET cobro_id = c.id
                     FROM cobro c WHERE c.transaccion_migrada = t.id;
                 ALTER TABLE cobro DROP COLUMN transaccion_migrada;`,
                { transaction }
            );

            await queryInterface.sequelize.query(
                `ALTER TABLE cobro_item ADD CONSTRAINT cobro_item_un_item
                     CHECK (num_nonnulls(contenedor_producto_id, contenedor_juego_id) = 1);
                 ALTER TABLE cobro_item ADD CONSTRAINT cobro_item_cantidad_positiva CHECK (cantidad > 0);
                 ALTER TABLE contenedor_transaccion ADD CONSTRAINT contenedor_transaccion_con_cobro
                     CHECK (cobro_id IS NOT NULL OR orden_id IS NULL);
                 CREATE INDEX cobro_orden_id ON cobro (orden_id);
                 CREATE UNIQUE INDEX cobro_item_producto_por_cobro ON cobro_item (cobro_id, contenedor_producto_id)
                     WHERE contenedor_producto_id IS NOT NULL;
                 CREATE UNIQUE INDEX cobro_item_juego_por_cobro ON cobro_item (cobro_id, contenedor_juego_id)
                     WHERE contenedor_juego_id IS NOT NULL;
                 CREATE INDEX cobro_item_contenedor_producto_id ON cobro_item (contenedor_producto_id);
                 CREATE INDEX cobro_item_contenedor_juego_id ON cobro_item (contenedor_juego_id);
                 CREATE INDEX contenedor_transaccion_cobro_id ON contenedor_transaccion (cobro_id);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE contenedor_transaccion DROP CONSTRAINT contenedor_transaccion_con_cobro;
                 ALTER TABLE contenedor_transaccion DROP COLUMN cobro_id;
                 DROP TABLE cobro_item;
                 DROP TABLE cobro;`,
                { transaction }
            );
        });
    }
};
