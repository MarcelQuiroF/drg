'use strict';
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Descuento',
        {
            porcentaje: { type: DataTypes.INTEGER, validate: { min: 0, max: 100 } },
            monto: { type: DataTypes.DECIMAL(10, 2), validate: { min: 0 } },
            // Motivo: obligatorio para los descuentos nuevos (RN-06, #39; lo exige ordenService)
            comentario: DataTypes.STRING,
            // Quién lo aplicó (#39). Nulo solo en los descuentos de antes de la migración 20261126110000
            empleado_id: { type: DataTypes.INTEGER, allowNull: true },
            // Descuento por ítem (#248, D1): la línea que baja. A lo más una de las dos (CHECK
            // descuento_un_item); las dos nulas = descuento general, de toda la cuenta
            contenedor_producto_id: { type: DataTypes.INTEGER, allowNull: true },
            contenedor_juego_id: { type: DataTypes.INTEGER, allowNull: true },
            // Idempotencia (#248, H2): la clave (UUID) que manda el POS, única, y la huella (SHA-256) de
            // lo que se pidió. Las dos nulas en los descuentos sin clave
            clave: { type: DataTypes.UUID, allowNull: true },
            huella: { type: DataTypes.CHAR(64), allowNull: true }
        },
        {
            tableName: 'descuento',
            paranoid: true
        }
    );
};
