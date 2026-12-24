'use strict';

// Órdenes de un día para el administrador (#46, RF-13): quién abrió cada una y quién registró cada cobro.
// Solo lee; el total es el que guardó la orden y los montos, los pagos registrados.
const { Orden, Mesa, Empleado, Cobro, ContenedorTransaccion } = require('../models');
const { Op } = require('sequelize');
const { fechaLocal, inicioDelDia, finDelDia } = require('../utils/fechas');
const { aCentavos, aBs } = require('../utils/dinero');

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
    const inicio = inicioDelDia(dia);
    if (Number.isNaN(inicio.getTime()) || fechaLocal(inicio) !== dia) {
        const error = new Error(`Fecha inválida: "${dia}". Ese día no existe.`);
        error.status = 400;
        throw error;
    }
    const ordenes = await Orden.findAll({
        attributes: ['id', 'total', 'finalizado', 'cobrada_en', 'createdAt'],
        where: { createdAt: { [Op.between]: [inicio, finDelDia(dia)] } },
        include: [
            { model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false },
            empleado('abridor'),
            {
                model: Cobro,
                attributes: ['id', 'fecha'],
                include: [
                    { model: ContenedorTransaccion, as: 'pagos', attributes: ['id', 'tipo', 'cantidad'] },
                    empleado('registrador')
                ]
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

module.exports = { ordenesDelDia };
