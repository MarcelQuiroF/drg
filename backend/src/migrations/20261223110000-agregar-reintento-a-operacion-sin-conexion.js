'use strict';

// #302 (ADR-016, decisión 16): reintentar una orden en conflicto o aplicarla en otra orden o mesa.
//
// Lo que registró la caja (`datos`) no se cambia nunca. Lo que decide el administrador va aparte, en
// `operacion_sin_conexion`:
// - `reintentada_por` y `reintentada_en`: quién la reintentó y cuándo (el último reintento, haya
//   funcionado o no). No se usan `resuelta_por` y `resuelta_en` porque son otra cosa: una operación que se
//   aplicó al reintentar puede tener avisos que todavía hay que revisar.
// - `destino_orden_id` o `destino_mesa_id`: qué eligió (MESA_OCUPADA). NULL las dos: donde decía la caja.
//
// Las columnas son nuevas y opcionales: no se toca ninguna fila existente.
// `down`: quita las columnas. Se pierde quién reintentó, cuándo y qué orden o mesa eligió; lo aplicado
// queda en sus tablas y las operaciones conservan su estado.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(
            `ALTER TABLE operacion_sin_conexion
                 ADD COLUMN reintentada_por INTEGER REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                 ADD COLUMN reintentada_en TIMESTAMP WITH TIME ZONE,
                 ADD COLUMN destino_orden_id INTEGER REFERENCES orden (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                 ADD COLUMN destino_mesa_id INTEGER REFERENCES mesa (id) ON UPDATE CASCADE ON DELETE RESTRICT,
                 ADD CONSTRAINT operacion_sin_conexion_reintento_con_autor
                     CHECK ((reintentada_por IS NULL) = (reintentada_en IS NULL)),
                 ADD CONSTRAINT operacion_sin_conexion_un_destino CHECK (
                     (destino_orden_id IS NULL AND destino_mesa_id IS NULL)
                     OR (reintentada_en IS NOT NULL AND (destino_orden_id IS NULL OR destino_mesa_id IS NULL))
                 );`
        );
    },

    async down(queryInterface) {
        // Los CHECK se van con sus columnas
        await queryInterface.sequelize.query(
            `ALTER TABLE operacion_sin_conexion
                 DROP COLUMN destino_mesa_id,
                 DROP COLUMN destino_orden_id,
                 DROP COLUMN reintentada_en,
                 DROP COLUMN reintentada_por;`
        );
    }
};
