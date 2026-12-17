'use strict';

// Lo que paga UNA persona de una orden (#36, RF-18): sus líneas de pago (una EFECTIVO, una QR o las
// dos) están en contenedor_transaccion con este cobro_id, y las unidades que cubrió en la cuenta por
// ítems, en cobro_item. El monto no se guarda: es la suma de sus líneas. Anular = borrado lógico.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Cobro',
        {
            orden_id: { type: DataTypes.INTEGER, allowNull: false },
            fecha: { type: DataTypes.DATE, allowNull: false },
            // Quién lo registró y quién lo anuló, desde la sesión (NULL en los cobros migrados)
            registrado_por: { type: DataTypes.INTEGER, allowNull: true },
            anulado_por: { type: DataTypes.INTEGER, allowNull: true },
            // Idempotencia (#282, ADR-016): la clave (UUID) que manda la caja y la huella (SHA-256) de lo
            // pedido. Las dos nulas si se cobró sin clave. UNIQUE cobro_clave_unica
            clave: { type: DataTypes.UUID, allowNull: true },
            huella: { type: DataTypes.CHAR(64), allowNull: true }
        },
        {
            tableName: 'cobro',
            paranoid: true
        }
    );
};
