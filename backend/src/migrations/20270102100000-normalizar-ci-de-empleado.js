'use strict';

/**
 * #571: "7654321lp", "7654321LP" y "7654321 LP" son el mismo empleado. El CI de los empleados pasa a guardarse
 * normalizado (sin espacios y en mayúsculas), con la misma regla que el de los clientes (#274, utils/ci.js).
 *
 * - Los CI que ya existen se normalizan; uno vacío o solo con espacios pasa a NULL.
 * - La restricción `empleado_ci_key` (el texto exacto) se reemplaza por el índice único `empleado_ci_unico`, que
 *   está sobre la expresión: un CI sin normalizar escrito fuera de empleadoService choca igual.
 * - Como antes, los empleados borrados también cuentan: `npm run admin:crear` recupera al que ya tiene ese CI.
 *
 * Antes de cambiar nada se buscan los empleados que chocarían. Si hay alguno, la migración SE DETIENE con un
 * mensaje que los nombra y no cambia nada: cada ficha tiene sus asistencias y sus órdenes, así que una persona
 * tiene que decidir cuál queda.
 *
 * `down`: vuelve a `empleado_ci_key`. Los CI quedan normalizados (no hay forma de saber cómo estaban escritos).
 */

// La misma regla que utils/ci.js (normalizarCi), en SQL. Se copia aquí a propósito: una migración no cambia
// aunque cambie el código.
const CI_NORMALIZADO = "NULLIF(upper(regexp_replace(ci, '[[:space:]]', '', 'g')), '')";

async function revisarRepetidos(queryInterface, transaction) {
    const [repetidos] = await queryInterface.sequelize.query(
        `SELECT normalizado,
                string_agg(
                    nombre || ' (id ' || id || ', CI "' || ci || '"' ||
                    CASE WHEN "deletedAt" IS NOT NULL THEN ', borrado' WHEN NOT activo THEN ', desactivado' ELSE '' END ||
                    ')', ' y ' ORDER BY id) AS empleados
         FROM (SELECT *, ${CI_NORMALIZADO} AS normalizado FROM empleado) e
         WHERE normalizado IS NOT NULL
         GROUP BY normalizado HAVING count(*) > 1 ORDER BY normalizado`,
        { transaction }
    );
    if (repetidos.length === 0) return;
    throw new Error(
        'Migración detenida: hay empleados con el mismo CI (sin contar espacios ni mayúsculas). ' +
            `${repetidos.map((r) => `${r.normalizado}: ${r.empleados}`).join('; ')}. ` +
            'No se cambió nada. Decide cuál ficha queda, ponle otro CI a la que sobra (por ejemplo, el mismo ' +
            'terminado en "-VIEJO") y desactívala desde el panel de empleados; después vuelve a correr la migración.'
    );
}

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await revisarRepetidos(queryInterface, transaction);
            await queryInterface.sequelize.query(
                `ALTER TABLE empleado DROP CONSTRAINT empleado_ci_key;
                 UPDATE empleado SET ci = ${CI_NORMALIZADO} WHERE ci IS DISTINCT FROM ${CI_NORMALIZADO};
                 CREATE UNIQUE INDEX empleado_ci_unico ON empleado ((${CI_NORMALIZADO}));`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(
            `DROP INDEX empleado_ci_unico;
             ALTER TABLE empleado ADD CONSTRAINT empleado_ci_key UNIQUE (ci);`
        );
    }
};
