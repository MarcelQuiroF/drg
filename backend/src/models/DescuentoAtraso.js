'use strict';

// Los descuentos de asistencia (RN-01, RF-44): los tramos de atraso, el de una falta y el de un permiso. Una
// fila no se edita: se borra (lógico) y se crea otra, para que cada asistencia conserve el suyo (#335).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'DescuentoAtraso',
        {
            motivo: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'ATRASO' },
            // Solo en ATRASO: el atraso mínimo desde el que se aplica (inclusive)
            cantidad_tiempo: DataTypes.TIME,
            // Uno de los dos: % del pago del día, o un monto fijo en Bs (CHECK en la base)
            descuento_porcentual: { type: DataTypes.INTEGER, validate: { min: 0, max: 100 } },
            descuento_monto: { type: DataTypes.DECIMAL(10, 2), validate: { min: 0 } },
            creado_por: DataTypes.INTEGER,
            quitado_por: DataTypes.INTEGER
        },
        {
            tableName: 'descuento_atraso',
            paranoid: true
        }
    );
};
