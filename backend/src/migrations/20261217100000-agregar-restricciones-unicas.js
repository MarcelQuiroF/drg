'use strict';

/**
 * #274: las reglas "no puede haber dos" de categorías, clientes y mesas pasan a la base como índices
 * únicos parciales (AGENTS.md). Antes las cuidaban bloqueos en los servicios (#272: LOCK TABLE de
 * categoria; #270: bloqueo consultivo por CI), que no protegían lo que se escribe fuera del servicio
 * (por ejemplo, scripts/cargarCatalogo.js). Una violación la responde errorHandler como 409.
 *
 * - `categoria_nombre_unico`: (tipo, lower(btrim(nombre))). Una misma palabra puede ser categoría de
 *   juegos y de productos (decisión de Marcelo, 17/12/2026); dentro de un tipo no se repite, sin
 *   distinguir mayúsculas ni espacios de los bordes (#56).
 * - `cliente_ci_unico`: el CI normalizado (sin espacios y en mayúsculas, la misma regla que
 *   utils/ci.js). Los CI que ya existen se normalizan aquí; uno vacío o solo con espacios pasa a NULL.
 *   El índice está sobre la expresión, no sobre la columna: aunque alguien guarde un CI sin
 *   normalizar fuera de clienteService, "7700123lp" choca con "7700123LP" igual (#64).
 * - `mesa_numero_por_piso`: (piso_id, numero). Las mesas desactivadas (activo = false) cuentan: para
 *   volver a usar el número hay que reactivar esa mesa o borrarla (#48).
 *
 * Los tres índices ignoran las filas borradas (borrado lógico, "deletedAt"), como cliente_telefono_unico.
 *
 * Antes de cambiar nada se revisan los duplicados que ya existan. Si hay alguno, la migración SE
 * DETIENE con un mensaje que los lista y no cambia nada: no se borra ni se mezcla ninguna fila sin que
 * alguien decida cuál queda.
 *
 * `down`: quita los tres índices. Los CI quedan normalizados (no hay forma de saber cómo estaban
 * escritos), igual que los teléfonos en 20261210100000-agregar-puntos-a-cliente.js.
 */

// La misma regla que utils/ci.js (normalizarCi), en SQL. Se copia aquí a propósito: una migración
// no cambia aunque cambie el código.
const CI_NORMALIZADO = "NULLIF(upper(regexp_replace(ci, '[[:space:]]', '', 'g')), '')";

const REVISIONES = [
    {
        sql: `SELECT tipo || ' "' || min(nombre) || '"' AS valor, string_agg(id::text, ', ' ORDER BY id) AS ids
              FROM categoria WHERE "deletedAt" IS NULL
              GROUP BY tipo, lower(btrim(nombre)) HAVING count(*) > 1 ORDER BY 1`,
        que: 'categorías del mismo tipo con el mismo nombre',
        filas: 'categorías'
    },
    {
        sql: `SELECT normalizado AS valor, string_agg(id::text, ', ' ORDER BY id) AS ids
              FROM (SELECT id, ${CI_NORMALIZADO} AS normalizado FROM cliente WHERE "deletedAt" IS NULL) c
              WHERE normalizado IS NOT NULL GROUP BY normalizado HAVING count(*) > 1 ORDER BY 1`,
        que: 'clientes con el mismo CI (sin contar espacios ni mayúsculas)',
        filas: 'clientes'
    },
    {
        sql: `SELECT 'piso ' || piso_id || ', mesa ' || numero AS valor, string_agg(id::text, ', ' ORDER BY id) AS ids
              FROM mesa WHERE "deletedAt" IS NULL AND piso_id IS NOT NULL
              GROUP BY piso_id, numero HAVING count(*) > 1 ORDER BY piso_id, numero`,
        que: 'mesas con el mismo número en el mismo piso',
        filas: 'mesas'
    }
];

async function revisarDuplicados(queryInterface, transaction) {
    const problemas = [];
    for (const { sql, que, filas } of REVISIONES) {
        const [repetidos] = await queryInterface.sequelize.query(sql, { transaction });
        if (repetidos.length > 0) {
            problemas.push(`${que}: ${repetidos.map((r) => `${r.valor} (${filas} ${r.ids})`).join('; ')}`);
        }
    }
    if (problemas.length > 0) {
        throw new Error(
            `Migración detenida: hay ${problemas.join(' — ')}. ` +
                'Desde #274 no puede haber dos: renombra, corrige o borra los que sobran desde el panel y vuelve a correr la migración.'
        );
    }
}

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await revisarDuplicados(queryInterface, transaction);
            await queryInterface.sequelize.query(
                `UPDATE cliente SET ci = ${CI_NORMALIZADO} WHERE ci IS DISTINCT FROM ${CI_NORMALIZADO};
                 CREATE UNIQUE INDEX categoria_nombre_unico ON categoria (tipo, lower(btrim(nombre)))
                     WHERE "deletedAt" IS NULL;
                 CREATE UNIQUE INDEX cliente_ci_unico ON cliente ((${CI_NORMALIZADO}))
                     WHERE "deletedAt" IS NULL AND ci IS NOT NULL;
                 CREATE UNIQUE INDEX mesa_numero_por_piso ON mesa (piso_id, numero)
                     WHERE "deletedAt" IS NULL;`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(
            `DROP INDEX mesa_numero_por_piso;
             DROP INDEX cliente_ci_unico;
             DROP INDEX categoria_nombre_unico;`
        );
    }
};
