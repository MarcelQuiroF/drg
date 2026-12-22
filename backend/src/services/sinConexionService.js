'use strict';

const { Transaction } = require('sequelize');
const { sequelize, Producto, Juego, TamanoJuego, Piso, Mesa, Jornada, Orden } = require('../models');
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
    // separate carga cada colección para todas las órdenes sin multiplicar líneas por pagos.
    const filas = await Orden.findAll({
        transaction,
        where: { finalizado: false },
        attributes: ['id', 'mesa_id', 'modo_juegos', 'precio_entrada', 'createdAt'],
        include: [
            { association: 'Mesa', attributes: ['numero'], paranoid: false },
            {
                association: 'ContenedorProductos',
                separate: true,
                attributes: [
                    'id',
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
            },
            {
                association: 'ContenedorJuegos',
                separate: true,
                attributes: [
                    'id',
                    'juego_id',
                    'tipo',
                    'cantidad',
                    'precio_unitario',
                    'comentario',
                    'hora_inicio',
                    'hora_fin'
                ],
                include: [{ association: 'Juego', attributes: ['nombre'], paranoid: false }]
            },
            {
                association: 'Cobros',
                separate: true,
                attributes: ['id'],
                include: [
                    { association: 'pagos', attributes: ['cantidad'] },
                    {
                        association: 'items',
                        separate: true,
                        attributes: ['id', 'cobro_id', 'contenedor_producto_id', 'contenedor_juego_id', 'cantidad']
                    }
                ]
            }
        ]
    });
    const porOrden = Map.groupBy(
        await descuentosDeOrdenes(
            filas.map((o) => o.id),
            transaction
        ),
        (d) => d.orden_id
    );
    const impresas = await impresasPorLinea(
        filas.flatMap((o) => o.ContenedorProductos.map((linea) => linea.id)),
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
        const { Mesa, ContenedorProductos, ContenedorJuegos, Cobros, ...orden } = fila.get({ plain: true });
        const items = Cobros.flatMap((c) => c.items);
        const pagadas = (columna, id) =>
            items.filter((i) => i[columna] === id).reduce((suma, i) => suma + i.cantidad, 0);
        const descuentos = (porOrden.get(orden.id) ?? []).map((d) => ({ ...d, es_canje: canjes.has(d.id) }));
        const { total } = calcularTotales({
            lineas: lineasDeTotal(ContenedorProductos, ContenedorJuegos),
            descuentos: descuentos.map(descuentoDeTotal)
        });
        const pagado = Cobros.flatMap((c) => c.pagos).reduce((suma, pago) => suma + aCentavos(pago.cantidad), 0);
        // #293 (RF-15): lo impreso sale del historial de impresiones. Enviado no equivale a impreso.
        const productos = ContenedorProductos.map((linea) => ({
            ...linea,
            cantidad_impresa: impresas.get(linea.id) ?? 0,
            cantidad_pagada: pagadas('contenedor_producto_id', linea.id)
        }));
        const juegos = ContenedorJuegos.map((linea) => ({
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
            const configuracion = await valoresDelCobro(transaction);
            const jornada = await Jornada.findOne({
                transaction,
                where: { cerrada_en: null },
                attributes: ['id', 'fecha', 'abierta_en']
            });
            const ordenes = await ordenesAbiertas(transaction);
            return {
                productos,
                juegos,
                tamanos,
                pisos,
                mesas,
                configuracion,
                jornada,
                ordenes,
                empleado: { id, nombre },
                hora_servidor
            };
        }
    );
}

module.exports = { salud, foto };
