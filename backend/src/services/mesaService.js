const { Mesa, Piso, Reserva, Orden, sequelize } = require('../models');
const configuracionService = require('./configuracionService');
const { errorConEstado } = require('../utils/orderUtils');
const { Op } = require('sequelize');

// RF-03 y RN-09 (#48): las mesas no se borran, se desactivan. Para que el mapa de mesas no quede con
// una mesa activa colgada de un piso apagado, una mesa activa siempre está en un piso activo:
// - desactivar una mesa: no puede tener una orden abierta ni reservas pendientes;
// - activar una mesa, crearla activa o mudarla de piso estando activa: su piso tiene que estar activo;
// - desactivar un piso (pisoService): no puede tener mesas activas.
//
// Bloqueos: la mesa (FOR UPDATE) y después su piso (FOR SHARE). Abrir o mover una orden también
// bloquea la mesa, así que no se cuela una orden entre la revisión y el cambio. Desactivar un piso
// bloquea el piso (FOR UPDATE): quien activa una mesa en ese piso espera, y al seguir ve el piso ya
// apagado; y si la mesa se activó primero, el conteo de mesas del piso ya la ve.
//
// Un número repetido en el mismo piso lo rechaza el índice único mesa_numero_por_piso (#274): errorHandler
// responde 409, al crear y al editar, también si dos pedidos llegan a la vez.
async function crearMesa(datos) {
    return sequelize.transaction(async (t) => {
        const mesa = Mesa.build(datos);
        await revisarPiso(mesa.piso_id, Boolean(mesa.activo), t);
        return mesa.save({ transaction: t });
    });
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
    return sequelize.transaction(async (t) => {
        const mesa = await Mesa.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!mesa) return null;

        const estabaActiva = Boolean(mesa.activo);
        const pisoAnterior = Number(mesa.piso_id);
        mesa.set(datos); // convierte "false" en false, como lo guardaría la base
        const quedaActiva = Boolean(mesa.activo);

        if (estabaActiva && !quedaActiva) await revisarQueSePuedaDesactivar(mesa, t);
        // Solo cuando la mesa se activa o cambia de piso: editar el nombre de una mesa activa no revisa
        // el piso (si un dato viejo dejó una mesa activa en un piso apagado, se puede corregir igual).
        const cambiaDePiso = Number(mesa.piso_id) !== pisoAnterior;
        if (cambiaDePiso || (quedaActiva && !estabaActiva)) await revisarPiso(mesa.piso_id, quedaActiva, t);

        return mesa.save({ transaction: t });
    });
}

// El piso de una mesa existe y, si la mesa queda activa, está activo. FOR SHARE: no lo cambia nadie
// (desactivar el piso pide FOR UPDATE) hasta que termine esta transacción.
async function revisarPiso(pisoId, mesaActiva, t) {
    const piso = await Piso.findByPk(pisoId, { transaction: t, lock: t.LOCK.SHARE });
    if (!piso) throw errorConEstado(400, 'El Piso especificado no existe.');
    if (mesaActiva && !piso.activo) {
        throw conflicto(
            `El piso ${piso.nombre} está desactivado: actívalo antes de activar o agregar mesas en él.`,
            'PISO_DESACTIVADO'
        );
    }
}

// #48: una mesa con una orden abierta (aunque esté pagada en parte) o con reservas pendientes no se
// desactiva: la orden quedaría en una mesa que el mapa ya no muestra y la reserva, sin mesa para abrirla.
async function revisarQueSePuedaDesactivar(mesa, t) {
    const abiertas = await Orden.count({ where: { mesa_id: mesa.id, finalizado: false }, transaction: t });
    if (abiertas > 0) {
        throw conflicto(
            'La mesa tiene una orden abierta: cóbrala o muévela a otra mesa antes de desactivarla.',
            'MESA_CON_ORDEN_ABIERTA'
        );
    }

    // ⚠ Pendiente de definir con el dueño: cuentan TODAS las reservas pendientes que todavía pueden
    // llegar (las atrasadas dentro de minutos_tolerancia y las futuras, aunque sean de otro día). Si
    // el dueño prefiere contar solo las cercanas, se cambia este filtro.
    // Crear o mover una reserva también bloquea la mesa (#289): una que llegue en este mismo instante
    // espera a que esta transacción termine, o esta la espera a ella y la cuenta.
    const { minutos_tolerancia: tolerancia } = await configuracionService.leer(['minutos_tolerancia'], {
        transaction: t
    });
    const reservas = await Reserva.findAll({
        where: {
            mesa_id: mesa.id,
            estado: 'PENDIENTE',
            hora: { [Op.gte]: new Date(Date.now() - tolerancia * 60000) }
        },
        order: [['hora', 'ASC']],
        attributes: ['id', 'hora'],
        transaction: t
    });
    if (reservas.length > 0) {
        const cuantas = reservas.length === 1 ? 'una reserva pendiente' : `${reservas.length} reservas pendientes`;
        throw conflicto(
            `La mesa tiene ${cuantas} (la próxima, el ${fechaYHora(reservas[0].hora)}): ` +
                'muévelas a otra mesa o cancélalas antes de desactivarla.',
            'MESA_CON_RESERVAS',
            { reservas: reservas.map((r) => r.id) }
        );
    }
}

function conflicto(mensaje, codigo, datos = {}) {
    const error = errorConEstado(409, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// "20/12 a las 20:30", en la hora de Bolivia (config/env.js fija la zona del proceso)
function fechaYHora(fecha) {
    const d = new Date(fecha);
    const dos = (n) => String(n).padStart(2, '0');
    return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} a las ${dos(d.getHours())}:${dos(d.getMinutes())}`;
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
    await marcarMesasReservadas({ [Op.between]: [limiteExpiracion, limiteFuturo] });
}

// Pasa a "reservada" las mesas libres con una reserva próxima. La primera lectura va sin bloqueos y casi
// siempre termina ahí (las mesas ya están marcadas). Si hay alguna por marcar, se bloquea y se vuelve a
// mirar su reserva: sin eso, una reserva cancelada justo entre la lectura y el UPDATE dejaba la mesa
// reservada sin ninguna reserva que después la liberara (#157). Mesas de menor a mayor id.
async function marcarMesasReservadas(hora) {
    const mesasConReserva = async (extra, transaction) => {
        const reservas = await Reserva.findAll({
            where: { estado: 'PENDIENTE', hora, ...extra },
            attributes: ['mesa_id'],
            transaction
        });
        return reservas.map((r) => r.mesa_id);
    };

    const porMarcar = { id: { [Op.in]: await mesasConReserva() }, estado: 0 };
    if ((await Mesa.count({ where: porMarcar })) === 0) return;

    await sequelize.transaction(async (t) => {
        const mesas = await Mesa.findAll({
            where: porMarcar,
            order: [['id', 'ASC']],
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        const ids = await mesasConReserva({ mesa_id: { [Op.in]: mesas.map((m) => m.id) } }, t);
        await Mesa.update({ estado: 3 }, { where: { id: { [Op.in]: ids } }, transaction: t });
    });
}

// #157: después de cancelar una reserva o de moverla, su mesa vuelve a libre si figuraba como reservada y no
// le queda otra reserva próxima (la misma ventana que usa marcarMesasReservadas). Una mesa ocupada no se toca.
// Quien llama ya tiene la mesa bloqueada (FOR UPDATE) en la transacción `t` y ya guardó el cambio de la reserva.
async function liberarSiNadieLaReserva(mesa, t) {
    if (!mesa || mesa.estado !== 3) return;

    const { minutos_tolerancia: tolerancia, ventana_llegada: anticipacion } = await configuracionService.leer(
        ['minutos_tolerancia', 'ventana_llegada'],
        { transaction: t }
    );
    const ahora = Date.now();
    const proximas = await Reserva.count({
        where: {
            mesa_id: mesa.id,
            estado: 'PENDIENTE',
            hora: { [Op.between]: [new Date(ahora - tolerancia * 60000), new Date(ahora + anticipacion * 60000)] }
        },
        transaction: t
    });
    if (proximas === 0) await mesa.update({ estado: 0 }, { transaction: t });
}

module.exports = {
    crearMesa,
    listarMesas,
    actualizarMesa,
    liberarSiNadieLaReserva
};
