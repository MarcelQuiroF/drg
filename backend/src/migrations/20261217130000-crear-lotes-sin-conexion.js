'use strict';

// #288 (ADR-016, decisiones 7, 8, 11 y 18): lo que la caja hizo sin internet y subió después.
//
// `lote_sin_conexion`: cada subida de la cola (POST /sin-conexion/lotes). Su `clave` (UUID de la caja) y
// su `huella` (SHA-256 del contenido) hacen idempotente la subida: el mismo lote otra vez responde
// "repetido"; la misma clave con otro contenido, 409 CLAVE_USADA. Guarda de qué jornada dice ser, quién
// tenía la sesión en la caja durante el corte, quién lo subió y de qué hora era la foto.
//
// `operacion_sin_conexion`: cada operación de la cola (abrir orden, pedir, cobrar...). Es a la vez:
// - la idempotencia: UNIQUE `operacion_sin_conexion_clave_unica`, aunque dos subidas lleguen juntas;
// - el registro de lo hecho sin internet: tipo, orden, `ocurrio_en`, datos tal como llegaron y la hora
//   con que se aplicó;
// - la lista de conflictos: estado CONFLICTO con su motivo, que la revisión (tanda 3) resuelve con quién
//   y cuándo. "Hechos, no órdenes": lo que no se pudo aplicar no se borra ni se cambia.
//
// `down`: borra las dos tablas. Se pierde el registro de lo subido sin internet y la lista de
// conflictos sin resolver (las órdenes, líneas y cobros que se aplicaron quedan en sus tablas).

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `CREATE TABLE lote_sin_conexion (
                     id SERIAL PRIMARY KEY,
                     clave UUID NOT NULL,
                     huella CHAR(64) NOT NULL,
                     dispositivo VARCHAR(100),
                     jornada_id INTEGER NOT NULL REFERENCES jornada (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     foto_en TIMESTAMP WITH TIME ZONE NOT NULL,
                     sesion_empleado_id INTEGER NOT NULL
                         REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     subido_por INTEGER NOT NULL REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                     CONSTRAINT lote_sin_conexion_clave_unica UNIQUE (clave)
                 );
                 CREATE INDEX lote_sin_conexion_jornada ON lote_sin_conexion (jornada_id);

                 CREATE TABLE operacion_sin_conexion (
                     id SERIAL PRIMARY KEY,
                     clave UUID NOT NULL,
                     huella CHAR(64) NOT NULL,
                     lote_id INTEGER NOT NULL
                         REFERENCES lote_sin_conexion (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     posicion INTEGER NOT NULL,
                     tipo VARCHAR(20) NOT NULL,
                     orden_ref VARCHAR(36) NOT NULL,
                     orden_id INTEGER REFERENCES orden (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     ocurrio_en TIMESTAMP WITH TIME ZONE NOT NULL,
                     aplicada_con_hora TIMESTAMP WITH TIME ZONE,
                     datos JSONB NOT NULL,
                     estado VARCHAR(10) NOT NULL,
                     motivo VARCHAR(40),
                     mensaje TEXT,
                     avisos JSONB NOT NULL DEFAULT '[]'::jsonb,
                     resultado JSONB,
                     resuelta_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                     resuelta_en TIMESTAMP WITH TIME ZONE,
                     nota_resolucion VARCHAR(255),
                     "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                     "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                     CONSTRAINT operacion_sin_conexion_clave_unica UNIQUE (clave),
                     CONSTRAINT operacion_sin_conexion_tipo_valido CHECK (tipo IN (
                         'ABRIR_ORDEN', 'PEDIR', 'PRESTAR_JUEGO', 'ENTRADA', 'QUITAR', 'IMPRIMIR',
                         'DESCONTAR', 'QUITAR_DESCUENTO', 'COBRAR', 'CERRAR_SIN_PAGO', 'LIBERAR_MESA'
                     )),
                     CONSTRAINT operacion_sin_conexion_estado_valido
                         CHECK (estado IN ('APLICADA', 'CONFLICTO', 'DESCARTADA')),
                     CONSTRAINT operacion_sin_conexion_conflicto_con_motivo
                         CHECK (estado <> 'CONFLICTO' OR motivo IS NOT NULL)
                 );
                 CREATE INDEX operacion_sin_conexion_lote ON operacion_sin_conexion (lote_id);
                 CREATE INDEX operacion_sin_conexion_orden_ref ON operacion_sin_conexion (orden_ref);
                 CREATE INDEX operacion_sin_conexion_orden ON operacion_sin_conexion (orden_id)
                     WHERE orden_id IS NOT NULL;
                 CREATE INDEX operacion_sin_conexion_conflictos ON operacion_sin_conexion (lote_id)
                     WHERE estado = 'CONFLICTO';`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query('DROP TABLE operacion_sin_conexion; DROP TABLE lote_sin_conexion;', {
                transaction
            });
        });
    }
};
