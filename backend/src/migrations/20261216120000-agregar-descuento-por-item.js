'use strict';

// #248 (plan de #244, decisiones D1 y D6; hallazgo H2): descuento por ítem e idempotencia de los
// descuentos.
//
// - `descuento.contenedor_producto_id` / `descuento.contenedor_juego_id`: la línea de la orden que baja
//   el descuento (un producto, un juego prestado o la entrada por persona). Las dos nulas = descuento
//   general, como todos los de antes. El descuento sigue colgado de la orden por `orden_descuento`: así
//   toda consulta que hoy suma los descuentos de una orden los sigue viendo (D1; una tabla aparte
//   obligaba a unirla en cada consulta y una que se olvidara cobraba de menos).
//   - CHECK `descuento_un_item`: a lo más una de las dos.
//   - FK RESTRICT: no se borra a mano una línea que tiene un descuento propio. Las líneas se quitan con
//     borrado lógico (`deletedAt`), que la FK no frena; eso lo cuida el servicio (409 ITEM_CON_DESCUENTO).
// - `descuento.clave` (UUID) y `descuento.huella` (SHA-256): un reintento de POST /ordenes/:id/descuento
//   con la misma clave no crea otro descuento (H2). Mismo patrón que `pedido` (#202) y `operacion_puntos`
//   (#164). "No puede haber dos descuentos con la misma clave" va en la base: UNIQUE
//   `descuento_clave_unica`. CHECK `descuento_clave_con_huella`: van juntas.
//
// down: se niega si hay descuentos por ítem vigentes (sin `deletedAt`). Al borrar las columnas pasarían a
// ser descuentos generales y cambiaría el total de esas órdenes: primero hay que quitarlos. Sin ellos,
// deshace todo; se pierden las claves (después de un down, un reintento ya no se reconoce) y la línea de
// los descuentos por ítem ya quitados, que no cuentan en ningún total.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE descuento
                     ADD COLUMN contenedor_producto_id INTEGER
                         REFERENCES contenedor_producto (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ADD COLUMN contenedor_juego_id INTEGER
                         REFERENCES contenedor_juego (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ADD COLUMN clave UUID,
                     ADD COLUMN huella CHAR(64);
                 ALTER TABLE descuento ADD CONSTRAINT descuento_un_item
                     CHECK (contenedor_producto_id IS NULL OR contenedor_juego_id IS NULL);
                 ALTER TABLE descuento ADD CONSTRAINT descuento_clave_con_huella
                     CHECK ((clave IS NULL) = (huella IS NULL));
                 ALTER TABLE descuento ADD CONSTRAINT descuento_clave_unica UNIQUE (clave);
                 CREATE INDEX descuento_contenedor_producto ON descuento (contenedor_producto_id)
                     WHERE contenedor_producto_id IS NOT NULL;
                 CREATE INDEX descuento_contenedor_juego ON descuento (contenedor_juego_id)
                     WHERE contenedor_juego_id IS NOT NULL;`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            const [[{ vigentes }]] = await consulta(
                `SELECT COUNT(*)::int AS vigentes FROM descuento
                 WHERE (contenedor_producto_id IS NOT NULL OR contenedor_juego_id IS NOT NULL)
                   AND "deletedAt" IS NULL`
            );
            if (vigentes > 0) {
                throw new Error(
                    `No se puede deshacer la migración: hay ${vigentes} descuento(s) por ítem vigentes. Sin sus ` +
                        'columnas pasarían a ser descuentos de toda la cuenta y cambiaría el total de esas órdenes: ' +
                        'quítelos primero.'
                );
            }

            await consulta(
                `DROP INDEX descuento_contenedor_juego;
                 DROP INDEX descuento_contenedor_producto;
                 ALTER TABLE descuento DROP CONSTRAINT descuento_clave_unica;
                 ALTER TABLE descuento DROP CONSTRAINT descuento_clave_con_huella;
                 ALTER TABLE descuento DROP CONSTRAINT descuento_un_item;
                 ALTER TABLE descuento
                     DROP COLUMN huella,
                     DROP COLUMN clave,
                     DROP COLUMN contenedor_juego_id,
                     DROP COLUMN contenedor_producto_id;`
            );
        });
    }
};
