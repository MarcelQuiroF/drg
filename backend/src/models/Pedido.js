'use strict';

// Un pedido por lote de la PWA del personal (#202, RF-65): lo que el mesero envió de una vez a una
// orden. Sus líneas son contenedor_producto con este pedido_id. `clave` es la idempotencia (UNIQUE, la
// genera el celular) y `huella` el SHA-256 del contenido. No se edita (por eso no tiene updatedAt).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Pedido',
        {
            orden_id: { type: DataTypes.INTEGER, allowNull: false },
            empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            clave: { type: DataTypes.UUID, allowNull: false },
            huella: { type: DataTypes.CHAR(64), allowNull: false }
        },
        {
            tableName: 'pedido',
            updatedAt: false
        }
    );
};
