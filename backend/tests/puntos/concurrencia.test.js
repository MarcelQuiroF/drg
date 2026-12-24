'use strict';

// Dragomonedas con pedidos simultáneos (#164; plan de puntos v2, §12, pruebas 6 y 7): dos cajas que
// asignan al mismo número nuevo, una anulación que llega mientras se asignan los puntos del mismo
// cobro, reintentos que llegan juntos y dos ajustes que restan del mismo saldo. Cada prueba manda más
// pedidos a la vez que conexiones tiene el pool de Sequelize (5), como #124: así también se comprueba
// que los bloqueos no agotan el pool ni quedan en deadlock.
const { randomUUID } = require('crypto');
const { comoRol } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { Cliente, MovimientoPuntos, OperacionPuntos, sequelize } = require('../../src/models');
const { comprobarSaldos } = require('../soporte/puntos');

const PEDIDOS = 8;

let mesero;
let cajero;
let admin;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
});

afterEach(comprobarSaldos);

async function cobroNuevo() {
    const orden = (await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
    const cappuccino = await producto('Cappuccino');
    await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
    const res = await cajero.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 9 }] });
    expect(res.status).toBe(201);
    return { orden, cobro: res.body.cobro };
}

const cobros = (n) => Promise.all(Array.from({ length: n }, () => cobroNuevo()));
const cajas = (n) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? cajero : mesero));

const asignar = (api, cobroId, lineas, clave = randomUUID()) =>
    api.post('/puntos/asignaciones').send({ clave, cobro_id: cobroId, lineas });

test('6 · asignaciones a la vez (cobros distintos) al mismo número nuevo: un solo cliente y la suma', async () => {
    const todos = await cobros(PEDIDOS);
    const puntos = (i) => (i % 5) + 1; // hasta 5, el tope por número (#382)
    const respuestas = await Promise.all(
        todos.map(({ cobro }, i) => asignar(cajas(PEDIDOS)[i], cobro.id, [{ telefono: '72000001', puntos: puntos(i) }]))
    );
    expect(respuestas.map((r) => r.status)).toEqual(Array(PEDIDOS).fill(201));
    const clientes = await Cliente.findAll({ where: { telefono: '72000001' } });
    expect(clientes).toHaveLength(1);
    expect(clientes[0].puntos).toBe(todos.reduce((suma, _, i) => suma + puntos(i), 0));
});

test('6 · los mismos números nuevos en distinto orden, a la vez: todas terminan, sin deadlock', async () => {
    const todos = await cobros(PEDIDOS);
    const a = { telefono: '72000002', puntos: 1 };
    const b = { telefono: '72000003', puntos: 1 };
    const c = { telefono: '62000004', puntos: 1 };
    const respuestas = await Promise.all(
        todos.map(({ cobro }, i) => asignar(cajas(PEDIDOS)[i], cobro.id, i % 2 === 0 ? [a, b, c] : [c, b, a]))
    );
    expect(respuestas.map((r) => r.status)).toEqual(Array(PEDIDOS).fill(201));
    for (const { telefono } of [a, b, c]) {
        const clientes = await Cliente.findAll({ where: { telefono } });
        expect(clientes).toHaveLength(1);
        expect(clientes[0].puntos).toBe(PEDIDOS);
    }
});

test('7 · anular un cobro mientras se le asignan puntos: nunca quedan puntos vivos en un cobro anulado', async () => {
    const todos = await cobros(PEDIDOS);
    const resultados = await Promise.all(
        todos.map(async ({ orden, cobro }, i) => {
            const telefono = `7210${String(i).padStart(4, '0')}`;
            const [asignacion, anulacion] = await Promise.all([
                asignar(cajero, cobro.id, [{ telefono, puntos: 5 }]),
                admin.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)
            ]);
            return { cobro, telefono, asignacion: asignacion.status, anulacion: anulacion.status };
        })
    );
    for (const r of resultados) {
        // La anulación nunca falla por los puntos; la asignación entra antes (201, y se revierte) o
        // después (404: el cobro ya no está)
        expect(r.anulacion).toBe(200);
        expect([201, 404]).toContain(r.asignacion);
        const cliente = await Cliente.findOne({ where: { telefono: r.telefono } });
        expect(cliente?.puntos ?? 0).toBe(0);
        const vivas = await sequelize.query(
            `SELECT count(*)::int AS n FROM movimiento_puntos m
             WHERE m.cobro_id = :cobro AND NOT EXISTS (SELECT 1 FROM movimiento_puntos r WHERE r.revierte_a = m.id)`,
            { replacements: { cobro: r.cobro.id }, plain: true }
        );
        expect(vivas.n).toBe(0);
    }
});

test('la misma clave enviada varias veces a la vez: una sola operación, las demás responden repetida', async () => {
    const clave = randomUUID();
    const cuerpo = { clave, telefono: '72200001', puntos: 10, motivo: 'Tarjeta de papel' };
    const respuestas = await Promise.all(
        Array.from({ length: PEDIDOS }, () => admin.post('/puntos/ajustes').send(cuerpo))
    );
    const estados = respuestas.map((r) => r.status).sort();
    expect(estados).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
    expect(respuestas.filter((r) => r.body.repetida)).toHaveLength(PEDIDOS - 1);
    expect(await OperacionPuntos.count({ where: { clave } })).toBe(1);
    expect((await Cliente.findOne({ where: { telefono: '72200001' } })).puntos).toBe(10);
});

test('dos ajustes que restan a la vez del mismo saldo: el segundo ve lo que restó el primero (409)', async () => {
    await admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono: '72200002', puntos: 5, motivo: 'Alta' });
    const restar = () =>
        admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono: '72200002', puntos: -3, motivo: 'Canje' });
    const respuestas = await Promise.all([restar(), restar()]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await Cliente.findOne({ where: { telefono: '72200002' } })).puntos).toBe(2);
});

test('una reversión manual y la anulación del mismo cobro a la vez: cada línea se revierte una sola vez', async () => {
    const todos = await cobros(4);
    const resultados = await Promise.all(
        todos.map(async ({ orden, cobro }, i) => {
            const telefono = `7230${String(i).padStart(4, '0')}`;
            const a = await asignar(cajero, cobro.id, [{ telefono, puntos: 4 }]);
            const [manual, anulacion] = await Promise.all([
                admin
                    .post(`/puntos/movimientos/${a.body.lineas[0].movimiento_id}/reversion`)
                    .send({ clave: randomUUID(), motivo: 'Número mal escrito' }),
                admin.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)
            ]);
            return {
                telefono,
                movimiento: a.body.lineas[0].movimiento_id,
                manual: manual.status,
                anulacion: anulacion.status
            };
        })
    );
    for (const r of resultados) {
        expect(r.anulacion).toBe(200);
        // Si la anulación ganó, la reversión manual encuentra la línea ya revertida
        expect([201, 409]).toContain(r.manual);
        expect(await MovimientoPuntos.count({ where: { revierte_a: r.movimiento } })).toBe(1);
        expect((await Cliente.findOne({ where: { telefono: r.telefono } })).puntos).toBe(0);
    }
});
