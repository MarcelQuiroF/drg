'use strict';

// Migración del canje de Dragomonedas (#249) con datos, no solo en una base vacía: up → down → up sin
// perder operaciones ni cambiar saldos, y down se niega con un mensaje claro (sin cambiar nada) si ya hay
// canjes. También comprueba las reglas que pone en la base. Jest corre los archivos de a uno
// (maxWorkers: 1) y cada archivo empieza con la base recién sembrada, así que este archivo puede bajar
// y volver a subir la migración; la deja migrada.
const { randomUUID } = require('crypto');
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { comprobarSaldos } = require('../soporte/puntos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261216140000-agregar-canje-de-puntos');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeColumna = async () =>
    (
        await filas(
            "SELECT 1 FROM information_schema.columns WHERE table_name = 'operacion_puntos' AND column_name = 'descuento_id'"
        )
    ).length === 1;
const restricciones = async () =>
    (
        await filas(
            `SELECT conname FROM pg_constraint
             WHERE conrelid = 'operacion_puntos'::regclass AND contype = 'c' ORDER BY conname`
        )
    ).map((r) => r.conname);
const valorModoEntrada = async () =>
    (await filas("SELECT valor FROM configuracion WHERE clave = 'puntos_canje_modo_entrada'"))[0]?.valor ?? null;
const operacionesYSaldos = async () => ({
    operaciones: await filas('SELECT id, tipo, clave FROM operacion_puntos ORDER BY id'),
    saldos: await filas('SELECT id, telefono, puntos FROM cliente ORDER BY id')
});

let admin;
let cajero;
let orden;
let antes;

async function ordenConCafe() {
    const mesa = await mesaLibre();
    const nueva = (await cajero.post('/ordenes').send({ mesa_id: mesa.id })).body.orden;
    const cappuccino = await producto('Cappuccino');
    expect(
        (await cajero.post('/ordenes-productos').send({ orden_id: nueva.id, producto_id: cappuccino.id, cantidad: 1 }))
            .status
    ).toBe(201);
    return nueva;
}

const canjear = (ordenId, telefono, puntos) =>
    cajero.post(`/ordenes/${ordenId}/canjes`).send({
        clave: randomUUID(),
        comentario: 'Canje de Dragomonedas',
        telefono,
        puntos
    });

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    // Como en el local antes del canje: monedas dadas con ajustes y una orden con un descuento general
    for (const telefono of ['74900001', '74900002']) {
        const res = await admin
            .post('/puntos/ajustes')
            .send({ clave: randomUUID(), telefono, puntos: 20, motivo: 'Prueba de la migración' });
        expect(res.status).toBe(201);
    }
    orden = await ordenConCafe();
    expect(
        (await cajero.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 10, comentario: 'General' })).status
    ).toBe(200);
    // El administrador prendió el interruptor (y 5 monedas valen 1 Bs, para canjear en una cuenta chica)
    expect((await admin.put('/puntos/configuracion').send({ canje_modo_entrada: true, valor_bs: 0.2 })).status).toBe(
        200
    );
    antes = await operacionesYSaldos();
});

afterEach(comprobarSaldos);

describe('down sin canjes', () => {
    test('quita la columna, el tipo CANJE, sus reglas y la clave, sin perder operaciones ni cambiar saldos', async () => {
        await migracion.down(qi, Sequelize);

        expect(await existeColumna()).toBe(false);
        expect(await restricciones()).toEqual(
            expect.arrayContaining(['operacion_puntos_reversion_con_cobro_o_motivo', 'operacion_puntos_tipo'])
        );
        expect(await restricciones()).not.toContain('operacion_puntos_canje_con_descuento');
        expect(await valorModoEntrada()).toBeNull();
        expect(await operacionesYSaldos()).toEqual(antes);
        // El tipo CANJE ya no entra
        await expect(
            sequelize.query(
                `INSERT INTO operacion_puntos (clave, huella, tipo, "createdAt")
                 VALUES (:clave, repeat('a', 64), 'CANJE', now())`,
                { replacements: { clave: randomUUID() } }
            )
        ).rejects.toThrow(/operacion_puntos_tipo/);
    });
});

describe('up otra vez', () => {
    test('las operaciones y los saldos son los de antes; la clave vuelve apagada (valor de prueba)', async () => {
        await migracion.up(qi, Sequelize);

        expect(await existeColumna()).toBe(true);
        expect(await operacionesYSaldos()).toEqual(antes);
        expect(await valorModoEntrada()).toBe('0');
        const [{ conDescuento }] = await filas(
            'SELECT count(descuento_id)::int AS "conDescuento" FROM operacion_puntos'
        );
        expect(conDescuento).toBe(0);
    });

    test('después de up → down → up la API canjea', async () => {
        const res = await canjear(orden.id, '74900001', 5);
        expect(res.status).toBe(201);
        expect(res.body.canje).toMatchObject({ telefono: '74900001', puntos: 5, saldo: 15 });
    });
});

describe('down con canjes', () => {
    test('se niega con un mensaje claro y no cambia nada', async () => {
        const conCanje = await operacionesYSaldos();
        await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/hay 1 canje\(s\) de Dragomonedas/);
        expect(await existeColumna()).toBe(true);
        expect(await valorModoEntrada()).toBe('0');
        expect(await operacionesYSaldos()).toEqual(conCanje);
    });
});

describe('Reglas en la base', () => {
    // Inserta una operación a mano y deshace la transacción, pase o no la regla
    async function insertar(columnas) {
        const t = await sequelize.transaction();
        try {
            await sequelize.query(
                `INSERT INTO operacion_puntos (clave, huella, tipo, descuento_id, motivo, "createdAt")
                 VALUES (:clave, repeat('a', 64), :tipo, :descuento, :motivo, now())`,
                {
                    replacements: { clave: randomUUID(), descuento: null, motivo: null, ...columnas },
                    transaction: t
                }
            );
        } finally {
            await t.rollback();
        }
    }
    const descuentoDelCanje = async () =>
        (await filas("SELECT descuento_id FROM operacion_puntos WHERE tipo = 'CANJE' LIMIT 1"))[0].descuento_id;

    test('un CANJE sin descuento no pasa el CHECK', async () => {
        await expect(insertar({ tipo: 'CANJE' })).rejects.toThrow(/operacion_puntos_canje_con_descuento/);
    });

    test('un descuento solo va en un CANJE o en su REVERSION', async () => {
        const descuento = await descuentoDelCanje();
        await expect(insertar({ tipo: 'AJUSTE', descuento, motivo: 'x' })).rejects.toThrow(
            /operacion_puntos_descuento_solo_en_canje/
        );
        // La devolución dice de dónde viene con el descuento, sin cobro ni motivo
        await expect(insertar({ tipo: 'REVERSION', descuento })).resolves.toBeUndefined();
        await expect(insertar({ tipo: 'REVERSION' })).rejects.toThrow(/operacion_puntos_reversion_con_origen/);
    });

    test('un descuento tiene a lo más un canje (índice único)', async () => {
        const error = await insertar({ tipo: 'CANJE', descuento: await descuentoDelCanje() }).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.parent?.constraint).toBe('operacion_puntos_un_canje_por_descuento');
    });
});
