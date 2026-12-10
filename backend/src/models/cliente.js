'use strict';
const { largoMaximo } = require('../utils/largoMaximo');

module.exports = (sequelize, DataTypes) => {
    const Cliente = sequelize.define(
        'Cliente',
        {
            // Opcional desde #164: la caja crea clientes solo con su número al asignar Dragomonedas.
            // POST /clientes (reservas) lo sigue exigiendo en el controlador.
            nombre: {
                type: DataTypes.STRING(100),
                allowNull: true,
                validate: { notEmpty: true, ...largoMaximo(100, 'El nombre') }
            },
            ci: {
                type: DataTypes.STRING(20),
                allowNull: true,
                validate: {
                    customLen(value) {
                        if (value && value.trim().length > 0) {
                            if (value.length < 5 || value.length > 20) {
                                throw new Error('El CI debe tener entre 5 y 20 caracteres');
                            }
                        }
                    }
                }
            },
            // varchar(20) en la base: un teléfono más largo daba 500 (#28)
            // Normalizado desde #164 (solo dígitos, sin el 591: utils/telefono.js) y único entre los clientes
            // vigentes (índice cliente_telefono_unico). Lo normaliza clienteService antes de guardar.
            telefono: { type: DataTypes.STRING(20), validate: { ...largoMaximo(20, 'El teléfono') } },
            // Saldo de Dragomonedas (#164). Lo escribe SOLO puntosService, junto con su movimiento:
            // clienteService no lo deja cambiar por PUT /clientes. CHECK puntos >= 0 en la base.
            puntos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
        },
        {
            tableName: 'cliente',
            paranoid: true
        }
    );
    return Cliente;
};
