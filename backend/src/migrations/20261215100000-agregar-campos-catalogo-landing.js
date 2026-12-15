'use strict';

/**
 * #216 (plan de #213, ADR-013): campos del catálogo que necesita la landing de Alex.
 *
 * - `juego`: `descripcion` (texto), `dificultad`, `edad_minima` y `tiempo_partida_min`, todas
 *   opcionales (RF-37). `tiempo_partida` sigue obligatorio y pasa a ser el tiempo MÁXIMO; el mínimo va
 *   aparte para no cambiar nada de lo que ya lo usa (panel, catálogo, POS).
 * - `producto`: `descripcion` opcional (RF-68).
 * - `categoria.tipo` (`JUEGO` o `PRODUCTO`, obligatorio): los géneros de juegos y las categorías del
 *   menú comparten la tabla (D5 de #213).
 *
 * Reglas en la base, no solo en el código (el modelo valida lo mismo para responder 400):
 *   - `juego_dificultad_valida`: FACIL, MEDIO, MEDIO_DIFICIL o DIFICIL (NULL = por confirmar).
 *   - `juego_edad_minima_valida`: de 0 a 99.
 *   - `juego_tiempo_min_valido`: al menos 1 y no mayor que `tiempo_partida`.
 *   - `juego_descripcion_largo` y `producto_descripcion_largo`: hasta 1000 caracteres.
 *   - `categoria_tipo_valido`: JUEGO o PRODUCTO.
 * Las listas están escritas aquí y no se importan de `config/catalogo.js`: una migración tiene que
 * hacer siempre lo mismo, aunque la constante cambie después.
 *
 * Cómo se llena `categoria.tipo` (también para las categorías y relaciones borradas):
 *   - usada solo por juegos → JUEGO;
 *   - usada solo por productos, o sin uso → PRODUCTO;
 *   - usada por los dos → queda como PRODUCTO, se crea una copia con el mismo nombre de tipo JUEGO y
 *     las relaciones de `juego_categoria` pasan a la copia. No se pierde ninguna relación.
 *
 * `down` quita las columnas y sus CHECK: se pierden las descripciones, dificultades, edades y tiempos
 * mínimos que se hayan cargado, pero ninguna fila ni relación. Si `up` creó copias, `down` las deja
 * (no hay forma segura de saber cuál era cuál después de que el admin las use).
 */

const DIFICULTADES = ['FACIL', 'MEDIO', 'MEDIO_DIFICIL', 'DIFICIL'];
const TIPOS = ['JUEGO', 'PRODUCTO'];
const LARGO_DESCRIPCION = 1000;

const lista = (valores) => valores.map((v) => `'${v}'`).join(', ');

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const columna = (tabla, nombre, definicion) =>
                queryInterface.addColumn(tabla, nombre, definicion, { transaction });

            await columna('juego', 'descripcion', { type: Sequelize.TEXT, allowNull: true });
            await columna('juego', 'dificultad', { type: Sequelize.STRING(20), allowNull: true });
            await columna('juego', 'edad_minima', { type: Sequelize.SMALLINT, allowNull: true });
            await columna('juego', 'tiempo_partida_min', { type: Sequelize.INTEGER, allowNull: true });
            await columna('producto', 'descripcion', { type: Sequelize.TEXT, allowNull: true });
            // Nula mientras se clasifican las categorías que ya existen; al final pasa a NOT NULL
            await columna('categoria', 'tipo', { type: Sequelize.STRING(10), allowNull: true });

            await queryInterface.sequelize.query(
                `ALTER TABLE juego ADD CONSTRAINT juego_dificultad_valida CHECK (dificultad IN (${lista(DIFICULTADES)}));
                 ALTER TABLE juego ADD CONSTRAINT juego_edad_minima_valida CHECK (edad_minima BETWEEN 0 AND 99);
                 ALTER TABLE juego ADD CONSTRAINT juego_tiempo_min_valido
                     CHECK (tiempo_partida_min >= 1 AND tiempo_partida_min <= tiempo_partida);
                 ALTER TABLE juego ADD CONSTRAINT juego_descripcion_largo
                     CHECK (char_length(descripcion) <= ${LARGO_DESCRIPCION});
                 ALTER TABLE producto ADD CONSTRAINT producto_descripcion_largo
                     CHECK (char_length(descripcion) <= ${LARGO_DESCRIPCION});`,
                { transaction }
            );

            // Categorías usadas por juegos Y productos: una copia de tipo JUEGO se lleva los juegos
            const [mixtas] = await queryInterface.sequelize.query(
                `SELECT c.id, c.nombre, c."deletedAt" FROM categoria c
                 WHERE EXISTS (SELECT 1 FROM juego_categoria jc WHERE jc.categoria_id = c.id)
                   AND EXISTS (SELECT 1 FROM producto_categoria pc WHERE pc.categoria_id = c.id)
                 ORDER BY c.id`,
                { transaction }
            );
            for (const categoria of mixtas) {
                const [[copia]] = await queryInterface.sequelize.query(
                    `INSERT INTO categoria (nombre, tipo, "createdAt", "updatedAt", "deletedAt")
                     VALUES (:nombre, 'JUEGO', now(), now(), :deletedAt) RETURNING id`,
                    { replacements: { nombre: categoria.nombre, deletedAt: categoria.deletedAt }, transaction }
                );
                await queryInterface.sequelize.query(
                    'UPDATE juego_categoria SET categoria_id = :copia WHERE categoria_id = :original',
                    { replacements: { copia: copia.id, original: categoria.id }, transaction }
                );
            }
            if (mixtas.length > 0) {
                console.warn(
                    `#216: ${mixtas.length} categoría(s) las usaban juegos y productos; se creó una copia de tipo ` +
                        `JUEGO para cada una: ${mixtas.map((c) => `"${c.nombre}"`).join(', ')}.`
                );
            }

            await queryInterface.sequelize.query(
                `UPDATE categoria SET tipo = 'JUEGO'
                 WHERE tipo IS NULL AND id IN (SELECT categoria_id FROM juego_categoria);
                 UPDATE categoria SET tipo = 'PRODUCTO' WHERE tipo IS NULL;
                 ALTER TABLE categoria ALTER COLUMN tipo SET NOT NULL;
                 ALTER TABLE categoria ADD CONSTRAINT categoria_tipo_valido CHECK (tipo IN (${lista(TIPOS)}));`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            // Quitar la columna también quita su CHECK
            await queryInterface.removeColumn('categoria', 'tipo', { transaction });
            await queryInterface.removeColumn('producto', 'descripcion', { transaction });
            for (const nombre of ['tiempo_partida_min', 'edad_minima', 'dificultad', 'descripcion']) {
                await queryInterface.removeColumn('juego', nombre, { transaction });
            }
        });
    }
};
