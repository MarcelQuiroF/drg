'use strict';

// Unidades de una línea de la orden (un producto o un juego, nunca los dos: CHECK cobro_item_un_item)
// que cubrió un cobro en la cuenta por ítems (#36). Sin borrado lógico: al anular el cobro, sus filas
// quedan como historial y dejan de contar porque las consultas filtran por cobros activos.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'CobroItem',
        {
            cobro_id: { type: DataTypes.INTEGER, allowNull: false },
            contenedor_producto_id: { type: DataTypes.INTEGER, allowNull: true },
            contenedor_juego_id: { type: DataTypes.INTEGER, allowNull: true },
            cantidad: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } }
        },
        {
            tableName: 'cobro_item'
        }
    );
};
