'use strict';
module.exports = (sequelize, DataTypes) => {
    const Orden = sequelize.define(
        'Orden',
        {
            total: {
                type: DataTypes.DECIMAL(10, 2),
                defaultValue: 0,
                validate: { min: 0 }
            },
            // La base tenía DEFAULT true hasta la migración 20261125160000 (#28)
            finalizado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            // Momento en que quedó cobrada, con o sin pagos (#36). La base exige que vaya junto con
            // finalizado (CHECK orden_cobrada_con_fecha). El dashboard y el cierre del día la usan.
            cobrada_en: { type: DataTypes.DATE, allowNull: true },
            mesa_id: DataTypes.INTEGER,
            notas: {
                type: DataTypes.TEXT,
                allowNull: true
            }
        },
        {
            tableName: 'orden',
            paranoid: true
        }
    );
    return Orden;
};
