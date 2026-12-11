'use strict';

/**
 * #202 (RF-65, ADR-012): pedido por lote desde la PWA del personal.
 *
 * El mesero arma el pedido de una mesa en el celular y lo envía de una vez, con una `clave` (UUID) que
 * genera el celular. Si la respuesta no llega (WiFi del local, P-13) y reintenta con la misma clave, el
 * servidor devuelve el pedido ya guardado en lugar de crearlo otra vez: sin esto, cada reintento sumaba
 * comida de más y un cobro de más. Mismo patrón que `operacion_puntos` (#164).
 *
 * - `pedido`: la orden, quién lo envió (`empleado_id`, desde la sesión), la `clave` y la `huella`.
 *   - `clave` UUID ÚNICA (`pedido_clave_unica`): "no puede haber dos pedidos con la misma clave" va en
 *     la base (AGENTS.md). Si dos reintentos llegan a la vez, el segundo choca con el índice y el
 *     servicio responde con el pedido del primero.
 *   - `huella`: SHA-256 del contenido (las líneas, ordenadas). Un reintento con la misma clave y OTRO
 *     contenido no es un reintento: responde 409 y no se pierde en silencio lo que cambió.
 *   - Solo `createdAt`: un pedido no se edita. Sus líneas sí (cantidad, comentario, quitar), con las
 *     reglas de siempre (#43, #44).
 * - `contenedor_producto.pedido_id`: de qué pedido salió cada línea. NULL en las líneas de la web (POS),
 *   que siguen sumándose a una línea igual; las de un pedido son siempre líneas nuevas, con su hora y
 *   su comentario.
 *
 * FK: `pedido.orden_id` CASCADE (es parte de la orden, como sus ítems); `pedido.empleado_id` RESTRICT
 * (historial, #28); `contenedor_producto.pedido_id` RESTRICT (no se borra a mano un pedido que tiene
 * líneas). Borrar físicamente la orden se lleva las dos cosas (lo comprueba una prueba).
 *
 * `down` quita la columna y la tabla: se pierde de qué pedido salió cada línea, quién lo envió y la
 * clave (después de un `down`, un reintento ya no se reconocería). Las líneas quedan intactas, con su
 * cantidad, precio, comentario y contadores, así que los totales no cambian.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.createTable(
                'pedido',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    orden_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'orden', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    empleado_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'empleado', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    clave: { type: Sequelize.UUID, allowNull: false },
                    huella: { type: Sequelize.CHAR(64), allowNull: false },
                    createdAt: {
                        allowNull: false,
                        type: Sequelize.DATE,
                        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
                    }
                },
                { transaction }
            );

            await queryInterface.addColumn(
                'contenedor_producto',
                'pedido_id',
                {
                    type: Sequelize.INTEGER,
                    allowNull: true,
                    references: { model: 'pedido', key: 'id' },
                    onUpdate: 'CASCADE',
                    onDelete: 'RESTRICT'
                },
                { transaction }
            );

            await queryInterface.sequelize.query(
                `ALTER TABLE pedido ADD CONSTRAINT pedido_clave_unica UNIQUE (clave);
                 CREATE INDEX pedido_orden ON pedido (orden_id);
                 CREATE INDEX contenedor_producto_pedido ON contenedor_producto (pedido_id) WHERE pedido_id IS NOT NULL;`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `DROP INDEX contenedor_producto_pedido;
                 ALTER TABLE contenedor_producto DROP COLUMN pedido_id;
                 DROP TABLE pedido;`,
                { transaction }
            );
        });
    }
};
