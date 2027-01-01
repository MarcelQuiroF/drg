'use strict';

// Fuente única de los números de dinero (#31): las órdenes COBRADAS y sus pagos. La usan el
// dashboard (controllers/reportesController.js) y el resumen del cierre del día (#34), para que
// los dos cuenten siempre lo mismo.
const {
    ContenedorTransaccion,
    ContenedorProducto,
    ContenedorJuego,
    OrdenDescuento,
    Orden,
    sequelize
} = require('../models');
const { Op, QueryTypes } = require('sequelize');

const redondear = (n) => Math.round(n * 100) / 100;

// Órdenes cobradas en el rango [fechaInicio, fechaFin], con la fecha de su cobro. Sin rango, todas.
// Una orden cuenta el momento en que quedó cobrada (orden.cobrada_en, #36), no el de su apertura.
// Antes se usaba la fecha de su último pago: una orden de total 0 (descuento del 100 %) se cierra
// sin pagos y no aparecía ni en el dashboard ni en el resumen del día.
// `suma_orden` es false en una cuenta de total 0: no se cuenta como orden (RF-21, #345). La fila se
// devuelve igual porque su descuento y lo que se consumió sí cuentan. Decide el total, no lo pagado:
// una cuenta de 0.40 cerrada sin pago por la tolerancia (RN-07) es una orden. La regla está aquí, y no
// en cada reporte, para que el cierre y el dashboard no puedan dar números distintos.
async function ordenesCobradas(fechaInicio, fechaFin, { transaction } = {}) {
    const filtro = fechaInicio ? 'AND o.cobrada_en BETWEEN :fechaInicio AND :fechaFin' : '';
    return sequelize.query(
        `SELECT o.id AS orden_id, o.cobrada_en AS fecha_cobro, o.total > 0 AS suma_orden
         FROM orden o
         WHERE o.finalizado AND o."deletedAt" IS NULL
         ${filtro}`,
        { type: QueryTypes.SELECT, replacements: { fechaInicio, fechaFin }, transaction }
    );
}

// Resumen del cierre del día (#34; contenido de prueba de la issue hasta que el dueño responda P-09):
// total cobrado, por método de pago, número de órdenes y descuentos de las órdenes cobradas en el
// rango. Desde #36 los descuentos en Bs son lo que valían los ítems menos el TOTAL de las órdenes
// (así un descuento mayor al subtotal cuenta solo lo que de verdad se descontó), y `redondeo` es el
// total menos lo cobrado: lo que se aceptó por la tolerancia de 0.50 (RN-07). Así
// valor de los ítems = cobrado + descuentos + redondeo. Antes los descuentos eran "ítems − cobrado"
// y una orden de 61 cobrada con 60.60 sumaba 0.40 como descuento.
// Una cuenta de total 0 no suma en `ordenes` (RF-21, #345), pero su descuento sí se suma: sin él, la
// igualdad de arriba no se cumpliría.
async function resumenDeCobros(fechaInicio, fechaFin, { transaction } = {}) {
    const cobradas = await ordenesCobradas(fechaInicio, fechaFin, { transaction });
    const ids = cobradas.map((c) => c.orden_id);
    const deLasCobradas = { where: { orden_id: { [Op.in]: ids } }, transaction };

    // Una detrás de otra: el cierre las hace dentro de su transacción, que es una sola conexión (#498)
    const pagos = await ContenedorTransaccion.findAll({ attributes: ['cantidad', 'tipo'], ...deLasCobradas });
    const productos = await ContenedorProducto.findAll({
        attributes: ['cantidad', 'precio_unitario'],
        ...deLasCobradas
    });
    const juegos = await ContenedorJuego.findAll({ attributes: ['cantidad', 'precio_unitario'], ...deLasCobradas });
    const descuentos = await OrdenDescuento.count(deLasCobradas);
    const ordenes = await Orden.findAll({ attributes: ['total'], where: { id: { [Op.in]: ids } }, transaction });

    let ingresos = 0;
    let efectivo = 0;
    let qr = 0;
    for (const p of pagos) {
        const monto = parseFloat(p.cantidad);
        ingresos += monto;
        if (String(p.tipo).toUpperCase() === 'EFECTIVO') efectivo += monto;
        else qr += monto;
    }
    const bruto = [...productos, ...juegos].reduce((s, i) => s + parseFloat(i.precio_unitario) * i.cantidad, 0);
    const totales = ordenes.reduce((s, o) => s + parseFloat(o.total), 0);

    return {
        ordenes: cobradas.filter((c) => c.suma_orden).length,
        ingresos: redondear(ingresos),
        efectivo: redondear(efectivo),
        qr: redondear(qr),
        descuentos: { cantidad: descuentos, monto: redondear(Math.max(0, bruto - totales)) },
        redondeo: redondear(Math.max(0, totales - ingresos))
    };
}

module.exports = { ordenesCobradas, resumenDeCobros };
