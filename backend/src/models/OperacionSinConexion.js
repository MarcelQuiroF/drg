'use strict';

// Una operación hecha sin internet (#288, ADR-016 decisión 18): idempotencia (clave UNIQUE + huella),
// registro de lo hecho y lista de conflictos a la vez. `datos` es lo que mandó la caja, sin cambios.
// `resultado` guarda los ids que les tocaron a los UUID de lo creado (orden, líneas, descuento, cobro).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'OperacionSinConexion',
        {
            clave: { type: DataTypes.UUID, allowNull: false },
            huella: { type: DataTypes.CHAR(64), allowNull: false },
            lote_id: { type: DataTypes.INTEGER, allowNull: false },
            // Posición en la cola del lote (desde 0): el orden en que pasó
            posicion: { type: DataTypes.INTEGER, allowNull: false },
            tipo: { type: DataTypes.STRING(20), allowNull: false },
            // La orden como la nombró la caja: el id del servidor o el UUID de una orden creada sin internet
            orden_ref: { type: DataTypes.STRING(36), allowNull: false },
            orden_id: { type: DataTypes.INTEGER, allowNull: true },
            ocurrio_en: { type: DataTypes.DATE, allowNull: false },
            // La hora con que se aplicó: ocurrio_en, o el borde del día si estaba fuera (HORA_CORREGIDA)
            aplicada_con_hora: { type: DataTypes.DATE, allowNull: true },
            datos: { type: DataTypes.JSONB, allowNull: false },
            estado: { type: DataTypes.STRING(10), allowNull: false },
            motivo: { type: DataTypes.STRING(40), allowNull: true },
            mensaje: { type: DataTypes.TEXT, allowNull: true },
            avisos: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
            resultado: { type: DataTypes.JSONB, allowNull: true },
            // La revisión de conflictos (tanda 3) completa estas tres
            resuelta_por: { type: DataTypes.INTEGER, allowNull: true },
            resuelta_en: { type: DataTypes.DATE, allowNull: true },
            nota_resolucion: { type: DataTypes.STRING(255), allowNull: true },
            // El último reintento desde la revisión (#302): quién, cuándo y, si eligió, en qué orden o mesa
            reintentada_por: { type: DataTypes.INTEGER, allowNull: true },
            reintentada_en: { type: DataTypes.DATE, allowNull: true },
            destino_orden_id: { type: DataTypes.INTEGER, allowNull: true },
            destino_mesa_id: { type: DataTypes.INTEGER, allowNull: true }
        },
        {
            tableName: 'operacion_sin_conexion'
        }
    );
};
