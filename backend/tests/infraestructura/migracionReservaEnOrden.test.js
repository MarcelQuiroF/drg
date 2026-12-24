'use strict';

// Migración de la reserva en la orden (#250) con datos, no solo en una base vacía: up → down → up sin
// perder órdenes ni reservas. El down pierde de qué reserva vino cada orden (lo dice la migración y el
// PR); después de volver a subir, esas órdenes quedan sin reserva, como las de antes del cambio.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir
// la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { Cliente, sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261216130000-agregar-reserva-a-orden');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeColumna = async () =>
    (await filas("SELECT 1 FROM information_schema.columns WHERE table_name = 'orden' AND column_name = 'reserva_id'"))
        .length === 1;
const existeIndice = async () =>
    (await filas("SELECT 1 FROM pg_indexes WHERE indexname = 'orden_una_por_reserva'")).length === 1;

const ORDENES = 'SELECT id, mesa_id, total, finalizado, modo_juegos FROM orden ORDER BY id';
const RESERVAS = 'SELECT id, mesa_id, estado, hora FROM reserva ORDER BY id';

let mesero;
let ordenConReserva;
let reserva;
let ordenesAntes;
let reservasAntes;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    const cliente = await Cliente.create({ nombre: 'Cliente de la migración', telefono: '70002501' });
    const mesa = await mesaLibre();
    const resReserva = await mesero.post('/reservas').send({
        cliente_id: cliente.id,
        mesa_id: mesa.id,
        hora: new Date(Date.now() + 15 * 60 * 1000).toISOString()
    });
    expect(resReserva.status).toBe(201);
    reserva = resReserva.body;
    const resOrden = await mesero.post('/ordenes').send({ mesa_id: mesa.id, reserva_id: reserva.id });
    expect(resOrden.status).toBe(201);
    ordenConReserva = resOrden.body.orden;
    expect(ordenConReserva.reserva_id).toBe(reserva.id);
    // Y una orden sin reserva
    expect((await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).status).toBe(201);

    ordenesAntes = await filas(ORDENES);
    reservasAntes = await filas(RESERVAS);
});

describe('down', () => {
    test('quita la columna y el índice sin perder órdenes ni reservas', async () => {
        await migracion.down(qi, Sequelize);

        expect(await existeColumna()).toBe(false);
        expect(await existeIndice()).toBe(false);
        expect(await filas(ORDENES)).toEqual(ordenesAntes);
        expect(await filas(RESERVAS)).toEqual(reservasAntes);
    });
});

describe('up otra vez', () => {
    test('las órdenes y reservas siguen iguales; las órdenes quedan sin reserva (no se adivina por mesa y hora)', async () => {
        await migracion.up(qi, Sequelize);

        expect(await existeColumna()).toBe(true);
        expect(await existeIndice()).toBe(true);
        expect(await filas(ORDENES)).toEqual(ordenesAntes);
        expect(await filas(RESERVAS)).toEqual(reservasAntes);
        expect(await filas('SELECT DISTINCT reserva_id FROM orden')).toEqual([{ reserva_id: null }]);
        // La reserva sigue en LLEGO: el down no toca las reservas
        expect((await filas('SELECT estado FROM reserva WHERE id = :id', { id: reserva.id }))[0].estado).toBe('LLEGO');
    });

    test('vuelven la clave foránea y el índice único: la orden puede guardar su reserva otra vez, una sola vez', async () => {
        const poner = (ordenId) =>
            sequelize.query('UPDATE orden SET reserva_id = :reservaId WHERE id = :ordenId', {
                replacements: { ordenId, reservaId: reserva.id }
            });
        await poner(ordenConReserva.id);
        const otra = ordenesAntes.find((o) => o.id !== ordenConReserva.id);
        await expect(poner(otra.id)).rejects.toMatchObject({
            parent: { constraint: 'orden_una_por_reserva' }
        });
        await expect(
            sequelize.query('UPDATE orden SET reserva_id = 2147483647 WHERE id = :id', {
                replacements: { id: otra.id }
            })
        ).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
    });
});
