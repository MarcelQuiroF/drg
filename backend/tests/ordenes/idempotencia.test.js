'use strict';

// Claves de idempotencia al abrir una orden, prestar un juego y cobrar (#282, ADR-016 decisión 14).
// Casos IK1 a IK3. La misma clave con lo mismo es un reintento (200, repetido: true, sin crear nada);
// con otra cosa, 409 CLAVE_USADA; sin clave, todo como antes. Las carreras usan repetirCarrera: el
// primer par de pedidos de un archivo casi nunca se cruza, así que una sola ronda no prueba nada.
const crypto = require('crypto');
const { comoRol } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { Cobro, ContenedorJuego, ContenedorTransaccion, Orden } = require('../../src/models');

let mesero;
let cajero;
let admin;
let catan;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    catan = await juego('Catan'); // tamaño Grande: 25 Bs
});

const nuevaClave = () => crypto.randomUUID();
const abrir = (api, mesa, clave) => api.post('/ordenes').send({ mesa_id: mesa.id, ...(clave ? { clave } : {}) });
const prestar = (orden, datos = {}) =>
    mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: catan.id, cantidad: 1, ...datos });
const cobrar = (api, orden, cuerpo) => api.post(`/ordenes/${orden.id}/cobros`).send(cuerpo);
const efectivo = (monto) => ({ tipo: 'EFECTIVO', monto });
const qr = (monto) => ({ tipo: 'QR', monto });

// Una orden abierta con Catan (25 Bs), sin clave
async function ordenCon25() {
    const orden = (await abrir(mesero, await mesaLibre())).body.orden;
    expect((await prestar(orden)).status).toBe(201);
    return orden;
}

const ordenesDeLaMesa = (mesa) => Orden.count({ where: { mesa_id: mesa.id }, paranoid: false });
const prestamos = (orden) => ContenedorJuego.count({ where: { orden_id: orden.id } });
const cobros = (orden) => Cobro.count({ where: { orden_id: orden.id } });
const pagado = async (orden) => (await cajero.get(`/ordenes/${orden.id}/cuenta`)).body.pagado;

describe('IK1 · abrir una orden con clave', () => {
    test('el reintento con la misma clave responde 200 con la misma orden y no abre otra', async () => {
        const mesa = await mesaLibre();
        const clave = nuevaClave();

        const primera = await abrir(mesero, mesa, clave);
        expect(primera.status).toBe(201);
        expect(primera.body).toMatchObject({ repetido: false, orden: { mesa_id: mesa.id, clave } });

        const reintento = await abrir(mesero, mesa, clave.toUpperCase());
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, orden: { id: primera.body.orden.id } });
        expect(await ordenesDeLaMesa(mesa)).toBe(1);
    });

    test('la misma clave en otra mesa: 409 CLAVE_USADA y la otra mesa sigue libre', async () => {
        const clave = nuevaClave();
        expect((await abrir(mesero, await mesaLibre(), clave)).status).toBe(201);

        const otra = await mesaLibre();
        const res = await abrir(mesero, otra, clave);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CLAVE_USADA');
        expect(await ordenesDeLaMesa(otra)).toBe(0);
    });

    test('el reintento responde la orden aunque ya se haya cobrado', async () => {
        const mesa = await mesaLibre();
        const clave = nuevaClave();
        const orden = (await abrir(mesero, mesa, clave)).body.orden;
        expect((await prestar(orden)).status).toBe(201);
        expect((await cobrar(cajero, orden, { pagos: [efectivo(25)] })).status).toBe(201);

        const reintento = await abrir(mesero, mesa, clave);
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, orden: { id: orden.id, finalizado: true } });
        expect(await ordenesDeLaMesa(mesa)).toBe(1);
    });

    test('sin clave funciona como siempre: la segunda vez la mesa está ocupada', async () => {
        const mesa = await mesaLibre();
        const primera = await abrir(mesero, mesa);
        expect(primera.status).toBe(201);
        expect(primera.body.orden.clave).toBeNull();
        expect((await abrir(mesero, mesa)).status).toBe(409);
    });

    test('una clave que no es UUID: 400', async () => {
        const res = await abrir(mesero, await mesaLibre(), 'no-es-uuid');
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/UUID/);
    });

    test('carrera: dos pedidos a la vez con la misma clave abren una sola orden', async () => {
        const mesas = [];
        const estados = await repetirCarrera(5, () => {
            const mesa = mesaLibre();
            const clave = nuevaClave();
            const pedido = async () => abrir(mesero, await mesa, clave);
            mesas.push(mesa);
            return [pedido(), pedido()];
        });
        expect(estados).toEqual(Array(5).fill([200, 201]));
        for (const mesa of mesas) expect(await ordenesDeLaMesa(await mesa)).toBe(1);
    });
});

describe('IK2 · prestar un juego con clave', () => {
    test('el reintento responde 200 con el mismo préstamo y el total no cambia', async () => {
        const orden = (await abrir(mesero, await mesaLibre())).body.orden;
        const clave = nuevaClave();

        const primera = await prestar(orden, { clave });
        expect(primera.status).toBe(201);
        expect(primera.body).toMatchObject({ repetido: false, clave, Juego: { nombre: 'Catan' } });

        const reintento = await prestar(orden, { clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, id: primera.body.id, Juego: { nombre: 'Catan' } });
        expect(await prestamos(orden)).toBe(1);
        expect((await cajero.get(`/ordenes/${orden.id}/cuenta`)).body.total).toBe(25);
    });

    test('la misma clave con otra cantidad, otro juego u otra orden: 409 CLAVE_USADA, sin prestar', async () => {
        const orden = (await abrir(mesero, await mesaLibre())).body.orden;
        const otra = (await abrir(mesero, await mesaLibre())).body.orden;
        const clave = nuevaClave();
        expect((await prestar(orden, { clave })).status).toBe(201);

        const kittens = await juego('Exploding Kittens');
        for (const [ordenDelPedido, datos] of [
            [orden, { clave, cantidad: 2 }],
            [orden, { clave, juego_id: kittens.id }],
            [otra, { clave }]
        ]) {
            const res = await prestar(ordenDelPedido, datos);
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('CLAVE_USADA');
        }
        expect(await prestamos(orden)).toBe(1);
        expect(await prestamos(otra)).toBe(0);
    });

    test('el reintento responde el préstamo aunque la orden ya se haya cobrado', async () => {
        const orden = (await abrir(mesero, await mesaLibre())).body.orden;
        const clave = nuevaClave();
        expect((await prestar(orden, { clave })).status).toBe(201);
        expect((await cobrar(cajero, orden, { pagos: [efectivo(25)] })).status).toBe(201);

        const reintento = await prestar(orden, { clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body.repetido).toBe(true);
        // Sin clave, la orden cobrada sigue rechazando préstamos
        expect((await prestar(orden)).status).toBe(409);
    });

    test('carrera: dos pedidos a la vez con la misma clave prestan una sola vez', async () => {
        const orden = (await abrir(mesero, await mesaLibre())).body.orden;
        const estados = await repetirCarrera(5, () => {
            const clave = nuevaClave();
            return [prestar(orden, { clave }), prestar(orden, { clave })];
        });
        expect(estados).toEqual(Array(5).fill([200, 201]));
        expect(await prestamos(orden)).toBe(5);
        expect((await cajero.get(`/ordenes/${orden.id}/cuenta`)).body.total).toBe(125);
    });
});

describe('IK3 · cobrar con clave', () => {
    test('un cobro parcial repetido no se cobra dos veces', async () => {
        const orden = await ordenCon25();
        const clave = nuevaClave();

        const primera = await cobrar(cajero, orden, { pagos: [efectivo(10)], clave });
        expect(primera.status).toBe(201);
        expect(primera.body).toMatchObject({ repetido: false, cuenta: { pagado: 10, falta: 15 } });

        const reintento = await cobrar(cajero, orden, { pagos: [efectivo(10)], clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({
            repetido: true,
            message: 'El cobro ya estaba registrado.',
            cobro: { id: primera.body.cobro.id, monto: 10, pagos: [efectivo(10)] },
            cuenta: { estado: 'PARCIAL', pagado: 10, falta: 15 }
        });
        expect(await cobros(orden)).toBe(1);
        expect(await ContenedorTransaccion.count({ where: { orden_id: orden.id } })).toBe(1);
    });

    test('los mismos pagos en otro orden son el mismo cobro', async () => {
        const orden = await ordenCon25();
        const clave = nuevaClave();
        expect((await cobrar(cajero, orden, { pagos: [qr(5), efectivo(5)], clave })).status).toBe(201);
        const reintento = await cobrar(cajero, orden, { pagos: [efectivo('5.00'), qr(5)], clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body.cobro.pagos).toEqual([qr(5), efectivo(5)]);
        expect(await pagado(orden)).toBe(10);
    });

    test('la misma clave con otro monto, otra orden u otra persona: 409 CLAVE_USADA, sin cobrar', async () => {
        const orden = await ordenCon25();
        const otra = await ordenCon25();
        const clave = nuevaClave();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(10)], clave })).status).toBe(201);

        for (const [api, ordenDelCobro, pagos] of [
            [cajero, orden, [efectivo(11)]],
            [cajero, orden, [qr(10)]],
            [cajero, otra, [efectivo(10)]],
            [admin, orden, [efectivo(10)]]
        ]) {
            const res = await cobrar(api, ordenDelCobro, { pagos, clave });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('CLAVE_USADA');
        }
        expect(await pagado(orden)).toBe(10);
        expect(await pagado(otra)).toBe(0);
    });

    test('el reintento del cobro que cerró la orden responde repetido, no "la orden ya está cobrada"', async () => {
        const orden = await ordenCon25();
        const clave = nuevaClave();
        const primera = await cobrar(cajero, orden, { pagos: [efectivo(25)], clave });
        expect(primera.status).toBe(201);
        expect(primera.body.cuenta.estado).toBe('COBRADA');

        const reintento = await cobrar(cajero, orden, { pagos: [efectivo(25)], clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, cobro: { id: primera.body.cobro.id } });
        expect(await cobros(orden)).toBe(1);
        // Sin clave, la orden cobrada sigue rechazando cobros
        expect((await cobrar(cajero, orden, { pagos: [efectivo(1)] })).status).toBe(409);
    });

    test('el reintento de un cobro anulado lo devuelve marcado como anulado y no vuelve a cobrar', async () => {
        const orden = await ordenCon25();
        const clave = nuevaClave();
        const primera = await cobrar(cajero, orden, { pagos: [efectivo(10)], clave });
        expect((await admin.delete(`/ordenes/${orden.id}/cobros/${primera.body.cobro.id}`)).status).toBe(200);

        const reintento = await cobrar(cajero, orden, { pagos: [efectivo(10)], clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({
            repetido: true,
            cobro: { id: primera.body.cobro.id, anulado: true, pagos: [efectivo(10)] },
            cuenta: { pagado: 0, falta: 25 }
        });
        expect(await cobros(orden)).toBe(0);
    });

    test('cerrar sin pago no lleva clave: 400', async () => {
        const orden = await ordenCon25();
        const res = await cobrar(cajero, orden, { pagos: [], clave: nuevaClave() });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/sin pago no lleva clave/);
    });

    test('una clave que no es UUID: 400', async () => {
        const orden = await ordenCon25();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(5)], clave: 123 })).status).toBe(400);
        expect(await cobros(orden)).toBe(0);
    });

    test('carrera: dos cobros parciales a la vez con la misma clave cobran una sola vez', async () => {
        const orden = await ordenCon25();
        const estados = await repetirCarrera(5, () => {
            const clave = nuevaClave();
            return [1, 2].map(() => cobrar(cajero, orden, { pagos: [efectivo(4)], clave }));
        });
        expect(estados).toEqual(Array(5).fill([200, 201]));
        expect(await cobros(orden)).toBe(5);
        expect(await pagado(orden)).toBe(20);
    });

    test('carrera: el cobro que cierra la orden, dos veces a la vez con la misma clave', async () => {
        const estados = await repetirCarrera(5, () => {
            const orden = ordenCon25();
            const clave = nuevaClave();
            const pedido = async () => cobrar(cajero, await orden, { pagos: [efectivo(25)], clave });
            return [pedido(), pedido()];
        });
        expect(estados).toEqual(Array(5).fill([200, 201]));
    });
});
