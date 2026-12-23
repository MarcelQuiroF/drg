'use strict';

// Jornada de trabajo (#34, RF-22): el día abierto y cerrado en el servidor. Las reglas "un solo
// día abierto a la vez" y "una jornada por fecha" están en la base (migración 20261126100000).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Jornada',
        {
            // Día de Bolivia en que se abrió ('YYYY-MM-DD', #27)
            fecha: { type: DataTypes.DATEONLY, allowNull: false },
            abierta_por: { type: DataTypes.INTEGER, allowNull: false },
            abierta_en: { type: DataTypes.DATE, allowNull: false },
            // Dinero en la caja al abrir (#65, RF-23). NULL: no se anotó (días anteriores a #65), que no es 0
            monto_inicial: { type: DataTypes.DECIMAL(10, 2), allowNull: true, validate: { min: 0 } },
            cerrada_por: { type: DataTypes.INTEGER, allowNull: true },
            cerrada_en: { type: DataTypes.DATE, allowNull: true },
            // Totales congelados al cerrar, con el arqueo en `caja` desde #65
            resumen: { type: DataTypes.JSONB, allowNull: true }
        },
        {
            tableName: 'jornada'
        }
    );
};
