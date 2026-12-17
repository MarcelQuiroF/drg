'use strict';
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Horario',
        {
            // En mayúsculas y sin tildes (normalizarDia, utils/atraso.js)
            dia: { type: DataTypes.STRING(20), allowNull: false },
            hora_entrada: { type: DataTypes.TIME, allowNull: false },
            hora_salida: DataTypes.TIME,

            empleado_id: {
                type: DataTypes.INTEGER,
                allowNull: false
            }
        },
        {
            tableName: 'horario',
            // Un horario reemplazado se borra de forma lógica: sus asistencias lo siguen leyendo con
            // paranoid: false y conservan la hora de entrada con que se calculó el atraso (#61, #275).
            // Un solo horario vigente por empleado y día: índice único parcial
            // horario_un_vigente_por_dia (empleado_id, dia) WHERE "deletedAt" IS NULL.
            paranoid: true
        }
    );
};
