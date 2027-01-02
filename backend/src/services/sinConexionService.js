'use strict';

const { Transaction } = require('sequelize');
const {
    sequelize,
    Producto,
    Juego,
    TamanoJuego,
    Piso,
    Mesa,
    Jornada,
    Orden,
    ContenedorProducto,
    ContenedorJuego,
    Cobro,
    CobroItem,
    OperacionSinConexion
} = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const { valoresDelCobro } = require('./configuracionService');
const { errorConEstado, descuentosDeOrdenes, descuentoDeTotal, lineasDeTotal } = require('../utils/orderUtils');
const { calcularTotales } = require('../utils/totales');
const { aCentavos, aBs } = require('../utils/dinero');
const { impresasPorLinea } = require('./impresionService');
const { descuentosConCanje } = require('./puntosService');

async function salud() {
    try {
        await sequelize.query('SELECT 1');
    } catch {
        throw errorConEstado(503, 'Base de datos no disponible.');
    }
    return { estado: 'ok', hora: new Date().toISOString() };
}

async function ordenesAbiertas(transaction) {
    // Cada colección se lee aparte para no multiplicar líneas por pagos, y una detrás de otra. No se usa
    // `separate: true`: Sequelize lanza esas consultas en paralelo por la conexión de la transacción (#498).
    const filas = await Orden.findAll({
        transaction,
        where: { finalizado: false },
        attributes: ['id', 'mesa_id', 'modo_juegos', 'precio_entrada', 'createdAt'],
        include: [{ association: 'Mesa', attributes: ['numero'], paranoid: false }]
    });
    if (filas.length === 0) return [];
    const deLasOrdenes = { where: { orden_id: filas.map((o) => o.id) }, transaction };
    const lineasDeProductos = await ContenedorProducto.findAll({
        ...deLasOrdenes,
        attributes: [
            'id',
            'orden_id',
            'producto_id',
            'cantidad',
            'precio_unitario',
            'comentario',
            'cantidad_recibido',
            'cantidad_preparando',
            'cantidad_terminado',
            'cantidad_enviado'
        ],
        include: [{ association: 'Producto', attributes: ['nombre', 'zona'], paranoid: false }]
    });
    const lineasDeJuegos = await ContenedorJuego.findAll({
        ...deLasOrdenes,
        attributes: [
            'id',
            'orden_id',
            'juego_id',
            'tipo',
            'cantidad',
            'precio_unitario',
            'comentario',
            'hora_inicio',
            'hora_fin'
        ],
        include: [{ association: 'Juego', attributes: ['nombre'], paranoid: false }]
    });
    const cobros = await Cobro.findAll({
        ...deLasOrdenes,
        attributes: ['id', 'orden_id'],
        include: [{ association: 'pagos', attributes: ['cantidad'] }]
    });
    const itemsCobrados = await CobroItem.findAll({
        where: { cobro_id: cobros.map((c) => c.id) },
        attributes: ['id', 'cobro_id', 'contenedor_producto_id', 'contenedor_juego_id', 'cantidad'],
        transaction
    });
    // Por orden (o por cobro); la columna que agrupa no va en la foto, como no iba antes
    const agrupar = (lista, columna) => {
        const grupos = new Map();
        for (const fila of lista) {
            const { [columna]: clave, ...datos } = fila.get({ plain: true });
            if (!grupos.has(clave)) grupos.set(clave, []);
            grupos.get(clave).push(datos);
        }
        return grupos;
    };
    const productosPorOrden = agrupar(lineasDeProductos, 'orden_id');
    const juegosPorOrden = agrupar(lineasDeJuegos, 'orden_id');
    const cobrosPorOrden = agrupar(cobros, 'orden_id');
    const itemsPorCobro = agrupar(itemsCobrados, 'cobro_id');
    const porOrden = Map.groupBy(
        await descuentosDeOrdenes(
            filas.map((o) => o.id),
            transaction
        ),
        (d) => d.orden_id
    );
    const impresas = await impresasPorLinea(
        lineasDeProductos.map((linea) => linea.id),
        transaction
    );
    // #316: la caja no ofrece sin internet lo que el servidor rechazaría al subir: quitar un canje de
    // Dragomonedas, o descontar y quitar unidades que alguien ya pagó en la cuenta por ítems (#36)
    const canjes = new Set(
        await descuentosConCanje(
            [...porOrden.values()].flat().map((d) => d.id),
            transaction
        )
    );
    return filas.map((fila) => {
        const { Mesa, ...orden } = fila.get({ plain: true });
        const lineasProducto = productosPorOrden.get(orden.id) ?? [];
        const lineasJuego = juegosPorOrden.get(orden.id) ?? [];
        const cobrosDeLaOrden = cobrosPorOrden.get(orden.id) ?? [];
        const items = cobrosDeLaOrden.flatMap((c) => itemsPorCobro.get(c.id) ?? []);
        const pagadas = (columna, id) =>
            items.filter((i) => i[columna] === id).reduce((suma, i) => suma + i.cantidad, 0);
        const descuentos = (porOrden.get(orden.id) ?? []).map((d) => ({ ...d, es_canje: canjes.has(d.id) }));
        const { total } = calcularTotales({
            lineas: lineasDeTotal(lineasProducto, lineasJuego),
            descuentos: descuentos.map(descuentoDeTotal)
        });
        const pagado = cobrosDeLaOrden
            .flatMap((c) => c.pagos)
            .reduce((suma, pago) => suma + aCentavos(pago.cantidad), 0);
        // #293 (RF-15): lo impreso sale del historial de impresiones. Enviado no equivale a impreso.
        const productos = lineasProducto.map((linea) => ({
            ...linea,
            cantidad_impresa: impresas.get(linea.id) ?? 0,
            cantidad_pagada: pagadas('contenedor_producto_id', linea.id)
        }));
        const juegos = lineasJuego.map((linea) => ({
            ...linea,
            cantidad_pagada: pagadas('contenedor_juego_id', linea.id)
        }));
        return {
            ...orden,
            mesa_numero: Mesa?.numero ?? null,
            productos,
            juegos,
            descuentos,
            total: aBs(total),
            pagado: aBs(pagado)
        };
    });
}

// #552: las órdenes que siguen en conflicto, para que la caja deje de avisar de las ya resueltas. Solo su referencia
async function ordenesEnConflicto(transaction) {
    const filas = await OperacionSinConexion.findAll({
        where: { estado: 'CONFLICTO' },
        attributes: ['orden_ref'],
        group: ['orden_ref'],
        order: [['orden_ref', 'ASC']],
        raw: true,
        transaction
    });
    return filas.map((fila) => fila.orden_ref);
}

async function foto({ id, nombre }) {
    return sequelize.transaction(
        { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true },
        async (transaction) => {
            // Sequelize 6 usa readOnly para elegir conexión. PostgreSQL también debe impedir escrituras.
            await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
            const hora_servidor = new Date().toISOString();
            const productos = await Producto.findAll({
                transaction,
                where: { activado: true },
                attributes: ['id', 'nombre', 'zona', 'precio', 'estado']
            });
            const juegos = await Juego.findAll({
                transaction,
                where: { activado: true },
                attributes: ['id', 'nombre', 'tamano_id'],
                include: [{ association: 'tamano', attributes: ['precio'] }]
            });
            const tamanos = await TamanoJuego.findAll({
                transaction,
                where: { activo: true },
                attributes: ['id', 'nombre', 'precio', 'color']
            });
            const pisos = await Piso.findAll({
                transaction,
                where: { activo: true },
                attributes: ['id', 'nombre', 'numero']
            });
            const mesas = await Mesa.findAll({
                transaction,
                where: { activo: true },
                attributes: ['id', 'nombre', 'numero', 'piso_id', 'estado']
            });
            await etiquetarMesas(mesas, { transaction });
            const configuracion = await valoresDelCobro(transaction);
            const jornada = await Jornada.findOne({
                transaction,
                where: { cerrada_en: null },
                attributes: ['id', 'fecha', 'abierta_en']
            });
            const ordenes = await ordenesAbiertas(transaction);
            const conflictos = await ordenesEnConflicto(transaction);
            return {
                productos,
                juegos,
                tamanos,
                pisos,
                mesas,
                configuracion,
                jornada,
                ordenes,
                ordenes_en_conflicto: conflictos,
                empleado: { id, nombre },
                hora_servidor
            };
        }
    );
}

module.exports = { salud, foto };
