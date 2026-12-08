'use strict';

/**
 * #37 (RF-57, ADR-007, paso 2): pasa los precios de los juegos a tamaños (opción A del ADR,
 * automática), sin perder ningún precio.
 *
 * 1. Un tamaño por cada precio distinto de `juego`, incluidos los juegos borrados (borrado lógico):
 *    así el paso 4 del ADR puede poner `tamano_id` NOT NULL. Nombre "Tamaño 15 Bs" (o "Tamaño 12.50 Bs")
 *    y color gris `#9E9E9E`, hasta que el admin les ponga su nombre y su color desde el panel.
 * 2. Cada juego queda en el tamaño de su precio.
 * 3. Si algún juego quedó sin tamaño, lanza un error y la transacción se deshace entera.
 * 4. `juego.precio` deja de ser NOT NULL: desde #37 el código ya no lo lee ni lo escribe (el precio
 *    sale del tamaño) y un juego nuevo no tiene de dónde sacarlo. Se borra en el paso 4.
 *
 * No toca `contenedor_juego.precio_unitario`: los préstamos que ya existen conservan lo que se
 * cobró (#22).
 *
 * `down` copia a `juego.precio` el precio ACTUAL de su tamaño (lo que cobraría el código viejo),
 * vuelve a poner NOT NULL, vacía `tamano_id` y borra los tamaños. Pierde los nombres y los colores
 * de los tamaños (y los tamaños que creó el admin): el esquema viejo no tiene dónde guardarlos.
 */

const COLOR_POR_DEFECTO = '#9E9E9E';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            // 15.00 → "Tamaño 15 Bs"; 12.50 → "Tamaño 12.50 Bs". Precios distintos dan nombres distintos.
            await consulta(
                `INSERT INTO tamano_juego (nombre, precio, color, activo, "createdAt", "updatedAt")
                 SELECT 'Tamaño ' ||
                        CASE WHEN precio = trunc(precio) THEN trunc(precio)::text ELSE precio::text END ||
                        ' Bs',
                        precio, '${COLOR_POR_DEFECTO}', true, now(), now()
                 FROM (SELECT DISTINCT precio FROM juego WHERE precio IS NOT NULL) AS precios
                 ORDER BY precio`
            );

            await consulta(
                `UPDATE juego AS j SET tamano_id = t.id
                 FROM tamano_juego AS t
                 WHERE t.precio = j.precio AND j.tamano_id IS NULL`
            );

            const [[{ sin_tamano: sinTamano }]] = await consulta(
                'SELECT COUNT(*)::int AS sin_tamano FROM juego WHERE tamano_id IS NULL'
            );
            if (sinTamano > 0) {
                throw new Error(`${sinTamano} juego(s) quedaron sin tamaño: la migración se deshace.`);
            }

            await consulta('ALTER TABLE juego ALTER COLUMN precio DROP NOT NULL');
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            await consulta(
                `UPDATE juego AS j SET precio = t.precio
                 FROM tamano_juego AS t
                 WHERE t.id = j.tamano_id`
            );
            // Falla (y deshace todo) si queda un juego sin precio: no se inventa uno
            await consulta('ALTER TABLE juego ALTER COLUMN precio SET NOT NULL');
            await consulta('UPDATE juego SET tamano_id = NULL');
            await consulta('DELETE FROM tamano_juego');
        });
    }
};
