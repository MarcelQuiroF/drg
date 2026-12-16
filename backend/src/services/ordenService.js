const {
    Orden,
    Mesa,
    Piso,
    Descuento,
    OrdenDescuento,
    ContenedorProducto,
    ContenedorJuego,
    sequelize,
    Reserva
} = require('../models');
const configuracionService = require('./configuracionService');

const {
    bloquearOrden,
    actualizarTotalOrden,
    errorConEstado,
    pagadoDeOrden,
    contarCobros,
    unidadesEmpezadas
} = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');
const { Op } = require('sequelize');

// Abre una orden en una mesa libre o reservada. La fila de la mesa se lee con bloqueo
// (SELECT … FOR UPDATE): si llegan dos pedidos a la vez para la misma mesa (doble clic,
// dos meseros), el segundo espera a que el primero termine y después ve la mesa ocupada.
// Sin el bloqueo, con READ COMMITTED los dos leían la mesa libre y abrían dos órdenes (#45).
// eslint-disable-next-line no-unused-vars -- usuarioId se guardará en la orden con #46 (RF-13)
async function crearOrden(mesaId, usuarioId) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const mesa = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE });
        if (!mesa) throw errorConEstado(404, 'La mesa no existe.');
        if (!mesa.activo) throw errorConEstado(409, 'La mesa está desactivada.');

        const piso = await Piso.findByPk(mesa.piso_id, { transaction: t });
        if (!piso || !piso.activo) throw errorConEstado(409, 'El piso de la mesa está desactivado.');

        // `estado` es un resumen; lo que no se puede repetir es una orden abierta en la mesa
        const abiertas = await Orden.count({ where: { mesa_id: mesa.id, finalizado: false }, transaction: t });
        if (mesa.estado === 1 || abiertas > 0) {
            throw errorConEstado(409, 'La mesa ya está ocupada y con orden abierta.');
        }

        // #231 (D5): la orden se queda con el modo de cobro de juegos y el precio de la entrada que tiene
        // el local al abrirla; si el admin los cambia después, esta orden no cambia. Los dos se leen en
        // UNA consulta, sin bloquearlos: si el admin los cambia en el mismo instante, la orden toma la
        // configuración de antes o la de después, completa, nunca el modo nuevo con el precio viejo.
        const { modo_cobro_juegos: modo, precio_entrada: centavosEntrada } = await configuracionService.leer(
            ['modo_cobro_juegos', 'precio_entrada'],
            { transaction: t }
        );
        const nuevaOrden = await Orden.create(
            {
                mesa_id: mesa.id,
                total: 0,
                finalizado: false,
                modo_juegos: modo,
                // NULL si empezó por tamaño: así se sabe que no puede pasar a entrada (D7)
                precio_entrada: modo === 'ENTRADA' ? configuracionService.centavosATexto(centavosEntrada) : null
            },
            { transaction: t }
        );

        await mesa.update({ estado: 1 }, { transaction: t });

        await registrarLlegadaAutomatica(mesa.id, t);

        return nuevaOrden;
    });
}

async function listarOrdenes(filtros = {}) {
    const whereClause = {};

    if (filtros.finalizado !== undefined) {
        whereClause.finalizado = filtros.finalizado === 'true';
    } else {
        whereClause.finalizado = false;
    }

    if (filtros.mesa_id) {
        whereClause.mesa_id = filtros.mesa_id;
    }

    return await Orden.findAll({
        where: whereClause,
        include: [
            {
                model: Mesa,
                attributes: ['id', 'nombre', 'numero', 'piso_id']
            }
        ],
        order: [['createdAt', 'DESC']]
    });
}

async function obtenerOrdenPorId(id) {
    return await Orden.findByPk(id, {
        include: [{ model: Mesa }]
    });
}

// Borrar una orden (#44) es quitar todos sus ítems de una vez, con las mismas reglas que quitar
// cada uno: nada cobrado y nada que cocina ya haya empezado. Antes se borraba solo la orden y sus
// ítems, juegos y descuentos quedaban vivos, apuntando a una orden que ya no existía.
// Una orden cerrada no se borra: sus ítems y descuentos son el registro de lo que se vendió.
async function eliminarOrden(id) {
    return await sequelize.transaction(async (t) => {
        // Bloquea la orden antes de leer sus ítems (#124); 404 si no existe, 409 si ya se cerró
        const orden = await bloquearOrden(id, t);

        // #36: borrar una orden con cobros hacía desaparecer su dinero del dashboard y del cierre
        if ((await contarCobros(orden.id, t)) > 0) {
            const error = errorConEstado(409, 'La orden tiene cobros registrados: anúlelos antes de borrarla.');
            error.datos = { codigo: 'ORDEN_CON_COBROS' };
            throw error;
        }

        const productos = await ContenedorProducto.findAll({ where: { orden_id: orden.id }, transaction: t });
        const empezadas = productos.reduce((suma, linea) => suma + unidadesEmpezadas(linea), 0);
        if (empezadas > 0) {
            const error = errorConEstado(
                409,
                `Cocina ya empezó ${empezadas} unidad(es) de esta orden: no se puede borrar. Si no se van a cobrar, aplique un descuento con el motivo.`
            );
            error.datos = { codigo: 'ITEM_EN_PREPARACION', empezadas };
            throw error;
        }

        // Borrado lógico de todo lo que cuelga de la orden, en la misma transacción
        const descuentoIds = (
            await OrdenDescuento.findAll({
                where: { orden_id: orden.id },
                attributes: ['descuento_id'],
                transaction: t
            })
        ).map((od) => od.descuento_id);
        await ContenedorProducto.destroy({ where: { orden_id: orden.id }, transaction: t });
        await ContenedorJuego.destroy({ where: { orden_id: orden.id }, transaction: t });
        await OrdenDescuento.destroy({ where: { orden_id: orden.id }, transaction: t });
        if (descuentoIds.length > 0) {
            await Descuento.destroy({ where: { id: { [Op.in]: descuentoIds } }, transaction: t });
        }

        // ⚠ Quién borró la orden no queda registrado: no hay bitácora todavía (#46, #66, P-21)
        await Mesa.update({ estado: 0 }, { where: { id: orden.mesa_id }, transaction: t });
        await orden.destroy({ transaction: t });
        return true;
    });
}

// Largo de descuento.comentario en la base (varchar(255))
const LARGO_MOTIVO = 255;

// RN-06 (#39): todo descuento lleva un motivo y guarda quién lo aplicó. Sin tope ni autorización:
// el control lo hace el administrador después (GET /descuentos). Si el descuento supera lo que
// queda por pagar, la orden quedaría en 0: se avisa (409 DESCUENTO_SUPERA_TOTAL) y solo se aplica
// si el pedido vuelve con confirmar = true.
// #36: "lo que queda por pagar" es el total menos lo ya cobrado. Si la orden tiene cobros y el
// descuento la dejaría por debajo de lo pagado, 409 PAGADO_SUPERA_TOTAL sin opción de confirmar
// (hay que anular un cobro primero). Un descuento igual a lo que falta se aplica directo y la caja
// cierra la cuenta sin pago.
async function aplicarDescuento(ordenId, datos) {
    const motivo = String(datos.comentario ?? '').trim();
    if (!motivo) throw errorConEstado(400, 'El motivo del descuento es obligatorio (RN-06).');
    if (motivo.length > LARGO_MOTIVO) {
        throw errorConEstado(400, `El motivo no puede tener más de ${LARGO_MOTIVO} caracteres.`);
    }

    return await sequelize.transaction(async (t) => {
        // El descuento por porcentaje se calcula sobre el subtotal: con la orden bloqueada, incluye
        // los ítems que se agregaron justo antes (#124)
        const orden = await bloquearOrden(ordenId, t);

        // #44: una orden sin productos ni juegos no lleva descuentos (quedaría solo con descuentos)
        const items =
            (await ContenedorProducto.count({ where: { orden_id: orden.id }, transaction: t })) +
            (await ContenedorJuego.count({ where: { orden_id: orden.id }, transaction: t }));
        if (items === 0) {
            const error = errorConEstado(
                409,
                'La orden no tiene productos ni juegos: agregue uno antes del descuento.'
            );
            error.datos = { codigo: 'ORDEN_SIN_ITEMS' };
            throw error;
        }

        const pagado = (await pagadoDeOrden(orden.id, t)) / 100;
        const enBs = await descuentoEnBs(ordenId, datos, t);
        const porPagar = Math.round((parseFloat(orden.total) - pagado) * 100) / 100;
        if (pagado > 0 && enBs > porPagar + 0.005) {
            const error = errorConEstado(
                409,
                `El descuento (Bs ${enBs.toFixed(2)}) supera lo que falta por pagar (Bs ${porPagar.toFixed(2)}) y ` +
                    `ya se cobraron Bs ${pagado.toFixed(2)}: anule un cobro primero.`
            );
            error.datos = { codigo: 'PAGADO_SUPERA_TOTAL', descuento_bs: enBs, por_pagar: porPagar };
            throw error;
        }

        if (!datos.confirmar) {
            if (enBs > porPagar + 0.005) {
                const error = errorConEstado(
                    409,
                    `El descuento (Bs ${enBs.toFixed(2)}) supera lo que queda por pagar (Bs ${porPagar.toFixed(2)}): ` +
                        'la orden quedaría en Bs 0.00. Confirme para aplicarlo igual.'
                );
                error.datos = { codigo: 'DESCUENTO_SUPERA_TOTAL', descuento_bs: enBs, por_pagar: porPagar };
                throw error;
            }
        }

        const nuevoDescuento = await Descuento.create(
            {
                porcentaje: datos.porcentaje || 0,
                monto: datos.monto || 0,
                comentario: motivo,
                empleado_id: datos.empleadoId ?? null
            },
            { transaction: t }
        );

        await OrdenDescuento.create(
            {
                orden_id: ordenId,
                descuento_id: nuevoDescuento.id
            },
            { transaction: t }
        );

        await actualizarTotalOrden(ordenId, t);

        return nuevoDescuento;
    });
}

// Cuánto vale en Bs un descuento nuevo sobre esta orden: el monto, o el porcentaje del subtotal
// (precio cobrado × cantidad de productos y juegos), como en actualizarTotalOrden
async function descuentoEnBs(ordenId, { monto, porcentaje }, transaction) {
    if (parseFloat(monto) > 0) return parseFloat(monto);
    const [[{ subtotal }]] = await sequelize.query(
        `SELECT COALESCE((SELECT SUM(precio_unitario * cantidad) FROM contenedor_producto
                          WHERE orden_id = :ordenId AND "deletedAt" IS NULL), 0)
              + COALESCE((SELECT SUM(precio_unitario * cantidad) FROM contenedor_juego
                          WHERE orden_id = :ordenId AND "deletedAt" IS NULL), 0) AS subtotal`,
        { replacements: { ordenId }, transaction }
    );
    return Math.round(((parseFloat(subtotal) * parseFloat(porcentaje || 0)) / 100) * 100) / 100;
}

async function obtenerDescuentosPorOrden(ordenId) {
    const orden = await Orden.findByPk(ordenId, {
        include: [{ model: Descuento }]
    });
    return orden ? orden.Descuentos : [];
}

async function removerDescuento(ordenId, descuentoId) {
    return await sequelize.transaction(async (t) => {
        await bloquearOrden(ordenId, t);

        await OrdenDescuento.destroy({
            where: { orden_id: ordenId, descuento_id: descuentoId },
            transaction: t
        });
        await Descuento.destroy({
            where: { id: descuentoId },
            transaction: t
        });

        await actualizarTotalOrden(ordenId, t);

        return true;
    });
}

// Todas las consultas usan la transacción de crearOrden: si una pidiera otra conexión al pool
// mientras la mesa está bloqueada, con varios pedidos esperando el bloqueo el pool se agota
// y la transacción que tiene el bloqueo no termina nunca (#45).
async function registrarLlegadaAutomatica(mesaId, transaction) {
    const { ventana_llegada: ventanaAnticipacionMins, minutos_tolerancia: toleranciaRetrasoMins } =
        await configuracionService.leer(['ventana_llegada', 'minutos_tolerancia'], { transaction });

    const ahora = new Date();

    const reserva = await Reserva.findOne({
        where: {
            mesa_id: mesaId,
            estado: 'PENDIENTE',
            hora: {
                [Op.between]: [
                    new Date(ahora.getTime() - toleranciaRetrasoMins * 60 * 1000),
                    new Date(ahora.getTime() + ventanaAnticipacionMins * 60 * 1000)
                ]
            }
        },
        transaction
    });

    if (reserva) {
        await reserva.update({ estado: 'LLEGO' }, { transaction });
        console.log(`[Sistema] Reserva ${reserva.id} detectada. Estado: LLEGÓ.`);
    }
}

async function actualizarNotasDeOrden(ordenId, nuevasNotas) {
    const { Orden } = require('../models');

    const orden = await Orden.findByPk(ordenId);
    if (!orden) return null;

    orden.notas = nuevasNotas;
    await orden.save();

    return orden;
}

// Mueve una orden abierta a otra mesa (#38, RF-55, RN-15): todo lo que cuelga de la orden (ítems,
// juegos, descuentos y pagos parciales) va con ella, porque se guarda por orden_id. La mesa de
// origen queda libre y la de destino ocupada.
//
// Bloqueos, siempre en el mismo orden para que dos operaciones no se esperen una a la otra
// (deadlock):
// 1. La orden (bloquearOrden, #124). El cobro y el borrado ya bloquean orden → mesa; si mover
//    bloqueara mesa → orden, se podría trabar con un cobro de la misma orden.
// 2. Las dos mesas, de menor a mayor id. Con dos movimientos cruzados a la vez (la orden de la
//    mesa 3 a la 7 y la de la 7 a la 3), los dos piden primero la 3: el segundo espera y después
//    ve el destino ocupado (409). Si cada uno bloqueara primero "su" mesa, los dos quedarían
//    esperando la del otro y PostgreSQL cortaría uno con un error de deadlock (500).
// Todas las consultas usan la transacción (lección de #45: si no, el pool se agota).
async function moverOrden(ordenId, mesaDestinoId) {
    const destinoId = Number(mesaDestinoId);
    if (!Number.isInteger(destinoId) || destinoId <= 0) {
        throw errorConEstado(400, 'Indique la mesa de destino (mesa_id).');
    }

    return await sequelize.transaction(async (t) => {
        const orden = await bloquearOrden(ordenId, t);
        if (orden.mesa_id === destinoId) throw errorConEstado(400, 'La orden ya está en esa mesa.');

        const mesas = {};
        for (const id of [orden.mesa_id, destinoId].filter((id) => id != null).sort((a, b) => a - b)) {
            mesas[id] = await Mesa.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE, paranoid: false });
        }
        const destino = mesas[destinoId];
        if (!destino || destino.deletedAt) throw errorConEstado(404, 'La mesa de destino no existe.');
        if (!destino.activo) throw errorConEstado(409, 'La mesa de destino está desactivada.');
        const piso = await Piso.findByPk(destino.piso_id, { transaction: t });
        if (!piso || !piso.activo) throw errorConEstado(409, 'El piso de la mesa de destino está desactivado.');

        const abiertas = await Orden.count({ where: { mesa_id: destinoId, finalizado: false }, transaction: t });
        if (destino.estado === 1 || abiertas > 0) throw errorConEstado(409, 'La mesa de destino está ocupada.');

        const reserva = await reservaProxima(destinoId, t);
        if (reserva) {
            const hora = new Date(reserva.hora).toLocaleTimeString('es-BO', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
            throw errorConEstado(409, `La mesa de destino tiene una reserva a las ${hora}.`);
        }

        // ⚠ Quién movió la orden no queda registrado: no hay bitácora todavía (#46, #66)
        const origen = mesas[orden.mesa_id];
        await orden.update({ mesa_id: destinoId }, { transaction: t });
        await destino.update({ estado: 1 }, { transaction: t });
        if (origen) await origen.update({ estado: 0 }, { transaction: t });

        return orden;
    });
}

// Reserva PENDIENTE de la mesa que todavía puede llegar (RN-15 con la ventana de RN-12): desde las
// que se atrasan sin pasar la tolerancia (minutos_tolerancia) hasta las que empiezan dentro de
// ventana_bloqueo, la misma ventana con la que el sistema separa dos reservas (un grupo se queda
// entre 1 y 2 horas). Decisión de Marcelo (sesión 6.1); RN-12 sigue como valor de prueba.
async function reservaProxima(mesaId, transaction) {
    const { ventana_bloqueo: ventana, minutos_tolerancia: tolerancia } = await configuracionService.leer(
        ['ventana_bloqueo', 'minutos_tolerancia'],
        { transaction }
    );
    const ahora = Date.now();

    return Reserva.findOne({
        where: {
            mesa_id: mesaId,
            estado: 'PENDIENTE',
            hora: { [Op.between]: [new Date(ahora - tolerancia * 60000), new Date(ahora + ventana * 60000)] }
        },
        order: [['hora', 'ASC']],
        transaction
    });
}

module.exports = {
    crearOrden,
    listarOrdenes,
    obtenerOrdenPorId,
    eliminarOrden,
    aplicarDescuento,
    obtenerDescuentosPorOrden,
    removerDescuento,
    registrarLlegadaAutomatica,
    actualizarNotasDeOrden,
    moverOrden
};
