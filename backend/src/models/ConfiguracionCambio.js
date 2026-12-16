'use strict';

// Historial de la configuración (#230, D4 del plan de #228): quién cambió qué valor, cuándo, y el valor
// de antes y el de después. Solo se agregan filas: no se editan ni se borran, y no tiene borrado lógico.
// Lo escribe únicamente configuracionService.escribir, en la misma transacción que el cambio.
module.exports = (sequelize, DataTypes) => {
    const ConfiguracionCambio = sequelize.define(
        'ConfiguracionCambio',
        {
            clave: { type: DataTypes.STRING, allowNull: false },
            valor_anterior: { type: DataTypes.TEXT, allowNull: false },
            valor_nuevo: { type: DataTypes.TEXT, allowNull: false },
            empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
        },
        {
            tableName: 'configuracion_cambio',
            timestamps: false,
            paranoid: false
        }
    );

    ConfiguracionCambio.associate = (db) => {
        ConfiguracionCambio.belongsTo(db.Empleado, { as: 'empleado', foreignKey: 'empleado_id' });
    };

    return ConfiguracionCambio;
};
