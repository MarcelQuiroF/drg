'use strict';

// Lo que cambia en una reserva y en su mesa solo porque pasa el tiempo (RF-29, RN-02, RN-12, #51):
// - la mesa libre pasa a "reservada" (estado 3) cuando falta `ventana_llegada` para la reserva;
// - la reserva pasa a EXPIRADA cuando el cliente se atrasa más de `minutos_tolerancia`, y su mesa vuelve a libre.
//
// Es el ÚNICO lugar que lo hace. Antes lo hacían por separado GET /mesas y GET /reservas: si la reserva la vencía
// la segunda, nadie liberaba la mesa. Ahora leer no escribe: lo hace una tarea del servidor cada CADA_MS.
//
// Las reglas no dependen de que la tarea sea puntual: abrir o mover una orden, reservar y desactivar una mesa miran
// la hora de la reserva con los límites de leerVentanas, no si ya dice EXPIRADA.

const logger = require('../config/logger');
const { detalleError } = require('../utils/detalleError');
const { Mesa, Reserva, sequelize } = require('../models');
const configuracionService = require('./configuracionService');
const reloj = require('../utils/reloj');
const { Op } = require('sequelize');

const LIBRE = 0;
const RESERVADA = 3;

// Valor técnico, no del negocio: cuánto puede tardar en verse un cambio. Las pantallas se refrescan cada 30 s.
const CADA_MS = 30 * 1000;

const UN_MINUTO_MS = 60 * 1000;

/**
 * Los límites de tiempo de las reservas, contados desde ahora:
 * - `vence`: una reserva PENDIENTE con hora anterior ya venció (RN-02). Justo en el límite todavía puede llegar.
 * - `apartaMesa`: hasta esta hora, la reserva ya aparta su mesa (RN-12, `ventana_llegada`).
 * - `proxima`: hasta esta hora, impide mover una orden a la mesa (RN-15, `ventana_bloqueo`).
 * - `separacionMs`: lo mínimo entre dos reservas de la misma mesa (RN-12, `ventana_bloqueo`).
 */
async function leerVentanas(transaction) {
    const {
        minutos_tolerancia: tolerancia,
        ventana_llegada: anticipacion,
        ventana_bloqueo: separacion
    } = await configuracionService.leer(['minutos_tolerancia', 'ventana_llegada', 'ventana_bloqueo'], { transaction });
    const ahora = reloj.ahora().getTime();
    return {
        vence: new Date(ahora - tolerancia * UN_MINUTO_MS),
        apartaMesa: new Date(ahora + anticipacion * UN_MINUTO_MS),
        proxima: new Date(ahora + separacion * UN_MINUTO_MS),
        separacionMs: separacion * UN_MINUTO_MS
    };
}

/**
 * Deja la mesa como dicen sus reservas: reservada si alguna PENDIENTE ya la aparta, libre si no. Una mesa ocupada no
 * se toca. Quien llama ya tiene la mesa bloqueada (FOR UPDATE) en `t` y ya guardó el cambio de la reserva (#157).
 */
async function ajustarMesa(mesa, t) {
    if (!mesa || ![LIBRE, RESERVADA].includes(mesa.estado)) return;

    const { vence, apartaMesa } = await leerVentanas(t);
    const apartada = await Reserva.count({
        where: { mesa_id: mesa.id, estado: 'PENDIENTE', hora: { [Op.between]: [vence, apartaMesa] } },
        transaction: t
    });
    const estado = apartada > 0 ? RESERVADA : LIBRE;
    if (mesa.estado !== estado) await mesa.update({ estado }, { transaction: t });
}

/**
 * Vence las reservas atrasadas y pone al día sus mesas y las que ya hay que apartar.
 *
 * La primera lectura va sin bloqueos y casi siempre termina ahí. Por cada mesa con algo que cambiar hay una
 * transacción corta que bloquea la mesa y vuelve a mirar: si justo alguien canceló la reserva, la marcó LLEGO o abrió
 * la orden, vale lo que hizo esa persona. Mesa antes que reserva, como el resto del código, y una mesa por
 * transacción: no hay deadlock, y correr dos veces a la vez da el mismo resultado.
 */
async function actualizarReservasYMesas() {
    const { vence, apartaMesa } = await leerVentanas();
    const reservas = await Reserva.findAll({
        where: { estado: 'PENDIENTE', hora: { [Op.lte]: apartaMesa } },
        attributes: ['mesa_id', 'hora'],
        include: [{ model: Mesa, attributes: ['estado'], paranoid: false }]
    });
    const porCambiar = reservas.filter((r) => r.hora < vence || r.Mesa?.estado === LIBRE);

    for (const mesaId of new Set(porCambiar.map((r) => r.mesa_id))) {
        await sequelize.transaction(async (t) => {
            const mesa = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE, paranoid: false });
            const { vence: limite } = await leerVentanas(t);
            await Reserva.update(
                { estado: 'EXPIRADA' },
                { where: { mesa_id: mesaId, estado: 'PENDIENTE', hora: { [Op.lt]: limite } }, transaction: t }
            );
            await ajustarMesa(mesa, t);
        });
    }
}

/**
 * Al arrancar (por lo que venció con el servidor apagado) y cada CADA_MS. Si una vuelta tarda más que el intervalo, la
 * siguiente se saltea; si falla (la base se cayó un momento), se anota y la próxima lo vuelve a intentar.
 * `unref`: no impide que el proceso termine.
 */
function programarVencimiento(cadaMs = CADA_MS) {
    let enCurso = false;
    const correr = async () => {
        if (enCurso) return;
        enCurso = true;
        try {
            await actualizarReservasYMesas();
        } catch (error) {
            logger.error({ error: detalleError(error) }, 'No se pudieron actualizar las reservas vencidas');
        } finally {
            enCurso = false;
        }
    };
    correr();
    return setInterval(correr, cadaMs).unref();
}

module.exports = { leerVentanas, ajustarMesa, actualizarReservasYMesas, programarVencimiento };
