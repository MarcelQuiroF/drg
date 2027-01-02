'use strict';
const { largoMaximo } = require('../utils/largoMaximo');

const bcrypt = require('bcrypt');
const { randomUUID } = require('crypto');

module.exports = (sequelize, DataTypes) => {
    const Empleado = sequelize.define(
        'Empleado',
        {
            nombre: {
                type: DataTypes.STRING(100),
                allowNull: false,
                validate: { notEmpty: { msg: 'El nombre es obligatorio' }, ...largoMaximo(100, 'El nombre') }
            },
            ci: {
                type: DataTypes.STRING(20),
                allowNull: false,
                // Único por el índice empleado_ci_unico, sobre el CI normalizado (utils/ci.js, #571)
                validate: { ...largoMaximo(20, 'El CI') }
            },
            telefono: { type: DataTypes.STRING(20), validate: { ...largoMaximo(20, 'El teléfono') } },
            correo: {
                type: DataTypes.STRING(100),
                allowNull: true,
                validate: { isEmail: { msg: 'Debe ser un correo válido' }, ...largoMaximo(100, 'El correo') }
            },
            // Existía en la base desde la migración create-empleado, pero no en el modelo: la
            // dirección que llegaba se descartaba sin aviso (C3, #28)
            direccion: {
                type: DataTypes.STRING(255),
                allowNull: true,
                validate: { ...largoMaximo(255, 'La dirección') }
            },
            contrasenia: {
                type: DataTypes.STRING,
                allowNull: false
            },
            rol: {
                type: DataTypes.STRING(50),
                allowNull: false
            },
            activo: { type: DataTypes.BOOLEAN, defaultValue: true },
            // Excepción al permiso asistencia.aprobar (RF-43, ADR-017): null = lo que diga el rol
            autoriza_asistencias: { type: DataTypes.BOOLEAN, allowNull: true },
            // Identificadores de las sesiones vigentes, uno por aplicación (#191). El token lleva una copia:
            // si no coincide con la de aquí, la sesión está cerrada. No salen en ninguna respuesta de la API
            sesion_web: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
            sesion_pedidos: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 }
        },
        {
            tableName: 'empleado',
            paranoid: true,
            hooks: {
                beforeCreate: async (empleado) => {
                    if (empleado.contrasenia) {
                        const salt = await bcrypt.genSalt(10);
                        empleado.contrasenia = await bcrypt.hash(empleado.contrasenia, salt);
                    }
                },
                beforeUpdate: async (empleado) => {
                    if (empleado.changed('contrasenia')) {
                        const salt = await bcrypt.genSalt(10);
                        empleado.contrasenia = await bcrypt.hash(empleado.contrasenia, salt);
                    }
                    // Cambiar la contraseña o desactivar cierra las sesiones abiertas (#191), venga del panel
                    // o de npm run admin:crear. Un UUID nuevo y no un contador: dos cambios a la vez que lean
                    // el mismo contador escribirían el mismo número, y un token emitido en el medio valdría.
                    if (empleado.changed('contrasenia') || (empleado.changed('activo') && !empleado.activo)) {
                        empleado.sesion_web = randomUUID();
                        empleado.sesion_pedidos = randomUUID();
                    }
                }
            }
        }
    );
    return Empleado;
};
