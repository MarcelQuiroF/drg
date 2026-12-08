'use strict';

const { largoMaximo } = require('../utils/largoMaximo');

// Cada vez que se reabre un día cerrado (#35, RF-56): quién, cuándo y por qué, y el cierre que se
// deshizo con su resumen. La jornada vuelve a abierta en su misma fila (migración 20261208100000).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'JornadaReapertura',
        {
            jornada_id: { type: DataTypes.INTEGER, allowNull: false },
            // Quien firmó con su CI y su contraseña (no el dueño de la sesión)
            reabierta_por: { type: DataTypes.INTEGER, allowNull: false },
            reabierta_en: { type: DataTypes.DATE, allowNull: false },
            // Obligatorio: la base lo exige con el CHECK jornada_reapertura_motivo
            motivo: { type: DataTypes.STRING(255), allowNull: false, validate: { ...largoMaximo(255, 'El motivo') } },
            // El cierre que se deshizo
            cierre_anterior_por: { type: DataTypes.INTEGER, allowNull: false },
            cierre_anterior_en: { type: DataTypes.DATE, allowNull: false },
            // El resumen congelado de ese cierre (al volver a cerrar se recalcula el de la jornada)
            resumen_anterior: { type: DataTypes.JSONB, allowNull: true }
        },
        {
            tableName: 'jornada_reapertura'
        }
    );
};
