'use strict';

// Cada vez que alguien mueve Dragomonedas (#164): una asignación después de un cobro, un ajuste del
// administrador, la carga masiva, una reversión o un canje (#249). Sus líneas (una por número) son movimiento_puntos.
// `clave` es la idempotencia (UNIQUE, la genera el navegador) y `huella` el SHA-256 del contenido.
// Nunca se edita ni se borra (por eso no tiene updatedAt).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'OperacionPuntos',
        {
            clave: { type: DataTypes.UUID, allowNull: false },
            huella: { type: DataTypes.CHAR(64), allowNull: false },
            tipo: { type: DataTypes.STRING(20), allowNull: false },
            cobro_id: { type: DataTypes.INTEGER, allowNull: true },
            motivo: { type: DataTypes.STRING(200), allowNull: true },
            // #249: el descuento de un CANJE, o el descuento quitado en la REVERSION que devuelve las monedas
            descuento_id: { type: DataTypes.INTEGER, allowNull: true },
            registrado_por: { type: DataTypes.INTEGER, allowNull: true }
        },
        {
            tableName: 'operacion_puntos',
            updatedAt: false
        }
    );
};
