'use strict';

// Migración del valor de la Dragomoneda y del tope por número (#382) con datos: up → down → up sin perder canjes ni
// totales, y sin pisar un tope que el administrador ya cambió. Jest corre los archivos de a uno, así que este puede
// bajarla y volver a subirla; la deja migrada.
const { randomUUID } = require('crypto');
const { comoRol } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261224130000-fijar-valor-de-dragomoneda');

const TOPE = 'puntos_max_por_numero';
const VALOR = 'puntos_valor_bs';
const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const valorDe = async (clave) =>
    (await filas('SELECT valor FROM configuracion WHERE clave = :clave', { clave }))[0]?.valor ?? null;
const lasDemas = () =>
    filas('SELECT * FROM configuracion WHERE clave NOT IN (:claves) ORDER BY clave', { claves: [TOPE, VALOR] });
const dinero = async () => ({
    ordenes: await filas('SELECT id, total FROM orden ORDER BY id'),
    descuentos: await filas('SELECT id, monto, porcentaje FROM descuento ORDER BY id'),
    saldos: await filas('SELECT id, puntos FROM cliente ORDER BY id'),
    movimientos: await filas('SELECT id, puntos, saldo_resultante FROM movimiento_puntos ORDER BY id')
});

let admin;
let consola;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    // Una orden con un canje ya hecho: 2 cafés de 18 Bs menos una moneda de 20
    const telefono = '74950001';
    await admin
        .post('/puntos/ajustes')
        .send({ clave: randomUUID(), telefono, puntos: 3, motivo: 'Prueba' })
        .expect(201);
    const orden = (await admin.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
    const cappuccino = await producto('Cappuccino');
    await admin
        .post('/ordenes-productos')
        .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 2 })
        .expect(201);
    const canje = await admin
        .post(`/ordenes/${orden.id}/canjes`)
        .send({ clave: randomUUID(), telefono, puntos: 1, comentario: 'Canje' })
        .expect(201);
    expect(canje.body.total).toBe(16);
});

beforeEach(() => {
    consola = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => consola.mockRestore());

test('up → down → up: 100 pasa a 5 y vuelve, la clave del valor se quita y se pone, y ningún canje cambia', async () => {
    const [demas, antes] = [await lasDemas(), await dinero()];
    expect([await valorDe(VALOR), await valorDe(TOPE)]).toEqual(['20.00', '5']);

    await migracion.down(qi);
    expect([await valorDe(VALOR), await valorDe(TOPE)]).toEqual([null, '100']);
    expect(await dinero()).toEqual(antes);

    await migracion.up(qi);
    expect([await valorDe(VALOR), await valorDe(TOPE)]).toEqual(['20.00', '5']);
    expect(await dinero()).toEqual(antes);
    expect(await lasDemas()).toEqual(demas);
    expect(consola).not.toHaveBeenCalledWith(expect.stringContaining('se queda en'));
});

test('un tope que eligió el administrador no se pisa, ni siquiera si eligió 100, y la consola lo avisa', async () => {
    await admin.put('/puntos/configuracion').send({ max_por_numero: 100 }).expect(200);
    await migracion.up(qi);
    expect(await valorDe(TOPE)).toBe('100');
    expect(consola).toHaveBeenCalledWith(expect.stringContaining('se queda en 100'));

    await admin.put('/puntos/configuracion').send({ max_por_numero: 5 }).expect(200);
    await migracion.down(qi);
    expect(await valorDe(TOPE)).toBe('5');
    await migracion.up(qi);
    expect(await valorDe(TOPE)).toBe('5');
});

test('un valor que ya cambió el administrador no se pisa al volver a subir; al bajar se va con su historial', async () => {
    await admin.put('/puntos/configuracion').send({ valor_bs: '12.50' }).expect(200);
    await migracion.up(qi);
    expect(await valorDe(VALOR)).toBe('12.50');
    const cambios = await admin.get('/configuracion/cambios').expect(200);
    expect(cambios.body[0]).toMatchObject({ clave: VALOR, valor_anterior: '20.00', valor_nuevo: '12.50' });

    await migracion.down(qi);
    expect(await filas('SELECT 1 FROM configuracion_cambio WHERE clave = :clave', { clave: VALOR })).toEqual([]);
    await migracion.up(qi);
    expect(await valorDe(VALOR)).toBe('20.00');
});
