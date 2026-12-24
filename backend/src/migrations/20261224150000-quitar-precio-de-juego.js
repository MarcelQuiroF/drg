'use strict';

/**
 * #158 (RF-57, ADR-007, primera mitad del paso 4): borra `juego.precio`. Desde #37 el precio del préstamo
 * sale del tamaño y ningún código lee ni escribe esta columna.
 *
 * `juego.tamano_id` sigue admitiendo nulos: `npm run catalogo:cargar` agrega los juegos sin tamaño a
 * propósito, porque el dueño todavía no dijo cuál va en cada uno (P-36). Un juego sin tamaño no se presta
 * (409 JUEGO_SIN_TAMANO), así que no se cobra mal mientras tanto.
 *
 * `up` primero busca juegos, también los desactivados y los borrados, que tengan precio propio pero no
 * tamaño: ese precio no está en ningún otro lado y se perdería. Si hay alguno, dice cuáles son y no cambia
 * nada. En los demás se pierde solo el precio de antes de #37, que ya no se cobra.
 *
 * `down` vuelve a crear la columna, opcional como la dejó #37, con el precio ACTUAL del tamaño de cada
 * juego. Un juego sin tamaño queda con el precio en NULL: no se inventa uno.
 */

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [huerfanos] = await queryInterface.sequelize.query(
                `SELECT id, nombre, precio, "deletedAt" IS NOT NULL AS borrado
                 FROM juego WHERE tamano_id IS NULL AND precio IS NOT NULL ORDER BY id`,
                { transaction }
            );
            if (huerfanos.length > 0) {
                const lista = huerfanos
                    .map((j) => `${j.id} "${j.nombre}" (${j.precio} Bs${j.borrado ? ', borrado' : ''})`)
                    .join('; ');
                throw new Error(
                    `No se borró juego.precio: ${huerfanos.length} juego(s) tienen precio pero no tamaño, y ese ` +
                        `precio se perdería. Asígneles un tamaño y vuelva a migrar: ${lista}.`
                );
            }
            await queryInterface.removeColumn('juego', 'precio', { transaction });
        });
    },

    async down(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.addColumn(
                'juego',
                'precio',
                { type: Sequelize.DECIMAL(10, 2), allowNull: true },
                { transaction }
            );
            await queryInterface.sequelize.query(
                'UPDATE juego AS j SET precio = t.precio FROM tamano_juego AS t WHERE t.id = j.tamano_id',
                { transaction }
            );
        });
    }
};
