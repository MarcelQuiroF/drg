'use strict';

// #231 (plan de #228, decisiones D1, D5 y D7; ADR-014): la entrada por persona en la orden.
//
// - `orden.modo_juegos`: TAMANO (préstamos por tamaño, ADR-007) o ENTRADA (entrada por persona). La
//   orden lo copia de la configuración al abrirse y se queda con él aunque el admin lo cambie (D5).
//   Las órdenes que ya existen quedan en TAMANO, que es como se cobraron.
// - `orden.precio_entrada`: el precio de la entrada al abrir la orden, o NULL si empezó por tamaño.
//   CHECK: en modo ENTRADA no puede faltar. Que no sea NULL también dice "empezó en entrada": es lo
//   que deja volver a ENTRADA después de pasar a cobro por juego (D7).
// - `contenedor_juego.tipo`: PRESTAMO (como hasta hoy) o ENTRADA. La entrada es una línea más de la
//   sección de juegos, sin juego (D1): así el total, los descuentos, la cuenta por ítems, el cierre del
//   día y el panel la suman sin cambiar sus cálculos. `juego_id` deja de ser obligatorio, con un CHECK:
//   un préstamo tiene juego y una entrada no.
// - Índice único parcial: una sola línea de entrada viva por orden. Es una regla de "no puede haber
//   dos" y va en la base (AGENTS.md); el bloqueo de la orden la cumple primero, el índice es la red.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE orden ADD COLUMN modo_juegos VARCHAR(10) NOT NULL DEFAULT 'TAMANO';
                 ALTER TABLE orden ADD CONSTRAINT orden_modo_juegos_valido CHECK (modo_juegos IN ('TAMANO', 'ENTRADA'));
                 ALTER TABLE orden ADD COLUMN precio_entrada DECIMAL(10, 2);
                 ALTER TABLE orden ADD CONSTRAINT orden_precio_entrada_no_negativo
                     CHECK (precio_entrada IS NULL OR precio_entrada >= 0);
                 ALTER TABLE orden ADD CONSTRAINT orden_entrada_con_precio
                     CHECK (modo_juegos <> 'ENTRADA' OR precio_entrada IS NOT NULL);

                 ALTER TABLE contenedor_juego ADD COLUMN tipo VARCHAR(10) NOT NULL DEFAULT 'PRESTAMO';
                 ALTER TABLE contenedor_juego ADD CONSTRAINT contenedor_juego_tipo_valido
                     CHECK (tipo IN ('PRESTAMO', 'ENTRADA'));
                 ALTER TABLE contenedor_juego ALTER COLUMN juego_id DROP NOT NULL;
                 ALTER TABLE contenedor_juego ADD CONSTRAINT contenedor_juego_juego_segun_tipo CHECK (
                     (tipo = 'PRESTAMO' AND juego_id IS NOT NULL) OR (tipo = 'ENTRADA' AND juego_id IS NULL)
                 );
                 CREATE UNIQUE INDEX contenedor_juego_una_entrada_por_orden ON contenedor_juego (orden_id)
                     WHERE tipo = 'ENTRADA' AND "deletedAt" IS NULL;`,
                { transaction }
            );
        });
    },

    // Se niega si ya hay entradas (aunque estén quitadas: su fila no tiene juego y no volvería a la
    // columna obligatoria) u órdenes que empezaron en modo entrada. Borrarlas sería borrar dinero
    // cobrado o el registro de cómo se cobró: primero hay que decidir qué hacer con ellas. Si no hay
    // ninguna, deshace todo sin perder datos.
    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            const [[{ entradas, ordenes }]] = await consulta(
                `SELECT (SELECT COUNT(*) FROM contenedor_juego WHERE tipo = 'ENTRADA')::int AS entradas,
                        (SELECT COUNT(*) FROM orden
                         WHERE modo_juegos = 'ENTRADA' OR precio_entrada IS NOT NULL)::int AS ordenes`
            );
            if (entradas > 0 || ordenes > 0) {
                throw new Error(
                    `No se puede deshacer la migración: hay ${entradas} línea(s) de entrada y ${ordenes} orden(es) ` +
                        'que empezaron en modo entrada (borradas incluidas). Quitarlas borraría dinero cobrado o el ' +
                        'registro de cómo se cobró.'
                );
            }

            await consulta(
                `DROP INDEX contenedor_juego_una_entrada_por_orden;
                 ALTER TABLE contenedor_juego DROP CONSTRAINT contenedor_juego_juego_segun_tipo;
                 ALTER TABLE contenedor_juego ALTER COLUMN juego_id SET NOT NULL;
                 ALTER TABLE contenedor_juego DROP CONSTRAINT contenedor_juego_tipo_valido;
                 ALTER TABLE contenedor_juego DROP COLUMN tipo;
                 ALTER TABLE orden DROP CONSTRAINT orden_entrada_con_precio;
                 ALTER TABLE orden DROP CONSTRAINT orden_precio_entrada_no_negativo;
                 ALTER TABLE orden DROP COLUMN precio_entrada;
                 ALTER TABLE orden DROP CONSTRAINT orden_modo_juegos_valido;
                 ALTER TABLE orden DROP COLUMN modo_juegos;`
            );
        });
    }
};
