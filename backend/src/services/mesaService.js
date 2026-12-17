const { Mesa, Piso, Reserva } = require('../models');
const configuracionService = require('./configuracionService');
const { Op } = require('sequelize');

// Un número repetido en el mismo piso lo rechaza el índice único mesa_numero_por_piso (#274): errorHandler
// responde 409, al crear y al editar, también si dos pedidos llegan a la vez.
async function crearMesa(datos) {
    const piso = await Piso.findByPk(datos.piso_id);
    if (!piso) throw new Error('El Piso especificado no existe.');

    return await Mesa.create(datos);
}

async function listarMesas(pisoId = null, soloActivos = false) {
    await actualizarEstadosReservas();
    const ahora = new Date();

    const queryOptions = {
        where: {},
        include: [
            { model: Piso, attributes: ['nombre'] },
            {
                model: Reserva,
                where: {
                    estado: 'PENDIENTE',
                    hora: { [Op.gt]: ahora }
                },
                required: false,
                attributes: ['hora']
            }
        ],
        order: [
            ['numero', 'ASC'],
            [Reserva, 'hora', 'ASC']
        ]
    };

    if (pisoId) queryOptions.where.piso_id = pisoId;
    if (soloActivos) queryOptions.where.activo = true;

    return await Mesa.findAll(queryOptions);
}

async function actualizarMesa(id, datos) {
    const mesa = await Mesa.findByPk(id);
    if (!mesa) return null;
    return await mesa.update(datos);
}

async function actualizarEstadosReservas() {
    const ahora = new Date();

    // RN-02 y RN-12, en una sola consulta y sin valores de respaldo (#230)
    const { minutos_tolerancia: toleranciaMins, ventana_llegada: anticipacionMins } = await configuracionService.leer([
        'minutos_tolerancia',
        'ventana_llegada'
    ]);

    const limiteExpiracion = new Date(ahora.getTime() - toleranciaMins * 60 * 1000);

    const reservasVencidas = await Reserva.findAll({
        where: {
            estado: 'PENDIENTE',
            hora: { [Op.lt]: limiteExpiracion }
        }
    });

    if (reservasVencidas.length > 0) {
        const idsMesas = reservasVencidas.map((r) => r.mesa_id);
        await Reserva.update({ estado: 'EXPIRADA' }, { where: { id: { [Op.in]: reservasVencidas.map((r) => r.id) } } });
        await Mesa.update({ estado: 0 }, { where: { id: { [Op.in]: idsMesas }, estado: 3 } });
    }

    const limiteFuturo = new Date(ahora.getTime() + anticipacionMins * 60 * 1000);

    const reservasProximas = await Reserva.findAll({
        where: {
            estado: 'PENDIENTE',
            hora: { [Op.between]: [limiteExpiracion, limiteFuturo] }
        }
    });

    if (reservasProximas.length > 0) {
        const idsMesasReservar = reservasProximas.map((r) => r.mesa_id);
        await Mesa.update({ estado: 3 }, { where: { id: { [Op.in]: idsMesasReservar }, estado: 0 } });
    }
}

async function eliminarMesa(id) {
    const mesa = await Mesa.findByPk(id);
    if (!mesa) return null;
    await mesa.destroy();
    return true;
}

module.exports = {
    crearMesa,
    listarMesas,
    actualizarMesa,
    eliminarMesa
};
