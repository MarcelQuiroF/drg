'use strict';

/**
 * #164: Dragomonedas (puntos de fidelidad), el núcleo. Plan de puntos v2, §3.
 *
 * La tabla `cliente` de las reservas se reusa: quien reserva y quien junta puntos es la misma persona,
 * identificada por su número de celular.
 * - `nombre` pasa a permitir NULL: en la caja solo se pide el número. `POST /clientes` (reservas)
 *   sigue exigiendo el nombre en el controlador.
 * - `telefono` se guarda normalizado (solo dígitos, sin el prefijo 591; misma regla que
 *   `utils/telefono.js`). Los números que ya existen se normalizan aquí. Si alguno queda inválido o
 *   dos clientes vigentes quedan con el mismo número, la migración SE DETIENE con un mensaje y no
 *   cambia nada: no se borra ni se mezcla ningún cliente sin que alguien lo decida.
 * - Índice único parcial `cliente_telefono_unico`: un número = un cliente vigente ("no puede haber
 *   dos" va en la base, AGENTS.md). Ignora los clientes borrados (borrado lógico) y los sin número.
 * - CHECK `cliente_telefono_formato`: de 7 a 15 dígitos (amplio a propósito, por las reservas de
 *   números extranjeros). La regla del celular boliviano se valida solo al asignar puntos.
 * - `puntos`: el saldo actual. CHECK `cliente_puntos_no_negativos`: la base impide un saldo negativo
 *   aunque dos cajas escriban a la vez. La verdad es el historial (`movimiento_puntos`); el saldo es
 *   su resumen y se escribe en la misma transacción (las pruebas comprueban que coinciden).
 *
 * `operacion_puntos`: cada vez que alguien mueve puntos (asignar después de un cobro, un ajuste del
 * administrador, la carga masiva (I-4 del plan), o una reversión). `clave` UNIQUE es la idempotencia: la genera
 * el navegador, una por diálogo, y un reintento con la misma clave no suma dos veces. `huella` es el
 * SHA-256 del contenido, para saber si un reintento trae lo mismo.
 *
 * `movimiento_puntos`: una línea por número. Nunca se edita ni se borra: una corrección es otro
 * movimiento de signo contrario que apunta al original (`revierte_a`, UNIQUE: se revierte una vez).
 * - `cobro_id` se copia solo en las líneas de ASIGNACION, para el índice único parcial
 *   `movimiento_puntos_un_numero_por_cobro`: un número recibe puntos una sola vez por cobro (un índice
 *   no puede mirar otra tabla).
 * - `puntos <> 0`, salvo en una reversión: al anular un cobro se revierte lo que el cliente todavía
 *   tiene, y si ya no tiene nada la reversión es de 0 (queda en el historial y cierra esa asignación).
 *
 * Configuración (valores enteros, como las demás claves): los topes de la asignación y el interruptor
 * de la carga masiva (que usa I-4). ⚠ Los tres son valores de prueba (P-24), pendientes del dueño.
 * Se insertan aquí porque en producción el seed no se corre.
 *
 * `down`: borra las dos tablas (SE PIERDE el historial de puntos) y la columna `puntos`, quita el
 * índice y los CHECK, y vuelve `nombre` a NOT NULL. Si hay clientes sin nombre (los crea la caja), se
 * detiene con un mensaje: hay que ponerles nombre o borrarlos antes. Los teléfonos quedan normalizados
 * (no hay forma de saber cómo estaban escritos).
 */

// La misma regla que utils/telefono.js (normalizarTelefono), en SQL
const TELEFONO_NORMALIZADO = `NULLIF(
    regexp_replace(
        regexp_replace(regexp_replace(telefono, '[[:space:]().-]', '', 'g'), '^\\+', ''),
        '^(00)?591([0-9]{8})$', '\\2'
    ), '')`;

const CONFIGURACION = [
    {
        clave: 'puntos_max_por_numero',
        valor: 100,
        descripcion: 'Máximo de Dragomonedas a un número en un cobro (valor de prueba, P-24)'
    },
    {
        clave: 'puntos_max_numeros',
        valor: 10,
        descripcion: 'Máximo de números que reciben Dragomonedas en un cobro (valor de prueba, P-24)'
    },
    {
        clave: 'puntos_carga_masiva_cajero',
        valor: 0,
        descripcion: 'El cajero puede usar la carga masiva de Dragomonedas: 1 sí, 0 no'
    }
];

async function revisarTelefonos(queryInterface, transaction) {
    const [invalidos] = await queryInterface.sequelize.query(
        `SELECT id, telefono FROM (SELECT id, telefono, ${TELEFONO_NORMALIZADO} AS normalizado FROM cliente) c
         WHERE normalizado IS NOT NULL AND normalizado !~ '^[0-9]{7,15}$' ORDER BY id`,
        { transaction }
    );
    if (invalidos.length > 0) {
        const lista = invalidos.map((c) => `id ${c.id} ("${c.telefono}")`).join(', ');
        throw new Error(
            `Migración detenida: estos clientes tienen un teléfono que no es un número de 7 a 15 dígitos: ${lista}. ` +
                'Corrígelos (o déjalos sin teléfono) y vuelve a correr la migración.'
        );
    }
    const [repetidos] = await queryInterface.sequelize.query(
        `SELECT normalizado, string_agg(id::text, ', ' ORDER BY id) AS ids
         FROM (SELECT id, ${TELEFONO_NORMALIZADO} AS normalizado FROM cliente WHERE "deletedAt" IS NULL) c
         WHERE normalizado IS NOT NULL GROUP BY normalizado HAVING count(*) > 1 ORDER BY normalizado`,
        { transaction }
    );
    if (repetidos.length > 0) {
        const lista = repetidos.map((r) => `${r.normalizado} (clientes ${r.ids})`).join('; ');
        throw new Error(
            `Migración detenida: varios clientes tienen el mismo teléfono: ${lista}. ` +
                'Desde #164 un número es un solo cliente: une o corrige esos clientes y vuelve a correr la migración.'
        );
    }
}

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await revisarTelefonos(queryInterface, transaction);
            await queryInterface.sequelize.query(
                `UPDATE cliente SET telefono = ${TELEFONO_NORMALIZADO} WHERE telefono IS NOT NULL;
                 ALTER TABLE cliente ALTER COLUMN nombre DROP NOT NULL;
                 ALTER TABLE cliente ADD COLUMN puntos integer NOT NULL DEFAULT 0;
                 ALTER TABLE cliente ADD CONSTRAINT cliente_puntos_no_negativos CHECK (puntos >= 0);
                 ALTER TABLE cliente ADD CONSTRAINT cliente_telefono_formato CHECK (telefono ~ '^[0-9]{7,15}$');
                 CREATE UNIQUE INDEX cliente_telefono_unico ON cliente (telefono)
                     WHERE "deletedAt" IS NULL AND telefono IS NOT NULL;`,
                { transaction }
            );

            const empleado = {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'empleado', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT'
            };
            const cobro = {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'cobro', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'RESTRICT'
            };
            const creado = {
                allowNull: false,
                type: Sequelize.DATE,
                defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
            };

            await queryInterface.createTable(
                'operacion_puntos',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    clave: { type: Sequelize.UUID, allowNull: false },
                    huella: { type: Sequelize.CHAR(64), allowNull: false },
                    tipo: { type: Sequelize.STRING(20), allowNull: false },
                    cobro_id: cobro,
                    motivo: { type: Sequelize.STRING(200), allowNull: true },
                    registrado_por: empleado,
                    createdAt: creado
                },
                { transaction }
            );

            await queryInterface.createTable(
                'movimiento_puntos',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    operacion_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'operacion_puntos', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    cliente_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'cliente', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    puntos: { type: Sequelize.INTEGER, allowNull: false },
                    saldo_resultante: { type: Sequelize.INTEGER, allowNull: false },
                    cobro_id: cobro,
                    revierte_a: {
                        type: Sequelize.INTEGER,
                        allowNull: true,
                        references: { model: 'movimiento_puntos', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'RESTRICT'
                    },
                    createdAt: creado
                },
                { transaction }
            );

            await queryInterface.sequelize.query(
                `ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_clave_unica UNIQUE (clave);
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_tipo
                     CHECK (tipo IN ('ASIGNACION', 'AJUSTE', 'CARGA_MASIVA', 'REVERSION'));
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_asignacion_con_cobro
                     CHECK (tipo <> 'ASIGNACION' OR cobro_id IS NOT NULL);
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_con_motivo
                     CHECK (tipo NOT IN ('AJUSTE', 'CARGA_MASIVA') OR motivo IS NOT NULL);
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_reversion_con_cobro_o_motivo
                     CHECK (tipo <> 'REVERSION' OR cobro_id IS NOT NULL OR motivo IS NOT NULL);
                 CREATE INDEX operacion_puntos_created_at ON operacion_puntos ("createdAt");
                 CREATE INDEX operacion_puntos_registrado_por ON operacion_puntos (registrado_por);
                 CREATE INDEX operacion_puntos_cobro_id ON operacion_puntos (cobro_id);

                 ALTER TABLE movimiento_puntos ADD CONSTRAINT movimiento_puntos_no_cero
                     CHECK (puntos <> 0 OR revierte_a IS NOT NULL);
                 ALTER TABLE movimiento_puntos ADD CONSTRAINT movimiento_puntos_saldo_no_negativo
                     CHECK (saldo_resultante >= 0);
                 ALTER TABLE movimiento_puntos ADD CONSTRAINT movimiento_puntos_un_numero_por_operacion
                     UNIQUE (operacion_id, cliente_id);
                 ALTER TABLE movimiento_puntos ADD CONSTRAINT movimiento_puntos_se_revierte_una_vez
                     UNIQUE (revierte_a);
                 CREATE UNIQUE INDEX movimiento_puntos_un_numero_por_cobro ON movimiento_puntos (cobro_id, cliente_id)
                     WHERE cobro_id IS NOT NULL;
                 CREATE INDEX movimiento_puntos_historial ON movimiento_puntos (cliente_id, id DESC);`,
                { transaction }
            );

            const ahora = new Date();
            await queryInterface.bulkInsert(
                'configuracion',
                CONFIGURACION.map((c) => ({ ...c, createdAt: ahora, updatedAt: ahora })),
                { transaction, ignoreDuplicates: true }
            );
        });
    },

    async down(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [[{ sin_nombre: sinNombre }]] = await queryInterface.sequelize.query(
                'SELECT count(*)::int AS sin_nombre FROM cliente WHERE nombre IS NULL',
                { transaction }
            );
            if (sinNombre > 0) {
                throw new Error(
                    `No se puede deshacer la migración: hay ${sinNombre} clientes sin nombre (los crea la caja al ` +
                        'asignar Dragomonedas) y antes de #164 el nombre era obligatorio. Ponles un nombre o bórralos primero.'
                );
            }
            await queryInterface.bulkDelete(
                'configuracion',
                { clave: { [Sequelize.Op.in]: CONFIGURACION.map((c) => c.clave) } },
                { transaction }
            );
            await queryInterface.sequelize.query(
                `DROP TABLE movimiento_puntos;
                 DROP TABLE operacion_puntos;
                 DROP INDEX cliente_telefono_unico;
                 ALTER TABLE cliente DROP CONSTRAINT cliente_telefono_formato;
                 ALTER TABLE cliente DROP CONSTRAINT cliente_puntos_no_negativos;
                 ALTER TABLE cliente DROP COLUMN puntos;
                 ALTER TABLE cliente ALTER COLUMN nombre SET NOT NULL;`,
                { transaction }
            );
        });
    }
};
