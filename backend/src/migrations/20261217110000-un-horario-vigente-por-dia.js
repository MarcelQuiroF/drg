'use strict';

/**
 * #275: un solo horario vigente por empleado y día, cuidado por la base.
 *
 * Desde #61 (PR #265), cambiar la hora de un día creaba un horario nuevo y borraba el viejo solo si
 * no tenía asistencias; si tenía, los dos quedaban vigentes y el scope `vigentes` elegía el de id más
 * alto. Ahora el reemplazado se borra siempre (borrado lógico: la fila sigue ahí y las asistencias la
 * leen con `paranoid: false`), así que puede haber un solo horario sin `deletedAt` por día.
 *
 * 1. El día de los horarios vigentes se deja como lo escribe la app (utils/atraso.js, normalizarDia):
 *    en mayúsculas, sin tildes y sin espacios en los bordes. Sin esto, "Lunes" y "LUNES" pasarían el
 *    índice como días distintos. La app ya guarda así todos los horarios desde #61; esto es para
 *    filas viejas o escritas a mano.
 *
 * 2. Si un empleado tiene más de un horario vigente para el mismo día, se conserva el de id más alto
 *    (el que la app ya usaba como vigente: scope `vigentes`) y los demás pasan a borrado lógico, como
 *    habría hecho #61 si los hubiera borrado siempre. No se pierde ninguna fila ni ninguna asistencia:
 *    las de un horario reemplazado siguen mostrando su hora de entrada original. La migración avisa
 *    cuáles marcó. A diferencia de #274, aquí no se detiene: estos "duplicados" no son un error de
 *    datos sino las versiones viejas que #61 guardó a propósito, y la app ya elegía cuál vale.
 *
 * 3. Índice único parcial `horario_un_vigente_por_dia` sobre (empleado_id, dia) `WHERE "deletedAt" IS
 *    NULL`: dos horarios vigentes del mismo empleado para el mismo día son imposibles, vengan de dos
 *    ediciones a la vez, de un script o de un INSERT a mano.
 *
 * `down`: quita el índice. Las filas que el `up` pasó a borrado lógico siguen así y los días siguen
 * normalizados: no hay forma de saber cuáles eran (lo mismo que en #30 y #274). Para el código de
 * antes da igual: su scope elegía igual el horario de id más alto de cada día.
 */

const INDICE = 'horario_un_vigente_por_dia';

// La misma regla que normalizarDia (utils/atraso.js), en SQL, para los días de la semana en
// español. Se copia aquí a propósito: una migración no cambia aunque cambie el código.
const DIA_NORMALIZADO = "upper(translate(btrim(dia), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU'))";

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [normalizados] = await queryInterface.sequelize.query(
                `UPDATE horario SET dia = ${DIA_NORMALIZADO}, "updatedAt" = now()
                 WHERE "deletedAt" IS NULL AND dia <> ${DIA_NORMALIZADO}
                 RETURNING id`,
                { transaction }
            );
            if (normalizados.length > 0) {
                console.warn(
                    `[#275] Día normalizado (mayúsculas, sin tildes) en ${normalizados.length} horario(s): ` +
                        `ids ${normalizados.map((h) => h.id).join(', ')}.`
                );
            }

            const [reemplazados] = await queryInterface.sequelize.query(
                `UPDATE horario SET "deletedAt" = now(), "updatedAt" = now()
                 WHERE id IN (
                     SELECT id FROM (
                         SELECT id, row_number() OVER (PARTITION BY empleado_id, dia ORDER BY id DESC) AS orden
                         FROM horario WHERE "deletedAt" IS NULL
                     ) versiones
                     WHERE orden > 1
                 )
                 RETURNING id, empleado_id, dia`,
                { transaction }
            );
            if (reemplazados.length > 0) {
                const lista = reemplazados
                    .sort((a, b) => a.id - b.id)
                    .map((h) => `${h.id} (empleado ${h.empleado_id}, ${h.dia})`)
                    .join(', ');
                console.warn(
                    `[#275] ${reemplazados.length} horario(s) reemplazado(s) seguían vigentes y pasaron a ` +
                        `borrado lógico (se conservó el de id más alto de cada día): ${lista}.`
                );
            }

            await queryInterface.sequelize.query(
                `CREATE UNIQUE INDEX "${INDICE}" ON horario (empleado_id, dia) WHERE "deletedAt" IS NULL`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(`DROP INDEX IF EXISTS "${INDICE}"`);
    }
};
