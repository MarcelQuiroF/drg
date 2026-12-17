'use strict';
const { Op } = require('sequelize');
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Horario',
        {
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
            paranoid: true,
            // La edición se serializa por empleado. El id mayor es la última versión de cada día.
            scopes: {
                vigentes: {
                    where: {
                        [Op.and]: {
                            id: {
                                [Op.in]: sequelize.literal(
                                    '(SELECT MAX(id) FROM horario WHERE "deletedAt" IS NULL GROUP BY empleado_id, dia)'
                                )
                            }
                        }
                    }
                }
            }
        }
    );
};
