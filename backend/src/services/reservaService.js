const { Reserva, Cliente, Mesa, Piso, sequelize } = require('../models');
const configuracionService = require('./configuracionService');
const mesaService = require('./mesaService');
const { Op } = require('sequelize');
const httpCodes = require('../utils/httpCodes');
const { errorConEstado } = require('../utils/orderUtils');

// #289: crear una reserva, o moverla a otra mesa, bloquea la mesa (FOR UPDATE) dentro de la transacción,
// igual que desactivarla (#48). Así las dos operaciones van una detrás de la otra: si la mesa se desactiva
// primero, la reserva ve la mesa apagada y responde 409; si la reserva va primero, quien desactiva ya la
// ve pendiente. Como cambiar el horario también bloquea la mesa, dos reservas a la misma hora en la misma
// mesa tampoco se cuelan a la vez: la segunda espera y encuentra el cruce.
// Orden de bloqueo: mesa y después su piso (FOR SHARE), como en mesaService.
async function bloquearMesa(mesaId, t) {
    const mesa = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!mesa) throw new Error('Mesa no encontrada.');
    return mesa;
}

// Para cambiar o cancelar una reserva (#157): bloquea su mesa y, si se muda, también la de destino, y después la
// reserva. Las mesas van de menor a mayor id (dos reservas que se cruzan de mesa a la vez no se traban) y antes que
// la reserva, el mismo orden que usa abrir una orden (registrarLlegadaAutomatica). Para saber qué mesa bloquear
// hay que leer la reserva antes; si mientras se esperaba el bloqueo otra persona la mudó, las mesas bloqueadas ya
// no son las suyas: 409 y se reintenta.
// Devuelve null si la reserva no existe. `mesas` incluye las borradas (deletedAt): una reserva vieja se puede
// cancelar igual.
async function bloquearReserva(id, mesaDestinoId, t) {
    const previa = await Reserva.findByPk(id, { attributes: ['mesa_id'], transaction: t });
    if (!previa) return null;

    const ids = new Set([previa.mesa_id, Number(mesaDestinoId ?? previa.mesa_id)]);
    const mesas = {};
    for (const mesaId of [...ids].sort((a, b) => a - b)) {
        mesas[mesaId] = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE, paranoid: false });
    }

    const reserva = await Reserva.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!reserva) return null;
    if (reserva.mesa_id !== previa.mesa_id) {
        throw conflicto(
            'Otra persona acaba de cambiar la mesa de esta reserva: vuelve a intentarlo.',
            'RESERVA_CAMBIO'
        );
    }
    return { reserva, mesas };
}

// RF-03 y RN-09: una mesa desactivada, o de un piso desactivado, no se reserva (no aparece en el mapa
// y no se le puede abrir la orden cuando llegue el cliente).
async function revisarQueSePuedaReservar(mesa, t) {
    if (!mesa.activo) {
        throw conflicto(`La mesa ${mesa.nombre} está desactivada: elige otra mesa.`, 'MESA_DESACTIVADA');
    }
    const piso = await Piso.findByPk(mesa.piso_id, { transaction: t, lock: t.LOCK.SHARE });
    if (!piso || !piso.activo) {
        const cual = piso ? `El piso ${piso.nombre}` : 'El piso de la mesa';
        throw conflicto(`${cual} está desactivado: elige una mesa de otro piso.`, 'PISO_DESACTIVADO');
    }
}

function conflicto(mensaje, codigo) {
    const error = errorConEstado(httpCodes.CONFLICT.code, mensaje);
    error.datos = { codigo };
    return error;
}

async function verificarDisponibilidad(mesaId, fechaHora, excluirReservaId, transaction) {
    const { ventana_bloqueo: bufferMinutes } = await configuracionService.leer(['ventana_bloqueo'], { transaction });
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
        },
        transaction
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
    return sequelize.transaction(async (t) => {
        const cliente = await Cliente.findByPk(datos.cliente_id, { transaction: t });
        if (!cliente) throw new Error('Cliente no encontrado.');

        const mesa = await bloquearMesa(datos.mesa_id, t);

        if (new Date(datos.hora) <= new Date()) {
            throw new Error('La reserva debe ser para una fecha futura.');
        }

        await revisarQueSePuedaReservar(mesa, t);

        const disponible = await verificarDisponibilidad(datos.mesa_id, datos.hora, null, t);
        if (!disponible) {
            throw new Error('La mesa ya está reservada en un horario cercano.');
        }

        const reserva = await Reserva.create(datos, { transaction: t });
        return { reserva, aviso: avisoDeCapacidad(reserva.cantidad_personas, mesa) };
    });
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
    return sequelize.transaction(async (t) => {
        const bloqueo = await bloquearReserva(id, datos.mesa_id, t);
        if (!bloqueo) throw new Error('Reserva no encontrada.');
        const { reserva, mesas } = bloqueo;

        const mesaAnterior = mesas[reserva.mesa_id];
        const mesaId = Number(datos.mesa_id ?? reserva.mesa_id);
        const horaNueva = new Date(datos.hora ?? reserva.hora);
        const cambiaMesa = mesaId !== Number(reserva.mesa_id);
        const cambiaHorario = cambiaMesa || horaNueva.getTime() !== reserva.hora.getTime();

        if (cambiaHorario) {
            const mesa = mesas[mesaId];
            if (!mesa || mesa.deletedAt) throw new Error('Mesa no encontrada.');
            // Solo al mover la reserva a otra mesa: cambiar la hora (o cancelar) una reserva que ya estaba
            // en una mesa desactivada (datos de antes de #289) se puede, para poder corregirla.
            if (cambiaMesa) await revisarQueSePuedaReservar(mesa, t);

            if (!(await verificarDisponibilidad(mesaId, horaNueva, reserva.id, t))) {
                const error = new Error('La mesa ya tiene una reserva en ese horario.');
                error.status = httpCodes.CONFLICT.code;
                throw error;
            }
        }

        const actualizada = await reserva.update(datos, { transaction: t });
        // #157: la reserva ya no aparta su mesa. Marcarla LLEGO no la libera: el cliente está ahí y la mesa pasa
        // a ocupada cuando se abre la orden.
        if (cambiaHorario || ['CANCELADA', 'EXPIRADA'].includes(actualizada.estado)) {
            await mesaService.liberarSiNadieLaReserva(mesaAnterior, t);
        }

        const mesa = await Mesa.findByPk(actualizada.mesa_id, { transaction: t });
        return { reserva: actualizada, aviso: avisoDeCapacidad(actualizada.cantidad_personas, mesa) };
    });
}

async function obtenerReservaPorId(id) {
    return await Reserva.findByPk(id, {
        include: [Cliente, Mesa]
    });
}

async function eliminarReserva(id) {
    return sequelize.transaction(async (t) => {
        const bloqueo = await bloquearReserva(id, null, t);
        if (!bloqueo) return null;
        const { reserva, mesas } = bloqueo;
        await reserva.update({ estado: 'CANCELADA' }, { transaction: t });
        await mesaService.liberarSiNadieLaReserva(mesas[reserva.mesa_id], t);
        return true;
    });
}

module.exports = {
    crearReserva,
    listarReservas,
    eliminarReserva,
    actualizarReserva,
    obtenerReservaPorId
};
