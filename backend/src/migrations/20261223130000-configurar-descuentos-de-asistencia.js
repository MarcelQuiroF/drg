'use strict';

/**
 * #335 (RF-43, RF-44, RN-01): `descuento_atraso` pasa a tener TODOS los descuentos de asistencia, y el
 * administrador los cambia desde la configuración.
 *
 * - `motivo`: ATRASO (un tramo, con `cantidad_tiempo`), FALTA o PERMISO (uno de cada uno, sin tiempo).
 * - `descuento` (entero, siempre 0 y sin uso) pasa a ser `descuento_monto`: un monto fijo en Bs. Cada fila
 *   tiene un porcentaje o un monto, nunca los dos (CHECK).
 * - `creado_por` y `quitado_por`: quién la puso y quién la sacó. Nulas en lo que carga el sistema.
 * - Índice único: un tramo por tiempo, una FALTA y un PERMISO vigentes.
 *
 * Una fila no se edita: se borra (lógico) y se crea otra. Así cada asistencia conserva en `descuento_id` el
 * descuento con el que se registró, como `precio_unitario` en los ítems.
 *
 * Datos: carga FALTA = 100 % y PERMISO = 0 % (respuesta del 23/12/2026) y, si no hay ningún tramo, los de
 * RN-01, porque en producción no corre el seed. Las faltas que ya existían quedan con el 100 %, que es lo que
 * el reporte ya les aplicaba; los permisos dejan de descontar.
 *
 * `down`: ⚠ los descuentos de monto fijo no caben en el esquema anterior: quedan con 0 % y el monto redondeado
 * en `descuento`, que nadie lee. También se pierde quién hizo cada cambio y el valor de FALTA y PERMISO. No se
 * pierde ninguna asistencia, y las faltas registradas al cerrar el día se quedan.
 */

const INDICE = 'descuento_atraso_un_vigente';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            await consulta(
                `ALTER TABLE descuento_atraso RENAME COLUMN descuento TO descuento_monto;
                 ALTER TABLE descuento_atraso
                     ALTER COLUMN cantidad_tiempo DROP NOT NULL,
                     ALTER COLUMN descuento_porcentual DROP NOT NULL,
                     ALTER COLUMN descuento_monto DROP NOT NULL,
                     ALTER COLUMN descuento_monto TYPE NUMERIC(10, 2),
                     ADD COLUMN motivo VARCHAR(10) NOT NULL DEFAULT 'ATRASO',
                     ADD COLUMN creado_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ADD COLUMN quitado_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT;`
            );
            await consulta('UPDATE descuento_atraso SET descuento_monto = NULL;');
            // Dos tramos vigentes con el mismo tiempo: se aplicaba el primero, así que se queda ese
            await consulta(
                `UPDATE descuento_atraso d SET "deletedAt" = now()
                 WHERE d."deletedAt" IS NULL AND EXISTS (
                     SELECT 1 FROM descuento_atraso otra
                     WHERE otra."deletedAt" IS NULL AND otra.cantidad_tiempo = d.cantidad_tiempo AND otra.id < d.id
                 );`
            );
            await consulta(
                `ALTER TABLE descuento_atraso
                     ADD CONSTRAINT descuento_atraso_motivo_valido CHECK (motivo IN ('ATRASO', 'FALTA', 'PERMISO')),
                     ADD CONSTRAINT descuento_atraso_tiempo_segun_motivo
                         CHECK ((motivo = 'ATRASO') = (cantidad_tiempo IS NOT NULL)),
                     ADD CONSTRAINT descuento_atraso_porcentaje_o_monto
                         CHECK (num_nonnulls(descuento_porcentual, descuento_monto) = 1),
                     ADD CONSTRAINT descuento_atraso_en_rango
                         CHECK (descuento_porcentual BETWEEN 0 AND 100 OR descuento_monto >= 0);
                 CREATE UNIQUE INDEX ${INDICE} ON descuento_atraso (motivo, COALESCE(cantidad_tiempo, '00:00:00'))
                     WHERE "deletedAt" IS NULL;`
            );
            await consulta(
                `INSERT INTO descuento_atraso (motivo, cantidad_tiempo, descuento_porcentual)
                 SELECT 'ATRASO', tramo.tiempo::time, tramo.porcentaje
                 FROM (VALUES ('00:10:00', 10), ('00:20:00', 20), ('00:25:01', 100)) AS tramo (tiempo, porcentaje)
                 WHERE NOT EXISTS (SELECT 1 FROM descuento_atraso WHERE "deletedAt" IS NULL);
                 INSERT INTO descuento_atraso (motivo, descuento_porcentual) VALUES ('FALTA', 100), ('PERMISO', 0);
                 UPDATE asistencia
                 SET descuento_id = (SELECT id FROM descuento_atraso WHERE motivo = 'FALTA')
                 WHERE estado = 'FALTA';`
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql) => queryInterface.sequelize.query(sql, { transaction });

            await consulta(
                `UPDATE asistencia SET descuento_id = NULL
                 WHERE descuento_id IN (SELECT id FROM descuento_atraso WHERE motivo <> 'ATRASO');`
            );
            await consulta(
                `DROP INDEX ${INDICE};
                 ALTER TABLE descuento_atraso
                     DROP CONSTRAINT descuento_atraso_en_rango,
                     DROP CONSTRAINT descuento_atraso_porcentaje_o_monto,
                     DROP CONSTRAINT descuento_atraso_tiempo_segun_motivo,
                     DROP CONSTRAINT descuento_atraso_motivo_valido;
                 DELETE FROM descuento_atraso WHERE motivo <> 'ATRASO';
                 UPDATE descuento_atraso
                 SET descuento_monto = COALESCE(descuento_monto, 0),
                     descuento_porcentual = COALESCE(descuento_porcentual, 0);`
            );
            await consulta(
                `ALTER TABLE descuento_atraso
                     DROP COLUMN quitado_por,
                     DROP COLUMN creado_por,
                     DROP COLUMN motivo,
                     ALTER COLUMN descuento_monto TYPE INTEGER USING round(descuento_monto)::integer,
                     ALTER COLUMN descuento_monto SET NOT NULL,
                     ALTER COLUMN descuento_porcentual SET NOT NULL,
                     ALTER COLUMN cantidad_tiempo SET NOT NULL;
                 ALTER TABLE descuento_atraso RENAME COLUMN descuento_monto TO descuento;`
            );
        });
    }
};
