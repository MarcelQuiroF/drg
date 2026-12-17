'use strict';

// Migración de las claves de idempotencia (#282) con datos, no solo en una base vacía: up → down → up
// sin perder órdenes, préstamos ni cobros. También comprueba las reglas que pone en la base. Jest
// corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir la
// migración; la deja migrada.
const crypto = require('crypto');
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261217120000-agregar-claves-de-idempotencia');

const qi = sequelize.getQueryInterface();
const TABLAS = ['orden', 'contenedor_juego', 'cobro'];
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const columnas = async (tabla) =>
    (
        await filas(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = :tabla AND column_name IN ('clave', 'huella') ORDER BY column_name`,
            { tabla }
        )
    ).map((c) => c.column_name);
// Lo que no puede cambiar al bajar y subir: las filas de las tres tablas, sin las columnas nuevas
const datos = async () => ({
    ordenes: await filas('SELECT id, mesa_id, total, finalizado FROM orden ORDER BY id'),
    prestamos: await filas(
        'SELECT id, orden_id, juego_id, precio_unitario, cantidad FROM contenedor_juego ORDER BY id'
    ),
    cobros: await filas('SELECT id, orden_id, registrado_por FROM cobro ORDER BY id')
});

let antes;

beforeAll(async () => {
    const cajero = await comoRol('CAJERO');
    // Una orden con clave, un préstamo con clave y un cobro parcial con clave; otra orden sin claves
    for (const clave of [crypto.randomUUID(), null]) {
        const conClave = clave ? { clave } : {};
        const orden = (await cajero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id, ...conClave })).body.orden;
        const p = await cajero
            .post('/ordenes-juegos')
            .send({ orden_id: orden.id, juego_id: (await juego('Catan')).id, cantidad: 1, ...conClave });
        expect(p.status).toBe(201);
        const c = await cajero
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: 10 }], ...conClave });
        expect(c.status).toBe(201);
    }
    antes = await datos();
});

describe('Reglas en la base', () => {
    test.each(TABLAS)(
        '%s: la clave sin huella no pasa el CHECK; dos filas con la misma clave, el UNIQUE',
        async (tabla) => {
            const [{ id, clave }] = await filas(`SELECT id, clave FROM ${tabla} WHERE clave IS NOT NULL LIMIT 1`);
            const otra = (await filas(`SELECT id FROM ${tabla} WHERE clave IS NULL LIMIT 1`))[0].id;

            await expect(
                sequelize.query(`UPDATE ${tabla} SET huella = NULL WHERE id = :id`, { replacements: { id } })
            ).rejects.toThrow(new RegExp(`${tabla}_clave_con_huella`));
            await expect(
                sequelize.query(`UPDATE ${tabla} SET clave = :clave, huella = :huella WHERE id = :otra`, {
                    replacements: { clave, huella: 'a'.repeat(64), otra }
                })
            ).rejects.toMatchObject({
                name: 'SequelizeUniqueConstraintError',
                parent: { constraint: `${tabla}_clave_unica` }
            });
        }
    );
});

test('down quita las columnas y no pierde filas', async () => {
    await migracion.down(qi, Sequelize);
    for (const tabla of TABLAS) expect(await columnas(tabla)).toEqual([]);
    expect(await datos()).toEqual(antes);
});

test('up otra vez: las columnas vuelven, vacías, con las mismas filas', async () => {
    await migracion.up(qi, Sequelize);
    for (const tabla of TABLAS) {
        expect(await columnas(tabla)).toEqual(['clave', 'huella']);
        expect((await filas(`SELECT count(*)::int AS n FROM ${tabla} WHERE clave IS NOT NULL`))[0].n).toBe(0);
    }
    expect(await datos()).toEqual(antes);
});
