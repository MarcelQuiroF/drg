'use strict';

// Sección de control de descuentos del administrador (#39, RF-49). Los descuentos no tienen tope ni
// autorización (RN-06): el control es este listado, con quién aplicó cada uno y su motivo.
const {
    Descuento,
    Orden,
    Mesa,
    Empleado,
    ContenedorProducto,
    ContenedorJuego,
    Producto,
    Juego,
    Reserva,
    Cliente,
    OperacionPuntos,
    MovimientoPuntos
} = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const { Op } = require('sequelize');
const { inicioDelDia, finDelDia, ZONA_HORARIA } = require('../utils/fechas');
const { errorConEstado, descuentosDeOrdenes, descuentoDeTotal, lineasDeTotal } = require('../utils/orderUtils');
const { calcularTotales, claveDeLinea } = require('../utils/totales');
const { aBs } = require('../utils/dinero');
const { escribirCelular } = require('../utils/telefono');

const redondear = (n) => Math.round(n * 100) / 100;

// Lo que de verdad descontó cada descuento, en Bs, con el mismo cálculo del total (utils/totales.js,
// #248): un descuento por ítem cuenta lo que bajó su línea; un porcentaje general se calcula sobre el
// subtotal neto, y el total nunca baja de 0 (si los descuentos suman más, cuentan solo hasta llegar a
// 0, en el orden en que se aplicaron). Así la suma del listado es lo que la orden dejó de cobrar.
async function descontadoPorDescuento(ordenIds) {
    if (ordenIds.length === 0) return {};
    const deLasOrdenes = { where: { orden_id: { [Op.in]: ordenIds } } };
    const [productos, juegos, descuentos] = await Promise.all([
        ContenedorProducto.findAll(deLasOrdenes),
        ContenedorJuego.findAll(deLasOrdenes),
        descuentosDeOrdenes(ordenIds)
    ]);
    const real = {};
    for (const ordenId of ordenIds) {
        const deLaOrden = descuentos.filter((d) => d.orden_id === ordenId);
        const { descontado } = calcularTotales({
            lineas: lineasDeTotal(
                productos.filter((p) => p.orden_id === ordenId),
                juegos.filter((j) => j.orden_id === ordenId)
            ),
            descuentos: deLaOrden.map(descuentoDeTotal)
        });
        for (const [id, centavos] of Object.entries(descontado)) real[id] = aBs(centavos);
    }
    return real;
}

/**
 * Neto de cada línea (en Bs) de esas órdenes, ya con su descuento propio (#248, H3). Recibe las líneas
 * que ya leyó quien llama (con id, orden_id, precio_unitario y cantidad) y devuelve una función
 * (tipo, id) → Bs. Los descuentos generales no cambian el neto de la línea: bajan todas en la misma
 * proporción, así que no cambian cómo se reparte lo pagado.
 */
async function netoPorLinea(ordenIds, productos, juegos, { transaction } = {}) {
    const descuentos = (await descuentosDeOrdenes(ordenIds, transaction)).filter(
        (d) => d.contenedor_producto_id || d.contenedor_juego_id
    );
    const { lineas } = calcularTotales({
        lineas: lineasDeTotal(productos, juegos),
        descuentos: descuentos.map(descuentoDeTotal)
    });
    return (tipo, id) => aBs(lineas[claveDeLinea(tipo, id)]?.neto ?? 0);
}

function filtrosDelPedido({ desde, hasta, empleado_id: empleadoId }) {
    const where = {};
    if (desde || hasta) {
        if (!desde || !hasta) {
            throw errorConEstado(400, 'Indica las dos fechas del rango (desde y hasta), o ninguna para ver todo.');
        }
        // Días de Bolivia (#27). inicioDelDia/finDelDia validan el formato (400)
        const inicio = inicioDelDia(desde);
        const fin = finDelDia(hasta);
        if (inicio > fin) throw errorConEstado(400, 'La fecha "desde" es posterior a la fecha "hasta".');
        where.createdAt = { [Op.between]: [inicio, fin] };
    }
    if (empleadoId !== undefined && empleadoId !== '') {
        const id = Number(empleadoId);
        if (!Number.isInteger(id) || id <= 0) throw errorConEstado(400, 'empleado_id tiene que ser un número.');
        where.empleado_id = id;
    }
    return where;
}

const horaLocal = new Intl.DateTimeFormat('es-BO', {
    timeZone: ZONA_HORARIA,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
});

function detalleItem(d) {
    if (d.ContenedorProducto) {
        return {
            tipo: 'producto',
            id: d.ContenedorProducto.id,
            nombre: d.ContenedorProducto.Producto?.nombre || 'Producto'
        };
    }
    const juego = d.ContenedorJuego;
    if (!juego) return null;
    return {
        tipo: 'juego',
        id: juego.id,
        nombre: juego.tipo === 'ENTRADA' ? 'Entrada' : juego.Juego?.nombre || 'Juego'
    };
}

// Descuentos vigentes (los quitados de la orden no cuentan) de órdenes que no se borraron, del más
// nuevo al más viejo, filtrables por rango de fechas y por empleado.
async function listar(filtros = {}) {
    const descuentos = await Descuento.findAll({
        where: filtrosDelPedido(filtros),
        include: [
            {
                model: Orden,
                required: true,
                attributes: ['id', 'total', 'finalizado', 'createdAt'],
                through: { attributes: [] },
                include: [
                    { model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false },
                    {
                        model: Reserva,
                        attributes: ['id', 'hora'],
                        paranoid: false,
                        include: [{ model: Cliente, attributes: ['nombre'], paranoid: false }]
                    }
                ]
            },
            {
                model: ContenedorProducto,
                attributes: ['id'],
                include: [{ model: Producto, attributes: ['nombre'], paranoid: false }]
            },
            {
                model: ContenedorJuego,
                attributes: ['id', 'tipo'],
                include: [{ model: Juego, attributes: ['nombre'], paranoid: false }]
            },
            {
                model: OperacionPuntos,
                as: 'canje',
                attributes: ['id'],
                required: filtros.con_canje === '1',
                include: [
                    {
                        model: MovimientoPuntos,
                        as: 'movimientos',
                        attributes: ['puntos'],
                        include: [{ model: Cliente, attributes: ['telefono', 'nombre'], paranoid: false }]
                    }
                ]
            },
            { model: Empleado, as: 'aplicador', attributes: ['id', 'nombre'], paranoid: false }
        ],
        order: [
            ['createdAt', 'DESC'],
            ['id', 'DESC']
        ]
    });

    const real = await descontadoPorDescuento([...new Set(descuentos.map((d) => d.Ordens[0].id))]);
    await etiquetarMesas(descuentos.map((d) => d.Ordens[0].Mesa));
    const lista = descuentos.map((d) => {
        const orden = d.Ordens[0];
        const mesa = orden.Mesa
            ? {
                  id: orden.Mesa.id,
                  nombre: orden.Mesa.nombre,
                  numero: orden.Mesa.numero,
                  etiqueta: orden.Mesa.get('etiqueta')
              }
            : null;
        const reserva = orden.Reserva;
        const movimiento = d.canje?.movimientos[0];
        const esMonto = parseFloat(d.monto) > 0;
        return {
            id: d.id,
            fecha: d.createdAt,
            hora: horaLocal.format(d.createdAt),
            orden: {
                id: orden.id,
                cobrada: orden.finalizado,
                total: parseFloat(orden.total),
                hora: horaLocal.format(orden.createdAt),
                mesa,
                reserva: reserva
                    ? { id: reserva.id, hora: reserva.hora, cliente: reserva.Cliente?.nombre ?? null }
                    : null
            },
            mesa,
            item: detalleItem(d),
            canje: movimiento
                ? {
                      telefono: escribirCelular(movimiento.Cliente?.telefono),
                      nombre: movimiento.Cliente?.nombre ?? null,
                      monedas: -movimiento.puntos
                  }
                : null,
            tipo: esMonto ? 'MONTO' : 'PORCENTAJE',
            valor: esMonto ? parseFloat(d.monto) : Number(d.porcentaje),
            descontado: real[d.id] ?? 0,
            motivo: d.comentario,
            empleado: d.aplicador ? { id: d.aplicador.id, nombre: d.aplicador.nombre } : null
        };
    });

    return {
        descuentos: lista,
        totales: { cantidad: lista.length, descontado: redondear(lista.reduce((s, d) => s + d.descontado, 0)) }
    };
}

module.exports = { filtrosDelPedido, listar, descontadoPorDescuento, netoPorLinea };
