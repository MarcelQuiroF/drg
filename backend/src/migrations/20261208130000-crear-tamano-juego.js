'use strict';

/**
 * #37 (RF-57, ADR-007, paso 1): tamaños de juego. En el local, el precio del préstamo de un juego
 * sale de su tamaño, y cada tamaño tiene una etiqueta de color.
 *
 * - `tamano_juego`: nombre, precio y color de la etiqueta, y `activo`. Sin borrado lógico: un tamaño
 *   no se borra, se desactiva (tener `activo` y `deletedAt` a la vez sería ambiguo, como en `juego`).
 * - Reglas en la base, no solo en el código:
 *   - `tamano_juego_nombre_unico`: índice único sobre `lower(nombre)` (no hay un "Mediano" y un
 *     "mediano"; la importación por Excel busca el tamaño por su nombre).
 *   - `tamano_juego_precio_no_negativo`: CHECK `precio >= 0`.
 *   - `tamano_juego_color_hex`: CHECK de `#RRGGBB` (el color se pinta en el POS y en el admin).
 * - `juego.tamano_id`: clave foránea, todavía opcional (expand / contract). La llena la migración
 *   siguiente; pasa a NOT NULL en el paso 4 del ADR-007, en una issue aparte. RESTRICT: un tamaño con
 *   juegos no se borra (la API tampoco borra tamaños).
 *
 * `down` quita la columna y la tabla. No pierde precios: después de esta migración sola, el precio
 * sigue en `juego.precio`.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.createTable(
                'tamano_juego',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    nombre: { type: Sequelize.STRING(50), allowNull: false },
                    precio: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
                    color: { type: Sequelize.STRING(7), allowNull: false },
                    activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
                    createdAt: { allowNull: false, type: Sequelize.DATE },
                    updatedAt: { allowNull: false, type: Sequelize.DATE }
                },
                { transaction }
            );

            await queryInterface.addColumn(
                'juego',
                'tamano_id',
                {
                    type: Sequelize.INTEGER,
                    allowNull: true,
                    references: { model: 'tamano_juego', key: 'id' },
                    onUpdate: 'CASCADE',
                    onDelete: 'RESTRICT'
                },
                { transaction }
            );

            await queryInterface.sequelize.query(
                `CREATE UNIQUE INDEX tamano_juego_nombre_unico ON tamano_juego (lower(nombre));
                 ALTER TABLE tamano_juego ADD CONSTRAINT tamano_juego_precio_no_negativo CHECK (precio >= 0);
                 ALTER TABLE tamano_juego ADD CONSTRAINT tamano_juego_color_hex CHECK (color ~ '^#[0-9A-Fa-f]{6}$');
                 CREATE INDEX juego_tamano_id ON juego (tamano_id);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.removeColumn('juego', 'tamano_id', { transaction });
            await queryInterface.dropTable('tamano_juego', { transaction });
        });
    }
};
