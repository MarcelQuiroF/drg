'use strict';

// Migración de quién abrió la orden (#46, caso QA3) con datos, no solo en una base vacía: up → down → up sin perder
// órdenes. El down pierde quién abrió cada una (lo dice la migración y el PR); después de volver a subir
// quedan sin ese dato, como las de antes del cambio.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir
// la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { comoRol, cobrarEnEfectivo, USUARIOS } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { Empleado, sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261224110000-agregar-abierta-por-a-orden');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeColumna = async () =>
    (await filas("SELECT 1 FROM information_schema.columns WHERE table_name = 'orden' AND column_name = 'abierta_por'"))
        .length === 1;
const existeIndice = async () =>
    (await filas("SELECT 1 FROM pg_indexes WHERE indexname = 'orden_abierta_por'")).length === 1;

const ORDENES = 'SELECT id, mesa_id, total, finalizado, cobrada_en, "createdAt", "updatedAt" FROM orden ORDER BY id';
const COBROS = 'SELECT id, orden_id, registrado_por FROM cobro ORDER BY id';

let cobrada;
let meseroId;
let ordenesAntes;
let cobrosAntes;

beforeAll(async () => {
    const mesero = await comoRol('MESERO');
    meseroId = (await Empleado.findOne({ where: { ci: USUARIOS.MESERO.ci } })).id;
    const abrir = async () =>
        (
            await mesero
                .post('/ordenes')
                .send({ mesa_id: (await mesaLibre()).id })
                .expect(201)
        ).body.orden;
    cobrada = await abrir();
    const { id: juegoId } = await juego('Catan');
    await mesero.post('/ordenes-juegos').send({ orden_id: cobrada.id, juego_id: juegoId, cantidad: 1 }).expect(201);
    expect((await cobrarEnEfectivo(mesero, cobrada.id)).status).toBe(201);
    await abrir();
    expect(await filas('SELECT DISTINCT abierta_por FROM orden')).toEqual([{ abierta_por: meseroId }]);

    ordenesAntes = await filas(ORDENES);
    cobrosAntes = await filas(COBROS);
});

test('down: quita la columna y el índice sin perder órdenes ni cobros', async () => {
    await migracion.down(qi, Sequelize);

    expect(await existeColumna()).toBe(false);
    expect(await existeIndice()).toBe(false);
    expect(await filas(ORDENES)).toEqual(ordenesAntes);
    expect(await filas(COBROS)).toEqual(cobrosAntes);
});

test('up otra vez: las órdenes que ya estaban quedan en NULL, no se deduce de quién cobró', async () => {
    await migracion.up(qi, Sequelize);

    expect(await existeColumna()).toBe(true);
    expect(await existeIndice()).toBe(true);
    expect(await filas(ORDENES)).toEqual(ordenesAntes);
    expect(await filas(COBROS)).toEqual(cobrosAntes);
    expect(await filas('SELECT DISTINCT abierta_por FROM orden')).toEqual([{ abierta_por: null }]);
});

test('vuelve la clave foránea: el empleado tiene que existir y no se borra si abrió una orden', async () => {
    const poner = (empleadoId) =>
        sequelize.query('UPDATE orden SET abierta_por = :empleadoId WHERE id = :id', {
            replacements: { empleadoId, id: cobrada.id }
        });
    await expect(poner(2147483647)).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
    await poner(meseroId);
    const [{ confdeltype: alBorrar }] = await filas(
        "SELECT confdeltype FROM pg_constraint WHERE conname = 'orden_abierta_por_fkey'"
    );
    expect(alBorrar).toBe('r'); // RESTRICT
});
