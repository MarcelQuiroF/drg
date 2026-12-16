'use strict';

// Valores que el local ajusta sin tocar el código (#230, ADR-014). Qué claves hay, de qué tipo son,
// sus límites y qué permiso las cambia está en config/configuracion.js; se leen y se escriben solo con
// services/configuracionService.js, que convierte el texto al tipo y anota cada cambio en el historial.
module.exports = (sequelize, DataTypes) => {
    const Configuracion = sequelize.define(
        'Configuracion',
        {
            clave: {
                type: DataTypes.STRING,
                allowNull: false,
                unique: true,
                comment: 'Ej: ventana_llegada, minutos_tolerancia, modo_cobro_juegos, precio_entrada'
            },
            // ENTERO, DINERO u OPCION. La base revisa que el valor tenga la forma de su tipo (CHECK).
            tipo: {
                type: DataTypes.STRING(10),
                allowNull: false,
                defaultValue: 'ENTERO'
            },
            // Siempre texto: '30', '10.00', 'TAMANO'. configuracionService.leer lo convierte.
            valor: {
                type: DataTypes.TEXT,
                allowNull: false
            },
            descripcion: {
                type: DataTypes.STRING,
                allowNull: true,
                comment: 'Explicación de para qué sirve este ajuste'
            }
        },
        {
            tableName: 'configuracion',
            timestamps: true,
            paranoid: false
        }
    );

    return Configuracion;
};
