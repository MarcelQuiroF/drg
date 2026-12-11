'use strict';

// Migración del pedido por lote (#202) con datos, no solo en una base vacía: up → down → up sin perder
// líneas ni cambiar totales. Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo
// puede bajar y volver a subir la migración; la deja migrada, como estaba.
const { randomUUID } = require('crypto');
const { Sequelize } = require('sequelize');
const { comoRol, comoRolEnPedidos } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261211100000-crear-pedido');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeTabla = async (tabla) =>
    (await filas('SELECT 1 FROM information_schema.tables WHERE table_name = :tabla', { tabla })).length === 1;
const existeColumna = async (tabla, columna) =>
    (
        await filas('SELECT 1 FROM information_schema.columns WHERE table_name = :tabla AND column_name = :columna', {
            tabla,
            columna
        })
    ).length === 1;

// Las líneas y los totales tal como los ve la caja (sin la columna pedido_id, que el down quita)
const lineas = () =>
    filas(
        `SELECT id, orden_id, producto_id, cantidad, cantidad_recibido, precio_unitario::text AS precio, comentario
         FROM contenedor_producto ORDER BY id`
    );
const totales = () => filas('SELECT id, total::text AS total FROM orden ORDER BY id');

let mesero;
let ordenId;
let lineasAntes;
let totalesAntes;

beforeAll(async () => {
    // Una orden con una línea de la web y un pedido de la PWA de dos líneas
    const web = await comoRol('MESERO');
    mesero = await comoRolEnPedidos('MESERO');
    const [cappuccino, sandwich] = [await producto('Cappuccino'), await producto('Sandwich de Pollo')];
    ordenId = (await web.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden.id;
    await web.post('/ordenes-productos').send({ orden_id: ordenId, producto_id: sandwich.id, cantidad: 1 });
    const pedido = await mesero.post(`/ordenes/${ordenId}/pedidos`).send({
        clave: randomUUID(),
        lineas: [
            { producto_id: cappuccino.id, cantidad: 2, comentario: 'sin azúcar' },
            { producto_id: sandwich.id, cantidad: 1, comentario: 'sin cebolla' }
        ]
    });
    expect(pedido.status).toBe(201);
    lineasAntes = await lineas();
    totalesAntes = await totales();
    expect(lineasAntes).toHaveLength(3);
    // 35 + 2 × 18 + 35 = 106
    expect(totalesAntes.find((o) => o.id === ordenId).total).toBe('106.00');
});

test('down quita la tabla y la columna, y deja las líneas y los totales como estaban', async () => {
    await migracion.down(qi, Sequelize);

    expect(await existeTabla('pedido')).toBe(false);
    expect(await existeColumna('contenedor_producto', 'pedido_id')).toBe(false);
    expect(await lineas()).toEqual(lineasAntes);
    expect(await totales()).toEqual(totalesAntes);
});

test('up vuelve a crear todo: las líneas viejas quedan sin pedido y se puede volver a pedir', async () => {
    await migracion.up(qi, Sequelize);

    expect(await existeTabla('pedido')).toBe(true);
    expect(await existeColumna('contenedor_producto', 'pedido_id')).toBe(true);
    expect(await filas("SELECT 1 FROM pg_constraint WHERE conname = 'pedido_clave_unica'")).toHaveLength(1);
    expect(await lineas()).toEqual(lineasAntes);
    expect(await filas('SELECT 1 FROM contenedor_producto WHERE pedido_id IS NOT NULL')).toHaveLength(0);

    const cuerpo = {
        clave: randomUUID(),
        lineas: [{ producto_id: (await producto('Cappuccino')).id, cantidad: 1 }]
    };
    expect((await mesero.post(`/ordenes/${ordenId}/pedidos`).send(cuerpo)).status).toBe(201);
    expect((await mesero.post(`/ordenes/${ordenId}/pedidos`).send(cuerpo)).status).toBe(200);
    expect((await totales()).find((o) => o.id === ordenId).total).toBe('124.00');
});
