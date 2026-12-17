'use strict';

// Una subida de la cola del modo sin internet (#288, ADR-016): POST /sin-conexion/lotes. `clave` es la
// idempotencia (UNIQUE, la genera la caja) y `huella` el SHA-256 del contenido. Nunca se edita.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'LoteSinConexion',
        {
            clave: { type: DataTypes.UUID, allowNull: false },
            huella: { type: DataTypes.CHAR(64), allowNull: false },
            // Texto libre con que la caja se identifica (no es un dato del negocio)
            dispositivo: { type: DataTypes.STRING(100), allowNull: true },
            // La jornada de la foto: si ya no es la abierta, sus operaciones son conflicto DIA_DISTINTO
            jornada_id: { type: DataTypes.INTEGER, allowNull: false },
            // Hora del servidor en la foto que tenía la caja (para el aviso CAMBIO_DURANTE_EL_CORTE)
            foto_en: { type: DataTypes.DATE, allowNull: false },
            // Quién tenía la sesión en la caja durante el corte (a su nombre queda lo hecho, P-51)
            sesion_empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            subido_por: { type: DataTypes.INTEGER, allowNull: false }
        },
        {
            tableName: 'lote_sin_conexion',
            updatedAt: false
        }
    );
};
