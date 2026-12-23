'use strict';
const { anotarCambioDeCantidad } = require('../utils/cambioDeCantidad');

module.exports = (sequelize, DataTypes) => {
    const ContenedorProducto = sequelize.define(
        'ContenedorProducto',
        {
            cantidad: { type: DataTypes.INTEGER, validate: { min: 1 } },
            // Cuándo cambió la cantidad por última vez; NULL si no cambió. La escribe el hook (#322)
            cantidad_cambiada_en: { type: DataTypes.DATE, allowNull: true },

            cantidad_recibido: { type: DataTypes.INTEGER, defaultValue: 0, validate: { min: 0 } },
            cantidad_preparando: { type: DataTypes.INTEGER, defaultValue: 0, validate: { min: 0 } },
            cantidad_terminado: { type: DataTypes.INTEGER, defaultValue: 0, validate: { min: 0 } },
            cantidad_enviado: { type: DataTypes.INTEGER, defaultValue: 0, validate: { min: 0 } },

            comentario: DataTypes.STRING,
            // Precio cobrado por unidad, fijado al agregar el ítem (#22, ADR-007)
            precio_unitario: {
                type: DataTypes.DECIMAL(10, 2),
                allowNull: false,
                validate: { min: { args: [0], msg: 'El precio unitario no puede ser negativo' } }
            },

            orden_id: { type: DataTypes.INTEGER, allowNull: false },
            producto_id: { type: DataTypes.INTEGER, allowNull: false },
            // De qué pedido por lote salió la línea (#202). NULL en las líneas de la web (POS)
            pedido_id: { type: DataTypes.INTEGER, allowNull: true }
        },
        {
            tableName: 'contenedor_producto',
            paranoid: true,
            hooks: { beforeUpdate: anotarCambioDeCantidad }
        }
    );
    return ContenedorProducto;
};
