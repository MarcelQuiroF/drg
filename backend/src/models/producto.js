'use strict';
const { largoMaximo } = require('../utils/largoMaximo');
const { ZONAS_PRODUCTO, normalizarZona } = require('../config/zonasProducto');
const { LARGO_DESCRIPCION } = require('../config/catalogo');

module.exports = (sequelize, DataTypes) => {
    const Producto = sequelize.define(
        'Producto',
        {
            nombre: { type: DataTypes.STRING(100), allowNull: false, validate: { ...largoMaximo(100, 'El nombre') } },
            // Lista cerrada (#32): el CRUD y la importación pasan por aquí. Se guarda normalizada
            // ('Cocina' → 'COCINA') y cualquier otro valor responde 400. La base tiene el mismo CHECK.
            zona: {
                type: DataTypes.STRING(50),
                allowNull: false,
                set(valor) {
                    this.setDataValue('zona', normalizarZona(valor));
                },
                validate: {
                    notNull: { msg: `La zona es obligatoria (${ZONAS_PRODUCTO.join(' o ')}).` },
                    isIn: {
                        args: [ZONAS_PRODUCTO],
                        msg: `La zona tiene que ser ${ZONAS_PRODUCTO.join(' o ')}.`
                    }
                }
            },
            activado: { type: DataTypes.BOOLEAN, defaultValue: true },
            precio: {
                type: DataTypes.DECIMAL(10, 2),
                allowNull: false,
                validate: {
                    // El alta, la edición y Excel pasan por este modelo (#52).
                    notNull: { msg: 'El precio es obligatorio.' },
                    precioValido(valor) {
                        const decimal = typeof valor === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(valor.trim());
                        const numero = decimal ? Number(valor) : valor;
                        if (!Number.isFinite(numero) || numero < 0 || numero > 99999999.99) {
                            throw new Error('El precio debe ser un número entre 0 y 99999999.99.');
                        }
                        // La base guarda 2 decimales y redondearía sin avisar (#584). El margen absorbe el
                        // error de coma flotante, por ejemplo el de una fórmula en la planilla de Excel.
                        if (Math.abs(numero * 100 - Math.round(numero * 100)) > 1e-5) {
                            throw new Error('El precio puede tener como máximo 2 decimales.');
                        }
                    }
                }
            },
            estado: { type: DataTypes.BOOLEAN, defaultValue: true },
            imagen: DataTypes.STRING,
            // Descripción para el menú de la landing (#216, RF-68), por ejemplo los ingredientes
            descripcion: {
                type: DataTypes.TEXT,
                allowNull: true,
                set(valor) {
                    this.setDataValue('descripcion', typeof valor === 'string' && valor.trim() === '' ? null : valor);
                },
                validate: { ...largoMaximo(LARGO_DESCRIPCION, 'La descripción') }
            }
        },
        {
            tableName: 'producto',
            paranoid: true
        }
    );
    return Producto;
};
