'use strict';
const { largoMaximo } = require('../utils/largoMaximo');
const { TIPOS_CATEGORIA, normalizarConstante } = require('../config/catalogo');

module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'Categoria',
        {
            nombre: { type: DataTypes.STRING(100), allowNull: false, validate: { ...largoMaximo(100, 'El nombre') } },
            // De juegos (géneros) o de productos (menú), #216. Un juego solo lleva categorías JUEGO y un
            // producto solo PRODUCTO (lo validan sus servicios). La base tiene el CHECK categoria_tipo_valido.
            tipo: {
                type: DataTypes.STRING(10),
                allowNull: false,
                set(valor) {
                    this.setDataValue('tipo', normalizarConstante(valor));
                },
                validate: {
                    notNull: { msg: `El tipo es obligatorio (${TIPOS_CATEGORIA.join(' o ')}).` },
                    isIn: { args: [TIPOS_CATEGORIA], msg: `El tipo tiene que ser ${TIPOS_CATEGORIA.join(' o ')}.` }
                }
            }
        },
        {
            tableName: 'categoria',
            paranoid: true
        }
    );
};
