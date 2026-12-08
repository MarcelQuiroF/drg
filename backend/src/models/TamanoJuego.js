'use strict';

// Tamaño de juego (#37, RF-57, ADR-007): el precio del préstamo de un juego sale de su tamaño, y el
// color es el de la etiqueta que tiene el juego en el local. Sin borrado lógico: se desactiva.
// El modelo valida lo mismo que los CHECK de la base, para responder 400 y no 500 (lección de #28).

const COLOR_HEX = /^#[0-9A-Fa-f]{6}$/;

// Hasta 2 decimales: la base guarda 2 y redondearía sin avisar (como en el cobro, #36)
function conHastaDosDecimales(valor) {
    const n = Number(valor);
    if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) {
        throw new Error('El precio puede tener como máximo 2 decimales.');
    }
}

module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'TamanoJuego',
        {
            nombre: {
                type: DataTypes.STRING(50),
                allowNull: false,
                // Sin espacios sobrantes: " Mediano " y "Mediano" son el mismo tamaño
                set(valor) {
                    this.setDataValue('nombre', typeof valor === 'string' ? valor.trim() : valor);
                },
                validate: {
                    notNull: { msg: 'El nombre del tamaño es obligatorio.' },
                    len: { args: [1, 50], msg: 'El nombre del tamaño tiene que tener de 1 a 50 caracteres.' }
                }
            },
            precio: {
                type: DataTypes.DECIMAL(10, 2),
                allowNull: false,
                validate: {
                    notNull: { msg: 'El precio del tamaño es obligatorio.' },
                    isDecimal: { msg: 'El precio tiene que ser un número.' },
                    min: { args: [0], msg: 'El precio no puede ser negativo.' },
                    conHastaDosDecimales
                }
            },
            color: {
                type: DataTypes.STRING(7),
                allowNull: false,
                validate: {
                    notNull: { msg: 'El color de la etiqueta es obligatorio.' },
                    is: { args: COLOR_HEX, msg: 'El color tiene que tener el formato #RRGGBB (por ejemplo #1E88E5).' }
                }
            },
            activo: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: true,
                validate: { isIn: { args: [[true, false]], msg: 'activo tiene que ser true o false.' } }
            }
        },
        {
            tableName: 'tamano_juego'
        }
    );
};
