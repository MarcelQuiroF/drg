'use strict';

// Historial de impresiones de la comanda (#293, RF-15). Cada fila es una vez que alguien imprimió
// (IMPRESION) o desmarcó (DESMARCADO) unidades de una zona de la orden; sus líneas dicen cuántas de cada
// línea de la orden. `clave` es la idempotencia (UNIQUE, la genera la caja: ADR-016, decisión 6) y
// `huella` el SHA-256 de lo pedido. No se edita (por eso no tiene updatedAt).
module.exports = (sequelize, DataTypes) => {
    const Impresion = sequelize.define(
        'Impresion',
        {
            orden_id: { type: DataTypes.INTEGER, allowNull: false },
            tipo: { type: DataTypes.STRING(12), allowNull: false },
            zona: { type: DataTypes.STRING(20), allowNull: false },
            clave: { type: DataTypes.UUID, allowNull: false },
            huella: { type: DataTypes.CHAR(64), allowNull: false },
            empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            ocurrio_en: { type: DataTypes.DATE, allowNull: false }
        },
        {
            tableName: 'impresion',
            updatedAt: false
        }
    );

    // Las asociaciones van aquí y no en models/index.js para no chocar con otros PRs que agregan
    // las suyas en ese archivo (AGENTS.md, PRs en paralelo). Mismo patrón que ConfiguracionCambio.
    Impresion.associate = (db) => {
        Impresion.belongsTo(db.Orden, { foreignKey: 'orden_id' });
        Impresion.belongsTo(db.Empleado, { as: 'empleado', foreignKey: 'empleado_id' });
        Impresion.hasMany(db.ImpresionLinea, { as: 'lineas', foreignKey: 'impresion_id' });
        db.ImpresionLinea.belongsTo(Impresion, { foreignKey: 'impresion_id' });
        db.ImpresionLinea.belongsTo(db.ContenedorProducto, { foreignKey: 'contenedor_producto_id' });
    };

    return Impresion;
};
