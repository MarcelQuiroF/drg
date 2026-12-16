const { Reserva, Cliente, Mesa } = require('../models');
const configuracionService = require('./configuracionService');
const { Op } = require('sequelize');
const httpCodes = require('../utils/httpCodes');

async function verificarDisponibilidad(mesaId, fechaHora, excluirReservaId) {
    const { ventana_bloqueo: bufferMinutes } = await configuracionService.leer(['ventana_bloqueo']);
    const bufferMs = bufferMinutes * 60 * 1000;

    const fechaInicio = new Date(fechaHora);
    const rangoInicio = new Date(fechaInicio.getTime() - bufferMs);
    const rangoFin = new Date(fechaInicio.getTime() + bufferMs);

    const conflicto = await Reserva.findOne({
        where: {
            mesa_id: mesaId,
            ...(excluirReservaId != null ? { id: { [Op.ne]: excluirReservaId } } : {}),
            estado: { [Op.in]: ['PENDIENTE', 'LLEGO'] },
            hora: {
                [Op.between]: [rangoInicio, rangoFin]
            }
        }
    });

    return !conflicto;
}

async function procesarExpiraciones() {
    // RN-02. Sin valor de respaldo (#230): antes, si faltaba la clave, se usaban 20 min en lugar de 30
    const { minutos_tolerancia: toleranciaMins } = await configuracionService.leer(['minutos_tolerancia']);

    const limiteExpiracion = new Date(new Date().getTime() - toleranciaMins * 60 * 1000);

    await Reserva.update(
        { estado: 'EXPIRADA' },
        {
            where: {
                estado: 'PENDIENTE',
                hora: { [Op.lt]: limiteExpiracion }
            }
        }
    );
}

async function crearReserva(datos) {
    const cliente = await Cliente.findByPk(datos.cliente_id);
    if (!cliente) throw new Error('Cliente no encontrado.');

    const mesa = await Mesa.findByPk(datos.mesa_id);
    if (!mesa) throw new Error('Mesa no encontrada.');

    if (new Date(datos.hora) <= new Date()) {
        throw new Error('La reserva debe ser para una fecha futura.');
    }

    const disponible = await verificarDisponibilidad(datos.mesa_id, datos.hora);
    if (!disponible) {
        throw new Error('La mesa ya está reservada en un horario cercano.');
    }

    const reserva = await Reserva.create(datos);
    return { reserva, aviso: avisoDeCapacidad(reserva.cantidad_personas, mesa) };
}

// RF-25 (#40): superar la capacidad de la mesa no se bloquea (se pueden juntar sillas; decisión de
// Marcelo, ⚠ confirmar con el dueño). Se devuelve un aviso para que la pantalla lo muestre.
function avisoDeCapacidad(personas, mesa) {
    if (personas == null || !mesa || personas <= mesa.cantidadMaxima) return null;
    return `La reserva es para ${personas} personas y la mesa ${mesa.nombre} tiene capacidad para ${mesa.cantidadMaxima}.`;
}

async function listarReservas(filtros = {}) {
    await procesarExpiraciones();

    const whereClause = {};

    if (filtros.fecha) {
        const [anio, mes, dia] = filtros.fecha.split('-');
        const inicioDia = new Date(anio, mes - 1, dia, 0, 0, 0);
        const finDia = new Date(anio, mes - 1, dia, 23, 59, 59, 999);

        whereClause.hora = { [Op.between]: [inicioDia, finDia] };
    } else {
        whereClause.estado = 'PENDIENTE';
    }

    return await Reserva.findAll({
        where: whereClause,
        include: [
            { model: Cliente, attributes: ['nombre', 'telefono'] },
            // cantidadMaxima: la lista marca las reservas con más personas que la capacidad (#40)
            { model: Mesa, attributes: ['nombre', 'numero', 'cantidadMaxima'] }
        ],
        order: [['hora', 'ASC']]
    });
}

async function actualizarReserva(id, datos) {
    const reserva = await Reserva.findByPk(id);
    if (!reserva) throw new Error('Reserva no encontrada.');

    const mesaId = Number(datos.mesa_id ?? reserva.mesa_id);
    const horaNueva = new Date(datos.hora ?? reserva.hora);
    const cambiaHorario = mesaId !== Number(reserva.mesa_id) || horaNueva.getTime() !== reserva.hora.getTime();

    if (cambiaHorario && !(await verificarDisponibilidad(mesaId, horaNueva, reserva.id))) {
        const error = new Error('La mesa ya tiene una reserva en ese horario.');
        error.status = httpCodes.CONFLICT.code;
        throw error;
    }

    const actualizada = await reserva.update(datos);
    const mesa = await Mesa.findByPk(actualizada.mesa_id);
    return { reserva: actualizada, aviso: avisoDeCapacidad(actualizada.cantidad_personas, mesa) };
}

async function obtenerReservaPorId(id) {
    return await Reserva.findByPk(id, {
        include: [Cliente, Mesa]
    });
}

async function eliminarReserva(id) {
    const reserva = await Reserva.findByPk(id);
    if (!reserva) return null;
    await reserva.update({ estado: 'CANCELADA' });
    return true;
}

module.exports = {
    crearReserva,
    listarReservas,
    eliminarReserva,
    actualizarReserva,
    obtenerReservaPorId
};
