'use strict';
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Asistencia',
        {
            fecha_hora_llegada: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },

            // La base tenía DEFAULT true hasta la migración 20261125160000 (#28)
            aprobado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

            estado: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: 'PRESENTE',
                validate: {
                    isIn: [['PRESENTE', 'FALTA', 'PERMISO']]
                }
            },

            empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            // NOT NULL en la base: una llegada siempre corresponde a un horario (T11, #28)
            horario_id: { type: DataTypes.INTEGER, allowNull: false },

            descuento_id: {
                type: DataTypes.INTEGER,
                allowNull: true
            },

            // Quién la confirmó y cuándo (#331). Nulas en las confirmadas antes de guardarlo
            aprobada_por: { type: DataTypes.INTEGER, allowNull: true },
            aprobada_en: { type: DataTypes.DATE, allowNull: true },

            // El administrador quitó el descuento (RF-44, #331). descuento_id no se borra, para poder restaurarlo
            descuento_quitado_por: { type: DataTypes.INTEGER, allowNull: true },
            descuento_quitado_en: { type: DataTypes.DATE, allowNull: true },

            // Quién la anuló (#30). Anular = borrado lógico (deletedAt) + esta columna, nunca físico
            anulada_por: { type: DataTypes.INTEGER, allowNull: true }
        },
        {
            tableName: 'asistencia',
            paranoid: true
        }
    );
};
