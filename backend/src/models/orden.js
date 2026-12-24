'use strict';
module.exports = (sequelize, DataTypes) => {
    const Orden = sequelize.define(
        'Orden',
        {
            total: {
                type: DataTypes.DECIMAL(10, 2),
                defaultValue: 0,
                validate: { min: 0 }
            },
            // La base tenía DEFAULT true hasta la migración 20261125160000 (#28)
            finalizado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
            // Momento en que quedó cobrada, con o sin pagos (#36). La base exige que vaya junto con
            // finalizado (CHECK orden_cobrada_con_fecha). El dashboard y el cierre del día la usan.
            cobrada_en: { type: DataTypes.DATE, allowNull: true },
            mesa_id: DataTypes.INTEGER,
            // Quién la abrió, desde la sesión (#46, RF-13); NULL en las órdenes de antes
            abierta_por: { type: DataTypes.INTEGER, allowNull: true },
            // Cómo cobra los juegos esta orden (#231, ADR-014): TAMANO (préstamos) o ENTRADA (por
            // persona). Se copia de la configuración al abrirla y no cambia si el admin la cambia (D5)
            modo_juegos: {
                type: DataTypes.STRING(10),
                allowNull: false,
                defaultValue: 'TAMANO',
                validate: { isIn: { args: [['TAMANO', 'ENTRADA']], msg: 'El modo de cobro de juegos no es válido' } }
            },
            // Precio de la entrada al abrir la orden; NULL si empezó por tamaño. La base exige que no
            // falte en modo ENTRADA (CHECK orden_entrada_con_precio)
            precio_entrada: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
            // La reserva que pasó a LLEGO al abrir esta orden (#250, D8 de #244); NULL si no vino de una
            // reserva o si la orden es de antes. Única entre las órdenes vigentes (orden_una_por_reserva)
            reserva_id: { type: DataTypes.INTEGER, allowNull: true },
            notas: {
                type: DataTypes.TEXT,
                allowNull: true
            },
            // Idempotencia (#282, ADR-016): la clave (UUID) que manda la caja y la huella (SHA-256) de lo
            // pedido. Las dos nulas si se abrió sin clave. UNIQUE orden_clave_unica
            clave: { type: DataTypes.UUID, allowNull: true },
            huella: { type: DataTypes.CHAR(64), allowNull: true }
        },
        {
            tableName: 'orden',
            paranoid: true
        }
    );
    return Orden;
};
