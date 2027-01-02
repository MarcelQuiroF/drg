const AppError = require('../utils/AppError');
const { Mesa, Piso, Reserva, Cliente, Orden, sequelize } = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const { leerVentanas } = require('./vencimientoReservasService');
const { errorConEstado } = require('../utils/orderUtils');
const { soloCampos } = require('../utils/soloCampos');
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
// `estado` (libre, ocupada o reservada) no está: lo manejan las órdenes y las reservas (#584)
const CAMPOS = ['nombre', 'numero', 'piso_id', 'cantidadMinima', 'cantidadMaxima', 'activo'];

async function crearMesa(datos) {
    return sequelize.transaction(async (t) => {
        const mesa = Mesa.build(soloCampos(datos, CAMPOS));
        await revisarPiso(mesa.piso_id, Boolean(mesa.activo), t);
        return mesa.save({ transaction: t });
    });
}

// Solo lee: apartar la mesa de una reserva próxima y liberarla si vence lo hace vencimientoReservasService (#51).
//
// #403: cada mesa trae lo que muestra la pantalla de Mesas:
// - `orden_abierta`: el total es el que guardó la orden, el mismo que devuelve GET /ordenes/:id/cuenta. Lo calcula
//   actualizarTotalOrden con el precio de cada ítem y los descuentos; aquí no se vuelve a calcular. No resta lo cobrado.
// - `Reservas`: las pendientes que todavía pueden llegar, también las atrasadas dentro de la tolerancia (RN-02): su
//   mesa sigue reservada y hay que saber a quién se espera. Del cliente va solo el nombre, nunca su teléfono ni su CI,
//   porque esta ruta la usan todos los que atienden (decisión de Marcelo, 24/12/2026).
async function listarMesas(pisoId = null, soloActivos = false) {
    const { vence } = await leerVentanas();

    const queryOptions = {
        where: {},
        include: [
            { model: Piso, attributes: ['nombre'] },
            {
                model: Reserva,
                where: {
                    estado: 'PENDIENTE',
                    hora: { [Op.gte]: vence }
                },
                required: false,
                attributes: ['id', 'hora', 'cantidad_personas'],
                include: [{ model: Cliente, attributes: ['nombre'], paranoid: false }]
            },
            {
                model: Orden,
                where: { finalizado: false },
                required: false,
                attributes: ['id', 'total', 'createdAt']
            }
        ],
        order: [
            ['numero', 'ASC'],
            [Reserva, 'hora', 'ASC'],
            [Orden, 'createdAt', 'DESC']
        ]
    };

    if (pisoId) queryOptions.where.piso_id = pisoId;
    if (soloActivos) queryOptions.where.activo = true;

    const mesas = await Mesa.findAll(queryOptions);
    await etiquetarMesas(mesas);
    return mesas.map(mesaComoJSON);
}

function mesaComoJSON(mesa) {
    const { Reservas: reservas, Ordens: ordenes, ...datos } = mesa.get({ plain: true });
    const [abierta] = ordenes;
    return {
        ...datos,
        Reservas: reservas.map((r) => ({
            hora: r.hora,
            cantidad_personas: r.cantidad_personas,
            cliente: r.Cliente?.nombre ?? null
        })),
        orden_abierta: abierta ? { id: abierta.id, total: Number(abierta.total), abierta_en: abierta.createdAt } : null
    };
}

async function actualizarMesa(id, datos) {
    return sequelize.transaction(async (t) => {
        const mesa = await Mesa.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!mesa) return null;

        const estabaActiva = Boolean(mesa.activo);
        const pisoAnterior = Number(mesa.piso_id);
        mesa.set(soloCampos(datos, CAMPOS)); // convierte "false" en false, como lo guardaría la base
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
    const { vence } = await leerVentanas(t);
    const reservas = await Reserva.findAll({
        where: {
            mesa_id: mesa.id,
            estado: 'PENDIENTE',
            hora: { [Op.gte]: vence }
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
    return new AppError(409, mensaje, { codigo, ...datos });
}

// "20/12 a las 20:30", en la hora de Bolivia (config/env.js fija la zona del proceso)
function fechaYHora(fecha) {
    const d = new Date(fecha);
    const dos = (n) => String(n).padStart(2, '0');
    return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} a las ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

module.exports = {
    crearMesa,
    listarMesas,
    actualizarMesa
};
