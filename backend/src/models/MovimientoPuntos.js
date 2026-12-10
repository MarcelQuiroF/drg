'use strict';

// Una línea de una operación de Dragomonedas (#164): cuántos puntos sumó (positivo) o restó
// (negativo) a un cliente y con qué saldo quedó. Es el historial: nunca se edita ni se borra. Una
// corrección es otro movimiento de signo contrario con `revierte_a` (UNIQUE: se revierte una vez).
// `cobro_id` solo en las líneas de ASIGNACION (índice único: un número, una vez por cobro).
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'MovimientoPuntos',
        {
            operacion_id: { type: DataTypes.INTEGER, allowNull: false },
            cliente_id: { type: DataTypes.INTEGER, allowNull: false },
            puntos: { type: DataTypes.INTEGER, allowNull: false },
            saldo_resultante: { type: DataTypes.INTEGER, allowNull: false },
            cobro_id: { type: DataTypes.INTEGER, allowNull: true },
            revierte_a: { type: DataTypes.INTEGER, allowNull: true }
        },
        {
            tableName: 'movimiento_puntos',
            updatedAt: false
        }
    );
};
