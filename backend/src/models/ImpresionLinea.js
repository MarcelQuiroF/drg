'use strict';

// Cuántas unidades de una línea de la orden (contenedor_producto) entraron en una impresión o en un
// desmarcado (#293, RF-15). Las asociaciones están en Impresion.js.
module.exports = (sequelize, DataTypes) =>
    sequelize.define(
        'ImpresionLinea',
        {
            impresion_id: { type: DataTypes.INTEGER, allowNull: false },
            contenedor_producto_id: { type: DataTypes.INTEGER, allowNull: false },
            cantidad: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } }
        },
        {
            tableName: 'impresion_linea',
            timestamps: false
        }
    );
