'use strict';

// Órdenes de un día para el administrador (#46, RF-13): quién abrió cada una y quién registró cada cobro.
// Solo lee; el total es el que guardó la orden y los montos, los pagos registrados.
const { Orden, Mesa, Empleado, Cobro, ContenedorTransaccion } = require('../models');
const { Op } = require('sequelize');
const { fechaLocal, inicioDelDia, finDelDia } = require('../utils/fechas');
const { aCentavos, aBs } = require('../utils/dinero');
const { filtrosDelPedido } = require('./descuentoService');
const { errorConEstado } = require('../utils/orderUtils');
const { etiquetarMesas } = require('./etiquetaMesaService');

const mesa = () => ({ model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false });
const pagos = () => ({ model: ContenedorTransaccion, as: 'pagos', attributes: ['id', 'tipo', 'cantidad'] });

// paranoid: false, el historial sigue nombrando a quien ya no trabaja en el local
const empleado = (as) => ({ model: Empleado, as, attributes: ['id', 'nombre'], paranoid: false });
const persona = (e) => (e ? { id: e.id, nombre: e.nombre } : null);

function cobroComoJSON(cobro) {
    const pagos = cobro.pagos.map((p) => ({ tipo: p.tipo, centavos: aCentavos(p.cantidad) }));
    return {
        id: cobro.id,
        fecha: cobro.fecha,
        monto: aBs(pagos.reduce((suma, p) => suma + p.centavos, 0)),
        pagos: pagos.map((p) => ({ tipo: p.tipo, monto: aBs(p.centavos) })),
        // NULL en los cobros de antes de #36
        registrado_por: persona(cobro.registrador)
    };
}

function estadoDe(orden) {
    if (orden.finalizado) return 'COBRADA';
    return orden.Cobros.length > 0 ? 'PARCIAL' : 'ABIERTA';
}

/**
 * GET /reportes/ordenes?fecha=AAAA-MM-DD (hoy, si falta). Las órdenes que se ABRIERON ese día de Bolivia,
 * de la más nueva a la más vieja, aunque se hayan cobrado otro día. Las borradas y los cobros anulados no
 * salen (Orden y Cobro tienen borrado lógico).
 */
async function ordenesDelDia({ fecha } = {}) {
    const dia = fecha || fechaLocal();
    const inicio = inicioValido(dia);
    const ordenes = await Orden.findAll({
        attributes: ['id', 'total', 'finalizado', 'cobrada_en', 'createdAt'],
        where: { createdAt: { [Op.between]: [inicio, finDelDia(dia)] } },
        include: [
            mesa(),
            empleado('abridor'),
            {
                model: Cobro,
                attributes: ['id', 'fecha'],
                include: [pagos(), empleado('registrador')]
            }
        ],
        order: [
            ['createdAt', 'DESC'],
            ['id', 'DESC'],
            [Cobro, 'fecha', 'ASC'],
            [Cobro, 'id', 'ASC'],
            [Cobro, { model: ContenedorTransaccion, as: 'pagos' }, 'id', 'ASC']
        ]
    });
    await etiquetarMesas(ordenes.map((orden) => orden.Mesa));
    return {
        fecha: dia,
        ordenes: ordenes.map((orden) => ({
            id: orden.id,
            mesa: orden.Mesa,
            abierta_en: orden.createdAt,
            // NULL en las órdenes de antes de #46
            abierta_por: persona(orden.abridor),
            estado: estadoDe(orden),
            total: Number(orden.total),
            cobrada_en: orden.cobrada_en,
            cobros: orden.Cobros.map(cobroComoJSON)
        }))
    };
}

function inicioValido(dia) {
    const inicio = inicioDelDia(dia);
    if (Number.isNaN(inicio.getTime()) || fechaLocal(inicio) !== dia) {
        throw errorConEstado(400, `Fecha inválida: "${dia}". Ese día no existe.`);
    }
    return inicio;
}

async function empleadosDeOperaciones() {
    const empleados = await Empleado.findAll({
        attributes: ['id', 'nombre', 'deletedAt'],
        paranoid: false,
        order: [
            ['nombre', 'ASC'],
            ['id', 'ASC']
        ]
    });
    return empleados.map((e) => ({ ...persona(e), baja: Boolean(e.deletedAt) }));
}

async function operacionesPorEmpleado({ empleado_id: id, desde, hasta }) {
    if (typeof id !== 'string' || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1)
        throw errorConEstado(400, 'empleado_id debe ser un entero positivo.');
    if (desde === undefined && hasta === undefined) {
        desde = fechaLocal();
        hasta = desde;
    }
    if (!desde || !hasta) throw errorConEstado(400, 'Indica desde y hasta.');
    inicioValido(desde);
    inicioValido(hasta);
    const { empleado_id: empleadoId, createdAt: rango } = filtrosDelPedido({ empleado_id: id, desde, hasta });
    if (!(await Empleado.findByPk(empleadoId, { attributes: ['id'], paranoid: false })))
        throw errorConEstado(404, 'Empleado no encontrado.');

    const abiertas = await Orden.findAll({
        attributes: ['id', 'createdAt', 'finalizado', 'total'],
        where: { abierta_por: empleadoId, createdAt: rango },
        include: [mesa(), { model: Cobro, attributes: ['id'] }],
        order: [
            ['createdAt', 'DESC'],
            ['id', 'DESC']
        ]
    });
    // El INNER JOIN excluye también los cobros de órdenes borradas.
    const registrados = await Cobro.findAll({
        attributes: ['id', 'orden_id', 'fecha'],
        where: { registrado_por: empleadoId, fecha: rango },
        include: [{ model: Orden, required: true, attributes: ['id'], include: [mesa()] }, pagos()],
        order: [
            ['fecha', 'DESC'],
            ['id', 'DESC'],
            [{ model: ContenedorTransaccion, as: 'pagos' }, 'id', 'ASC']
        ]
    });
    await etiquetarMesas([...abiertas.map((o) => o.Mesa), ...registrados.map((c) => c.Orden.Mesa)]);
    let efectivo = 0;
    let qr = 0;
    const cobros = registrados.map((c) => {
        const cobro = cobroComoJSON(c);
        for (const pago of cobro.pagos) {
            if (pago.tipo.toUpperCase() === 'EFECTIVO') efectivo += aCentavos(pago.monto);
            else qr += aCentavos(pago.monto);
        }
        const { id: cobroId, fecha, monto, pagos: lineas } = cobro;
        return { id: cobroId, orden_id: c.orden_id, mesa: c.Orden.Mesa, fecha, monto, pagos: lineas };
    });
    return {
        desde,
        hasta,
        empleado_id: empleadoId,
        ordenes: abiertas.map((o) => ({
            id: o.id,
            mesa: o.Mesa,
            abierta_en: o.createdAt,
            estado: estadoDe(o),
            total: Number(o.total)
        })),
        cobros,
        totales: {
            ordenes_abiertas: abiertas.length,
            ordenes_cobradas: new Set(cobros.map((c) => c.orden_id)).size,
            cobros: cobros.length,
            efectivo: aBs(efectivo),
            qr: aBs(qr),
            total: aBs(efectivo + qr)
        }
    };
}

module.exports = { ordenesDelDia, empleadosDeOperaciones, operacionesPorEmpleado };
