'use strict';

// Migración de la hora del cambio de cantidad (#322) con datos: down → up sin perder ni cambiar líneas.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir la
// migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { sequelize, Orden, Producto, Juego, ContenedorProducto, ContenedorJuego } = require('../../src/models');
const { mesaLibre } = require('../soporte/datos');
const migracion = require('../../src/migrations/20261223100000-agregar-hora-del-cambio-de-cantidad');

const qi = sequelize.getQueryInterface();
const TABLAS = ['contenedor_juego', 'contenedor_producto'];
const filas = async (sql) => (await sequelize.query(sql))[0];
const conColumna = async () =>
    (
        await filas(
            "SELECT table_name FROM information_schema.columns WHERE column_name = 'cantidad_cambiada_en' ORDER BY 1"
        )
    ).map((c) => c.table_name);
// Todas las columnas menos la nueva
const lineas = (tabla) =>
    filas(`SELECT to_jsonb(l) - 'cantidad_cambiada_en' AS linea FROM ${tabla} l ORDER BY id`).then((r) =>
        r.map((f) => f.linea)
    );

let antes;
let cambiada;

beforeAll(async () => {
    const orden = await Orden.create({ mesa_id: (await mesaLibre()).id, total: 0, finalizado: false });
    const deProducto = { orden_id: orden.id, producto_id: (await Producto.findOne()).id, precio_unitario: 10 };
    cambiada = await ContenedorProducto.create({ ...deProducto, cantidad: 2 });
    await cambiada.update({ cantidad: 3 });
    await (await ContenedorProducto.create({ ...deProducto, cantidad: 1 })).destroy();
    await ContenedorJuego.create({
        orden_id: orden.id,
        juego_id: (await Juego.findOne()).id,
        precio_unitario: 5,
        cantidad: 1,
        hora_inicio: '10:00:00'
    });
    antes = await Promise.all(TABLAS.map(lineas));
    expect(antes.map((l) => l.length > 0)).toEqual([true, true]);
});

test('el modelo guarda la hora solo cuando cambia la cantidad', async () => {
    const hora = cambiada.cantidad_cambiada_en;
    expect(hora).toBeInstanceOf(Date);
    await cambiada.update({ cantidad: 3, comentario: 'Sin azúcar', cantidad_preparando: 1 });
    expect((await cambiada.reload()).cantidad_cambiada_en).toEqual(hora);
    antes = await Promise.all(TABLAS.map(lineas));
});

test('down quita las columnas y no cambia ninguna línea', async () => {
    await migracion.down(qi, Sequelize);
    expect(await conColumna()).toEqual([]);
    expect(await Promise.all(TABLAS.map(lineas))).toEqual(antes);
});

test('up otra vez deja las líneas que ya existían iguales y sin hora', async () => {
    await migracion.up(qi, Sequelize);
    expect(await conColumna()).toEqual(TABLAS);
    expect(await Promise.all(TABLAS.map(lineas))).toEqual(antes);
    for (const tabla of TABLAS) {
        expect(await filas(`SELECT id FROM ${tabla} WHERE cantidad_cambiada_en IS NOT NULL`)).toEqual([]);
    }
});
