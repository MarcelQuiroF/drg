const AppError = require('../utils/AppError');
const { Reserva, Cliente, Mesa, Piso, sequelize } = require('../models');
const { etiquetasDeMesas, etiquetarMesas } = require('./etiquetaMesaService');
const { leerVentanas, ajustarMesa } = require('./vencimientoReservasService');
const { Op } = require('sequelize');
const httpCodes = require('../utils/httpCodes');
const { esDia, inicioDelDia, finDelDia } = require('../utils/fechas');

const ESTADOS = Reserva.getAttributes().estado.values;
const MAXIMO_ID = 2_147_483_647; // INTEGER de PostgreSQL
const FORMATO_HORA = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

const invalido = (mensaje) => new AppError(httpCodes.BAD_REQUEST.code, mensaje);

// Número o texto: el formulario manda los id como texto (#50). Un entero que no es de nadie no es un dato mal
// escrito: sigue y responde 404.
function leerId(valor, campo) {
    const id = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : valor;
    if (!Number.isInteger(id) || Math.abs(id) > MAXIMO_ID) throw invalido(`${campo} de la reserva no es válido.`);
    return id;
}

// 'AAAA-MM-DDTHH:MM…': con "Z" o desfase es ese instante; sin nada, hora de Bolivia (lo que manda el formulario)
function leerHora(valor) {
    const dia = typeof valor === 'string' && FORMATO_HORA.exec(valor)?.[1];
    const hora = new Date(valor);
    if (!dia || !esDia(dia) || Number.isNaN(hora.getTime())) {
        throw invalido('La fecha y hora de la reserva no es válida. Usa el formato AAAA-MM-DDTHH:MM.');
    }
    return hora;
}

function leerEstado(valor) {
    if (!ESTADOS.includes(valor))
        throw invalido(`El estado de la reserva tiene que ser uno de: ${ESTADOS.join(', ')}.`);
    return valor;
}

// Lo único que se guarda de lo que llega (#567): antes pasaba el cuerpo entero al modelo, también `id` o `deletedAt`.
// Un campo que no viene no se toca. `cantidad_personas` la valida el modelo.
function leerDatos(cuerpo) {
    const datos = {};
    if (cuerpo.cliente_id !== undefined) datos.cliente_id = leerId(cuerpo.cliente_id, 'El cliente');
    if (cuerpo.mesa_id !== undefined) datos.mesa_id = leerId(cuerpo.mesa_id, 'La mesa');
    if (cuerpo.hora !== undefined) datos.hora = leerHora(cuerpo.hora);
    if (cuerpo.cantidad_personas !== undefined) datos.cantidad_personas = cuerpo.cantidad_personas;
    return datos;
}

// #289: crear una reserva, o moverla a otra mesa, bloquea la mesa (FOR UPDATE) dentro de la transacción,
// igual que desactivarla (#48). Así las dos operaciones van una detrás de la otra: si la mesa se desactiva
// primero, la reserva ve la mesa apagada y responde 409; si la reserva va primero, quien desactiva ya la
// ve pendiente. Como cambiar el horario también bloquea la mesa, dos reservas a la misma hora en la misma
// mesa tampoco se cuelan a la vez: la segunda espera y encuentra el cruce.
// Orden de bloqueo: mesa y después su piso (FOR SHARE), como en mesaService.
async function bloquearMesa(mesaId, t) {
    const mesa = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!mesa) throw new AppError(404, 'Mesa no encontrada.');
    return mesa;
}

// Para cambiar o cancelar una reserva (#157): bloquea su mesa y, si se muda, también la de destino, y después la
// reserva. Las mesas van de menor a mayor id (dos reservas que se cruzan de mesa a la vez no se traban) y antes que
// la reserva, el mismo orden que usa abrir una orden (registrarLlegadaConfirmada). Para saber qué mesa bloquear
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
        const etiquetaDe = await etiquetasDeMesas({ transaction: t });
        throw conflicto(`La ${etiquetaDe(mesa.id)} está desactivada: elige otra mesa.`, 'MESA_DESACTIVADA');
    }
    const piso = await Piso.findByPk(mesa.piso_id, { transaction: t, lock: t.LOCK.SHARE });
    if (!piso || !piso.activo) {
        const cual = piso ? `El piso ${piso.nombre}` : 'El piso de la mesa';
        throw conflicto(`${cual} está desactivado: elige una mesa de otro piso.`, 'PISO_DESACTIVADO');
    }
}

function conflicto(mensaje, codigo) {
    return new AppError(httpCodes.CONFLICT.code, mensaje, { codigo });
}

// RN-12: dos reservas de la misma mesa van separadas al menos `ventana_bloqueo`. Justo esa separación se acepta (a las
// 20:00 y a las 22:00, con 2 h). Una PENDIENTE que ya pasó la tolerancia no cuenta, aunque la tarea que la vence
// todavía no haya corrido (#51).
async function verificarDisponibilidad(mesaId, fechaHora, excluirReservaId, transaction) {
    const { separacionMs, vence } = await leerVentanas(transaction);
    const hora = new Date(fechaHora).getTime();

    const conflicto = await Reserva.findOne({
        where: {
            mesa_id: mesaId,
            ...(excluirReservaId != null ? { id: { [Op.ne]: excluirReservaId } } : {}),
            hora: { [Op.gt]: new Date(hora - separacionMs), [Op.lt]: new Date(hora + separacionMs) },
            [Op.or]: [{ estado: 'LLEGO' }, { estado: 'PENDIENTE', hora: { [Op.gte]: vence } }]
        },
        transaction
    });

    return !conflicto;
}

async function exigirCliente(clienteId, t) {
    const cliente = await Cliente.findByPk(clienteId, { transaction: t });
    if (!cliente) throw new AppError(404, 'Cliente no encontrado.');
}

// Una reserva nueva nace PENDIENTE: el estado no se elige al crearla
async function crearReserva(cuerpo) {
    const datos = leerDatos(cuerpo);
    return sequelize.transaction(async (t) => {
        await exigirCliente(datos.cliente_id, t);
        const mesa = await bloquearMesa(datos.mesa_id, t);

        if (datos.hora <= new Date()) {
            throw new AppError(400, 'La reserva debe ser para una fecha futura.');
        }

        await revisarQueSePuedaReservar(mesa, t);

        const disponible = await verificarDisponibilidad(datos.mesa_id, datos.hora, null, t);
        if (!disponible) {
            throw new AppError(409, 'La mesa ya está reservada en un horario cercano.');
        }

        const reserva = await Reserva.create(datos, { transaction: t });
        await ajustarMesa(mesa, t); // si es para dentro de poco, la mesa ya queda apartada
        return { reserva, aviso: await avisoDeCapacidad(reserva.cantidad_personas, mesa, t) };
    });
}

// RF-25 (#40): superar la capacidad de la mesa no se bloquea (se pueden juntar sillas; decisión de
// Marcelo, ⚠ confirmar con el dueño). Se devuelve un aviso para que la pantalla lo muestre.
async function avisoDeCapacidad(personas, mesa, transaction) {
    if (personas == null || !mesa || personas <= mesa.cantidadMaxima) return null;
    const etiquetaDe = await etiquetasDeMesas({ transaction });
    return `La reserva es para ${personas} personas y la ${etiquetaDe(mesa.id)} tiene capacidad para ${mesa.cantidadMaxima}.`;
}

async function listarReservas(filtros = {}) {
    const whereClause = {};

    if (filtros.fecha) {
        whereClause.hora = { [Op.between]: [inicioDelDia(filtros.fecha), finDelDia(filtros.fecha)] };
    } else {
        // Solo lee (#51): las vencidas no salen aunque la tarea que las pasa a EXPIRADA todavía no haya corrido
        whereClause.estado = 'PENDIENTE';
        whereClause.hora = { [Op.gte]: (await leerVentanas()).vence };
    }

    const reservas = await Reserva.findAll({
        where: whereClause,
        include: [
            // paranoid: false, la reserva sigue diciendo de quién es aunque se haya borrado al cliente (#567)
            { model: Cliente, attributes: ['nombre', 'telefono'], paranoid: false },
            // cantidadMaxima: la lista marca las reservas con más personas que la capacidad (#40)
            { model: Mesa, attributes: ['id', 'nombre', 'numero', 'cantidadMaxima'] }
        ],
        order: [['hora', 'ASC']]
    });
    await etiquetarMesas(reservas.map((r) => r.Mesa));
    return reservas;
}

async function actualizarReserva(id, cuerpo) {
    const datos = leerDatos(cuerpo);
    if (cuerpo.estado !== undefined) datos.estado = leerEstado(cuerpo.estado);
    return sequelize.transaction(async (t) => {
        const bloqueo = await bloquearReserva(id, datos.mesa_id, t);
        if (!bloqueo) throw new AppError(404, 'Reserva no encontrada.');
        const { reserva, mesas } = bloqueo;

        const mesaAnterior = mesas[reserva.mesa_id];
        const mesaId = datos.mesa_id ?? reserva.mesa_id;
        const horaNueva = datos.hora ?? reserva.hora;
        const cambiaMesa = mesaId !== reserva.mesa_id;
        const cambiaHorario = cambiaMesa || horaNueva.getTime() !== reserva.hora.getTime();
        // #567: una reserva cancelada o vencida dejó libre su horario y otra pudo tomarlo. Para volver a ocuparlo pasa
        // por las mismas revisiones que una nueva. El estado se lee con la mesa y la reserva ya bloqueadas: si otra
        // reserva se crea a la vez en esa mesa, una espera a la otra. Una LLEGO que vuelve a PENDIENTE también se
        // revisa: su mesa se pudo desactivar mientras tanto, porque eso solo mira las PENDIENTE (#48).
        const vuelveAPendiente = datos.estado === 'PENDIENTE' && reserva.estado !== 'PENDIENTE';
        const seReactiva =
            vuelveAPendiente || (datos.estado === 'LLEGO' && ['CANCELADA', 'EXPIRADA'].includes(reserva.estado));

        // El mismo cliente se puede reenviar aunque esté borrado: el formulario manda todos los campos
        if (datos.cliente_id !== undefined && datos.cliente_id !== reserva.cliente_id) {
            await exigirCliente(datos.cliente_id, t);
        }

        if (cambiaHorario || seReactiva) {
            const mesa = mesas[mesaId];
            if (!mesa || mesa.deletedAt) throw new AppError(404, 'Mesa no encontrada.');
            // Solo al mover la reserva a otra mesa o al reactivarla: cambiar la hora (o cancelar) una reserva que
            // ya estaba en una mesa desactivada (datos de antes de #289) se puede, para poder corregirla.
            if (cambiaMesa || seReactiva) await revisarQueSePuedaReservar(mesa, t);

            if (!(await verificarDisponibilidad(mesaId, horaNueva, reserva.id, t))) {
                throw new AppError(httpCodes.CONFLICT.code, 'La mesa ya tiene una reserva en ese horario.');
            }
        }

        const actualizada = await reserva.update(datos, { transaction: t });
        // #157: la reserva ya no aparta su mesa; si se mudó, puede apartar la nueva. Marcarla LLEGO no libera la
        // mesa: el cliente está ahí y pasa a ocupada cuando se abre la orden. Si vuelve a PENDIENTE, la aparta (#567).
        if (cambiaHorario || vuelveAPendiente || ['CANCELADA', 'EXPIRADA'].includes(actualizada.estado)) {
            await ajustarMesa(mesaAnterior, t);
        }
        if (cambiaMesa) await ajustarMesa(mesas[mesaId], t);

        const mesa = await Mesa.findByPk(actualizada.mesa_id, { transaction: t });
        return { reserva: actualizada, aviso: await avisoDeCapacidad(actualizada.cantidad_personas, mesa, t) };
    });
}

async function obtenerReservaPorId(id) {
    const reserva = await Reserva.findByPk(id, {
        include: [{ model: Cliente, paranoid: false }, Mesa]
    });
    await etiquetarMesas([reserva?.Mesa]);
    return reserva;
}

async function eliminarReserva(id) {
    return sequelize.transaction(async (t) => {
        const bloqueo = await bloquearReserva(id, null, t);
        if (!bloqueo) return null;
        const { reserva, mesas } = bloqueo;
        await reserva.update({ estado: 'CANCELADA' }, { transaction: t });
        await ajustarMesa(mesas[reserva.mesa_id], t);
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
