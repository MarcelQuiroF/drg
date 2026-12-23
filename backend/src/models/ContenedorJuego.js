'use strict';
const { anotarCambioDeCantidad } = require('../utils/cambioDeCantidad');

module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'ContenedorJuego',
        {
            hora_inicio: DataTypes.TIME,
            hora_fin: DataTypes.TIME,
            cantidad: { type: DataTypes.INTEGER, validate: { min: 1 } },
            // Cuándo cambió la cantidad por última vez; NULL si no cambió. La escribe el hook (#322)
            cantidad_cambiada_en: { type: DataTypes.DATE, allowNull: true },
            comentario: DataTypes.STRING,
            // Precio cobrado por unidad, fijado al agregar el ítem (#22, ADR-007)
            precio_unitario: {
                type: DataTypes.DECIMAL(10, 2),
                allowNull: false,
                validate: { min: { args: [0], msg: 'El precio unitario no puede ser negativo' } }
            },
            orden_id: { type: DataTypes.INTEGER, allowNull: false },
            // PRESTAMO: un juego prestado, cobrado por su tamaño (ADR-007). ENTRADA: la entrada por
            // persona, sin juego, con cantidad = personas (#231, ADR-014). La base exige que un préstamo
            // tenga juego y una entrada no (CHECK contenedor_juego_juego_segun_tipo), y una sola entrada
            // viva por orden (índice contenedor_juego_una_entrada_por_orden)
            tipo: {
                type: DataTypes.STRING(10),
                allowNull: false,
                defaultValue: 'PRESTAMO',
                validate: { isIn: { args: [['PRESTAMO', 'ENTRADA']], msg: 'El tipo de línea de juego no es válido' } }
            },
            juego_id: { type: DataTypes.INTEGER, allowNull: true },
            // Idempotencia (#282, ADR-016): la clave (UUID) que manda la caja y la huella (SHA-256) de lo
            // pedido. Las dos nulas si se prestó sin clave. UNIQUE contenedor_juego_clave_unica
            clave: { type: DataTypes.UUID, allowNull: true },
            huella: { type: DataTypes.CHAR(64), allowNull: true }
        },
        {
            tableName: 'contenedor_juego',
            paranoid: true,
            hooks: { beforeUpdate: anotarCambioDeCantidad }
        }
    );
};
