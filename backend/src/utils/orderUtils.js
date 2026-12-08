const { Orden, ContenedorProducto, ContenedorJuego, Descuento, Cobro, sequelize } = require('../models');
const { QueryTypes } = require('sequelize');
const { aCentavos, textoBs } = require('./dinero');

function errorConEstado(status, mensaje) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

// Bloquea la fila de la orden (SELECT … FOR UPDATE) hasta que termine la transacción. Toda
// operación que cambia una orden o sus ítems (agregar, cambiar o borrar ítems, descuentos,
// comandas, cobro) lo llama ANTES de leer nada más: así esas operaciones sobre la misma orden
// quedan en fila, una detrás de otra, y cada una ve lo que confirmó la anterior. Sin el bloqueo,
// con READ COMMITTED, dos pedidos simultáneos leían la misma cantidad o calculaban el total sin
// las líneas del otro, y se perdían unidades y cobros (#124). Mismo patrón que la mesa en #45.
//
// Orden de los bloqueos: siempre primero la orden y después sus ítems. Con un orden fijo, dos
// operaciones no pueden quedar esperándose una a la otra (deadlock).
//
// Si `abierta` es true, una orden ya cobrada responde 409. Las demás consultas de la operación
// tienen que usar la misma transacción: si pidieran otra conexión al pool mientras esperan el
// bloqueo, con varios pedidos en fila el pool se agota (lección de #45).
async function bloquearOrden(ordenId, transaction, { abierta = true } = {}) {
    const orden = await Orden.findByPk(ordenId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!orden) throw errorConEstado(404, 'La orden no existe.');
    if (abierta && orden.finalizado) throw errorConEstado(409, 'La orden ya está cobrada y no se puede modificar.');
    return orden;
}

// Recalcula el total con el precio guardado en cada ítem (precio_unitario), no con el precio
// actual del catálogo: así borrar un producto o cambiarle el precio no cambia lo que se cobra
// en una orden ya abierta (#22, ADR-007).
// Se llama siempre después de bloquearOrden, dentro de la misma transacción.
async function actualizarTotalOrden(ordenId, transaction) {
    const orden = await Orden.findByPk(ordenId, {
        include: [{ model: ContenedorProducto }, { model: ContenedorJuego }, { model: Descuento }],
        transaction
    });

    if (!orden) return 0;

    const sumarItems = (items) =>
        (items || []).reduce((sum, item) => sum + parseFloat(item.precio_unitario) * (item.cantidad || 0), 0);

    const subtotal = sumarItems(orden.ContenedorProductos) + sumarItems(orden.ContenedorJuegos);

    let totalDescuento = 0;
    const descuentos = orden.Descuentos || [];

    for (const d of descuentos) {
        const monto = parseFloat(d.monto || 0);
        const porcentaje = parseFloat(d.porcentaje || 0);

        if (monto > 0) {
            totalDescuento += monto;
        } else if (porcentaje > 0) {
            totalDescuento += (subtotal * porcentaje) / 100;
        }
    }

    let finalTotal = subtotal - totalDescuento;
    if (finalTotal < 0) finalTotal = 0;

    // #36: lo pagado nunca supera el total. Con pagos parciales, un descuento o quitar ítems podían
    // dejar la orden con más dinero recibido que su total. Se comprueba aquí, en un solo lugar,
    // porque todas las operaciones que cambian el total terminan llamando a esta función (con la
    // orden bloqueada): si el total nuevo queda por debajo de lo pagado, 409 y la transacción se
    // deshace entera.
    const pagado = await pagadoDeOrden(ordenId, transaction);
    if (aCentavos(finalTotal) < pagado) {
        const error = errorConEstado(
            409,
            `El total quedaría en ${textoBs(aCentavos(finalTotal))} y ya se cobraron ${textoBs(pagado)}: ` +
                'anule un cobro primero.'
        );
        error.datos = { codigo: 'PAGADO_SUPERA_TOTAL', total: aCentavos(finalTotal) / 100, pagado: pagado / 100 };
        throw error;
    }

    await orden.update({ total: finalTotal }, { transaction });

    return finalTotal;
}

// Centavos pagados de la orden: las líneas de sus cobros activos (#36). Con la orden bloqueada.
async function pagadoDeOrden(ordenId, transaction) {
    const [{ pagado }] = await sequelize.query(
        `SELECT COALESCE(SUM(t.cantidad), 0) AS pagado
         FROM contenedor_transaccion t
         JOIN cobro c ON c.id = t.cobro_id AND c."deletedAt" IS NULL
         WHERE c.orden_id = :ordenId AND t."deletedAt" IS NULL`,
        { replacements: { ordenId }, type: QueryTypes.SELECT, transaction }
    );
    return aCentavos(pagado);
}

// #36: una unidad pagada en la cuenta por ítems ya es de alguien. No se puede bajar una línea por
// debajo de sus unidades pagadas ni quitarla: el cobro apuntaría a algo que no existe (409).
async function comprobarUnidadesPagadas(linea, nuevaCantidad, transaction) {
    const columna = linea instanceof ContenedorProducto ? 'contenedor_producto_id' : 'contenedor_juego_id';
    const [{ pagadas }] = await sequelize.query(
        `SELECT COALESCE(SUM(i.cantidad), 0) AS pagadas
         FROM cobro_item i JOIN cobro c ON c.id = i.cobro_id AND c."deletedAt" IS NULL
         WHERE i.${columna} = :id`,
        { replacements: { id: linea.id }, type: QueryTypes.SELECT, transaction }
    );
    if (nuevaCantidad < Number(pagadas)) {
        const error = errorConEstado(
            409,
            `Ya se cobraron ${pagadas} unidad(es) de este ítem: anule ese cobro antes de quitarlas.`
        );
        error.datos = { codigo: 'ITEM_PAGADO', pagadas: Number(pagadas) };
        throw error;
    }
}

// Cobros activos de la orden (#36)
const contarCobros = (ordenId, transaction) => Cobro.count({ where: { orden_id: ordenId }, transaction });

module.exports = {
    errorConEstado,
    pagadoDeOrden,
    comprobarUnidadesPagadas,
    contarCobros,
    bloquearOrden,
    actualizarTotalOrden
};
