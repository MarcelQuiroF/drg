'use strict';

// #249 (plan de #244, decisiones D4, D5 y D12; ADR-015): el canje de Dragomonedas como descuento.
//
// Un canje es un descuento (la cara en Bs, tabla `descuento`) más una operación CANJE en
// `operacion_puntos` (la cara en monedas), atadas por `operacion_puntos.descuento_id`. ADR-011 ya lo
// previó: el canje es un movimiento negativo de un tipo nuevo, sin migrar datos.
//
// - `operacion_puntos.descuento_id` (FK RESTRICT): el descuento del canje, o el descuento quitado en la
//   REVERSION que devuelve las monedas. `descuento` tiene borrado lógico: quitar el descuento lo marca con
//   `deletedAt` y la FK sigue valiendo; RESTRICT solo frena un borrado físico.
// - CHECK `operacion_puntos_tipo`: suma CANJE.
// - CHECK `operacion_puntos_canje_con_descuento`: un CANJE siempre tiene su descuento.
// - CHECK `operacion_puntos_descuento_solo_en_canje`: solo un CANJE o su REVERSION llevan descuento.
// - CHECK `operacion_puntos_reversion_con_origen` (reemplaza a `..._reversion_con_cobro_o_motivo`): una
//   REVERSION dice de dónde viene: un cobro anulado, un motivo del administrador o, ahora, un descuento
//   quitado.
// - Índice único parcial `operacion_puntos_un_canje_por_descuento`: un descuento tiene a lo más un canje
//   ("no puede haber dos" va en la base, AGENTS.md). La REVERSION de ese canje lleva el mismo descuento y
//   no choca, porque el índice mira solo los CANJE. Que un canje sea de UN número lo cuida el servicio
//   (un índice no puede contar las líneas de otra tabla).
// - Configuración: `puntos_canje_modo_entrada` = 0 (D12, ⚠ valor de prueba, P-45): con 0, una orden en
//   modo entrada no acepta canjes (409 CANJE_EN_MODO_ENTRADA). Se inserta aquí porque en producción el
//   seed no se corre. Si la clave ya existe, se queda con su valor.
//
// down: se niega si hay operaciones CANJE (o reversiones de un descuento). Borrarlas cambiaría saldos y
// el historial, que nunca se borra (ADR-011). Sin ellas, deshace todo; se pierden la clave
// `puntos_canje_modo_entrada` y su historial de cambios (configuracion_cambio).

const CLAVE_MODO_ENTRADA = {
    clave: 'puntos_canje_modo_entrada',
    tipo: 'ENTERO',
    valor: '0',
    descripcion:
        'Se pueden canjear Dragomonedas en una orden con entrada por persona: 1 sí, 0 no (valor de prueba, P-45)'
};

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, opciones = {}) => queryInterface.sequelize.query(sql, { transaction, ...opciones });

            await consulta(
                `ALTER TABLE operacion_puntos
                     ADD COLUMN descuento_id INTEGER
                         REFERENCES descuento (id) ON UPDATE CASCADE ON DELETE RESTRICT;
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_tipo;
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_tipo
                     CHECK (tipo IN ('ASIGNACION', 'AJUSTE', 'CARGA_MASIVA', 'REVERSION', 'CANJE'));
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_canje_con_descuento
                     CHECK (tipo <> 'CANJE' OR descuento_id IS NOT NULL);
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_descuento_solo_en_canje
                     CHECK (descuento_id IS NULL OR tipo IN ('CANJE', 'REVERSION'));
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_reversion_con_cobro_o_motivo;
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_reversion_con_origen
                     CHECK (tipo <> 'REVERSION' OR cobro_id IS NOT NULL OR motivo IS NOT NULL OR descuento_id IS NOT NULL);
                 CREATE UNIQUE INDEX operacion_puntos_un_canje_por_descuento ON operacion_puntos (descuento_id)
                     WHERE tipo = 'CANJE';`
            );

            await consulta(
                `INSERT INTO configuracion (clave, tipo, valor, descripcion, "createdAt", "updatedAt")
                 VALUES (:clave, :tipo, :valor, :descripcion, now(), now())
                 ON CONFLICT (clave) DO NOTHING`,
                { replacements: CLAVE_MODO_ENTRADA }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, opciones = {}) => queryInterface.sequelize.query(sql, { transaction, ...opciones });

            const [[{ canjes, devoluciones }]] = await consulta(
                `SELECT count(*) FILTER (WHERE tipo = 'CANJE')::int AS canjes,
                        count(*) FILTER (WHERE tipo = 'REVERSION' AND descuento_id IS NOT NULL)::int AS devoluciones
                 FROM operacion_puntos`
            );
            if (canjes > 0 || devoluciones > 0) {
                throw new Error(
                    `No se puede deshacer la migración: hay ${canjes} canje(s) de Dragomonedas y ${devoluciones} ` +
                        'devolución(es) de un canje. Borrarlos cambiaría los saldos de los clientes y el historial, que ' +
                        'nunca se borra (ADR-011).'
                );
            }

            await consulta('DELETE FROM configuracion_cambio WHERE clave = :clave', {
                replacements: { clave: CLAVE_MODO_ENTRADA.clave }
            });
            await consulta('DELETE FROM configuracion WHERE clave = :clave', {
                replacements: { clave: CLAVE_MODO_ENTRADA.clave }
            });
            await consulta(
                `DROP INDEX operacion_puntos_un_canje_por_descuento;
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_reversion_con_origen;
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_reversion_con_cobro_o_motivo
                     CHECK (tipo <> 'REVERSION' OR cobro_id IS NOT NULL OR motivo IS NOT NULL);
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_descuento_solo_en_canje;
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_canje_con_descuento;
                 ALTER TABLE operacion_puntos DROP CONSTRAINT operacion_puntos_tipo;
                 ALTER TABLE operacion_puntos ADD CONSTRAINT operacion_puntos_tipo
                     CHECK (tipo IN ('ASIGNACION', 'AJUSTE', 'CARGA_MASIVA', 'REVERSION'));
                 ALTER TABLE operacion_puntos DROP COLUMN descuento_id;`
            );
        });
    }
};
