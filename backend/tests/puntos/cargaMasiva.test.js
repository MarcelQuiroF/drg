'use strict';

// Dragomonedas: carga masiva e interruptor del administrador (#167; plan de puntos v2, §6 y las
// pruebas de I-4 del §12): un lote es todo o nada; el cajero recibe 403 con el interruptor apagado y
// puede usarla con el interruptor encendido; PUT /configuracion no cambia el interruptor ni siquiera
// con el admin; y dos lotes con los mismos números en distinto orden terminan sin deadlock.
const { randomUUID } = require('crypto');
const { comoRol } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { Cliente, OperacionPuntos, sequelize } = require('../../src/models');
const { comprobarSaldos } = require('../soporte/puntos');

// Más lotes a la vez que conexiones tiene el pool de Sequelize (5), como en concurrencia.test.js
const PEDIDOS = 8;

let mesero;
let cajero;
let admin;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
});

// Cada prueba empieza con la configuración de la migración: interruptor apagado y topes de prueba
// #249: también si se canjea en modo entrada (D12, apagado)
const CONFIGURACION_INICIAL = {
    carga_masiva_cajero: false,
    valor_bs: '20.00',
    max_por_numero: 100,
    max_numeros: 10,
    canje_modo_entrada: false
};
beforeEach(async () => {
    expect((await admin.put('/puntos/configuracion').send(CONFIGURACION_INICIAL)).status).toBe(200);
});

// Prueba 10 del plan: el saldo de cada cliente es la suma de su historial
afterEach(comprobarSaldos);

const cargar = (api, lineas, motivo = 'Torneo de Catan', clave = randomUUID()) =>
    api.post('/puntos/carga-masiva').send({ clave, motivo, lineas });
const ajustar = (telefono, puntos) =>
    admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono, puntos, motivo: 'Saldo inicial' });
const habilitar = (valor) => admin.put('/puntos/configuracion').send({ carga_masiva_cajero: valor });
const saldoDe = async (telefono) => (await Cliente.findOne({ where: { telefono } }))?.puntos ?? null;
// Los empleados del seed (tests/soporte/api.js)
const idDe = async (ci) =>
    (await sequelize.query('SELECT id FROM empleado WHERE ci = :ci', { replacements: { ci }, plain: true })).id;
// Desde #230 la base guarda el valor como texto ('1'); se compara como número
const valorGuardado = async (clave) =>
    Number(
        (
            await sequelize.query('SELECT valor FROM configuracion WHERE clave = :clave', {
                replacements: { clave },
                plain: true
            })
        ).valor
    );

describe('Configuración de los puntos (solo el administrador)', () => {
    test('GET /puntos/configuracion: el interruptor (apagado por defecto) y los topes de prueba', async () => {
        const res = await admin.get('/puntos/configuracion');
        expect(res.status).toBe(200);
        expect(res.body).toEqual(CONFIGURACION_INICIAL);
    });

    test('PUT /puntos/configuracion cambia solo los valores que llegan y devuelve la configuración', async () => {
        const res = await admin.put('/puntos/configuracion').send({ carga_masiva_cajero: true, max_numeros: 5 });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ...CONFIGURACION_INICIAL, carga_masiva_cajero: true, max_numeros: 5 });
        expect(await valorGuardado('puntos_carga_masiva_cajero')).toBe(1);
        expect(await valorGuardado('puntos_max_numeros')).toBe(5);
    });

    test('valores inválidos: 400 y no cambia nada, ni los valores válidos que venían junto', async () => {
        const invalidos = [
            {},
            [],
            { otra_clave: 1 },
            { carga_masiva_cajero: 1 },
            { carga_masiva_cajero: 'true' },
            { valor_bs: 0 },
            { valor_bs: -1 },
            { valor_bs: '20.005' },
            { valor_bs: 'veinte' },
            { valor_bs: null },
            { valor_bs: 10000 },
            { valor_bs: 15, max_por_numero: 0 },
            { max_por_numero: 0 },
            { max_por_numero: 1.5 },
            { max_por_numero: 1000001 },
            { max_numeros: 51 },
            { carga_masiva_cajero: true, max_numeros: 0 },
            { canje_modo_entrada: 1 },
            { canje_modo_entrada: 'si' },
            { canje_modo_entrada: true, max_numeros: 0 }
        ];
        for (const cuerpo of invalidos) {
            const res = await admin.put('/puntos/configuracion').send(cuerpo);
            expect(res.status).toBe(400);
        }
        expect((await admin.get('/puntos/configuracion')).body).toEqual(CONFIGURACION_INICIAL);
    });

    test('el cajero y el mesero reciben 403 al leerla y al cambiarla', async () => {
        for (const api of [cajero, mesero]) {
            expect((await api.get('/puntos/configuracion')).status).toBe(403);
            const res = await api.put('/puntos/configuracion').send({ carga_masiva_cajero: true });
            expect(res.status).toBe(403);
            expect(res.body.permiso).toBe('puntos.ajustar');
        }
        expect(await valorGuardado('puntos_carga_masiva_cajero')).toBe(0);
    });

    test('PUT /configuracion con puntos_carga_masiva_cajero: 400, aunque lo envíe el admin', async () => {
        for (const api of [cajero, mesero, admin]) {
            const res = await api
                .put('/configuracion')
                .send({ configuraciones: [{ clave: 'puntos_carga_masiva_cajero', valor: 1 }] });
            expect(res.status).toBe(400);
        }
        expect(await valorGuardado('puntos_carga_masiva_cajero')).toBe(0);
    });

    test('el tope que cambia el admin vale para la asignación después del cobro', async () => {
        expect((await admin.put('/puntos/configuracion').send({ max_por_numero: 5 })).status).toBe(200);
        const orden = (await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
        const cappuccino = await producto('Cappuccino');
        await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
        const cobro = (
            await cajero.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 9 }] })
        ).body.cobro;

        const res = await cajero
            .post('/puntos/asignaciones')
            .send({ clave: randomUUID(), cobro_id: cobro.id, lineas: [{ telefono: '73000001', puntos: 6 }] });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'TOPE_DE_PUNTOS', tope: 5 });
    });
});

describe('GET /puntos/carga-masiva: si se muestra la opción "Puntos"', () => {
    test('el admin puede siempre; el cajero, solo con el interruptor encendido', async () => {
        expect((await admin.get('/puntos/carga-masiva')).body).toEqual({
            puede_usar: true,
            habilitada_para_cajero: false
        });
        expect((await cajero.get('/puntos/carga-masiva')).body).toEqual({
            puede_usar: false,
            habilitada_para_cajero: false
        });
        await habilitar(true);
        const res = await cajero.get('/puntos/carga-masiva');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ puede_usar: true, habilitada_para_cajero: true });
    });

    test('el mesero no tiene el permiso: 403', async () => {
        const res = await mesero.get('/puntos/carga-masiva');
        expect(res.status).toBe(403);
        expect(res.body.permiso).toBe('puntos.carga_masiva');
    });
});

describe('POST /puntos/carga-masiva', () => {
    test('el admin suma a varios números (nuevos y existentes) en una sola operación con su motivo', async () => {
        await ajustar('73100001', 10);
        const res = await cargar(admin, [
            { telefono: '7310 0003', puntos: 5 },
            { telefono: '73100001', puntos: 2 },
            { telefono: '+591 63100002', puntos: 500 }
        ]);
        expect(res.status).toBe(201);
        expect(res.body.repetida).toBe(false);
        expect(res.body.operacion).toMatchObject({
            tipo: 'CARGA_MASIVA',
            motivo: 'Torneo de Catan',
            cobro_id: null,
            registrado_por: await idDe('1234567LP')
        });
        expect(res.body.lineas).toHaveLength(3);
        expect(await saldoDe('73100001')).toBe(12);
        expect(await saldoDe('63100002')).toBe(500);
        expect(await saldoDe('73100003')).toBe(5);
        expect(await Cliente.count({ where: { telefono: ['73100001', '63100002', '73100003'] } })).toBe(3);
    });

    test('todo o nada: una línea que deja un saldo negativo da 409 y no cambia ningún saldo', async () => {
        await ajustar('73200001', 3);
        await ajustar('73200002', 8);
        const operaciones = await OperacionPuntos.count();

        const res = await cargar(admin, [
            { telefono: '73200001', puntos: 4 },
            { telefono: '73200002', puntos: -9 },
            { telefono: '73200003', puntos: 1 }
        ]);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SALDO_INSUFICIENTE', telefono: '73200002', saldo: 8 });
        expect(await saldoDe('73200001')).toBe(3);
        expect(await saldoDe('73200002')).toBe(8);
        // Ni siquiera queda creado el número nuevo del mismo lote
        expect(await saldoDe('73200003')).toBeNull();
        expect(await OperacionPuntos.count()).toBe(operaciones);

        // Restar a un número que no es cliente tampoco aplica el lote
        const nuevo = await cargar(admin, [
            { telefono: '73200001', puntos: 1 },
            { telefono: '73200004', puntos: -1 }
        ]);
        expect(nuevo.status).toBe(409);
        expect(nuevo.body.codigo).toBe('SALDO_INSUFICIENTE');
        expect(await saldoDe('73200001')).toBe(3);
        expect(await saldoDe('73200004')).toBeNull();
    });

    test('el admin también resta, si alcanza el saldo', async () => {
        await ajustar('73300001', 10);
        const res = await cargar(admin, [{ telefono: '73300001', puntos: -10 }], 'Se cargó dos veces');
        expect(res.status).toBe(201);
        expect(res.body.lineas[0]).toMatchObject({ puntos: -10, saldo: 0 });
    });

    test('el cajero recibe 403 con el interruptor apagado y puede usarla con el interruptor encendido', async () => {
        const clave = randomUUID();
        const lineas = [
            { telefono: '73400001', puntos: 5 },
            { telefono: '73400002', puntos: 5 }
        ];
        const apagado = await cargar(cajero, lineas, 'Torneo', clave);
        expect(apagado.status).toBe(403);
        expect(apagado.body.codigo).toBe('CARGA_MASIVA_DESHABILITADA');
        expect(await saldoDe('73400001')).toBeNull();
        expect(await OperacionPuntos.count({ where: { clave } })).toBe(0);

        await habilitar(true);
        // La misma clave sirve: el intento rechazado no guardó nada
        const encendido = await cargar(cajero, lineas, 'Torneo', clave);
        expect(encendido.status).toBe(201);
        expect(encendido.body.operacion.registrado_por).toBe(await idDe('2345678LP'));
        expect(await saldoDe('73400001')).toBe(5);
        expect(await saldoDe('73400002')).toBe(5);
    });

    test('si el admin apaga el interruptor, el siguiente lote del cajero ya se rechaza', async () => {
        await habilitar(true);
        expect((await cargar(cajero, [{ telefono: '73500001', puntos: 1 }])).status).toBe(201);
        await habilitar(false);
        const res = await cargar(cajero, [{ telefono: '73500001', puntos: 1 }]);
        expect(res.status).toBe(403);
        expect(res.body.codigo).toBe('CARGA_MASIVA_DESHABILITADA');
        expect(await saldoDe('73500001')).toBe(1);
    });

    test('el cajero suma y resta en el mismo lote, y el historial guarda quién y por qué (P-25, #364)', async () => {
        await ajustar('73600001', 10);
        await habilitar(true);
        const res = await cargar(
            cajero,
            [
                { telefono: '73600002', puntos: 3 },
                { telefono: '73600001', puntos: -4 }
            ],
            'Premio del torneo'
        );
        expect(res.status).toBe(201);
        expect(res.body.operacion).toMatchObject({
            tipo: 'CARGA_MASIVA',
            motivo: 'Premio del torneo',
            registrado_por: await idDe('2345678LP')
        });
        expect(res.body.lineas).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ telefono: '73600001', puntos: -4, saldo: 6 }),
                expect.objectContaining({ telefono: '73600002', puntos: 3, saldo: 3 })
            ])
        );
        expect(await saldoDe('73600001')).toBe(6);
        expect(await saldoDe('73600002')).toBe(3);
    });

    test('con el interruptor apagado, el cajero tampoco resta (403 CARGA_MASIVA_DESHABILITADA)', async () => {
        await ajustar('73600003', 10);
        const res = await cargar(cajero, [{ telefono: '73600003', puntos: -1 }]);
        expect(res.status).toBe(403);
        expect(res.body.codigo).toBe('CARGA_MASIVA_DESHABILITADA');
        expect(await saldoDe('73600003')).toBe(10);
    });

    test('el cajero no deja un saldo negativo: 409 y no cambia ninguna línea del lote', async () => {
        await ajustar('73600004', 5);
        await habilitar(true);
        const res = await cargar(cajero, [
            { telefono: '73600004', puntos: -6 },
            { telefono: '73600005', puntos: 2 }
        ]);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SALDO_INSUFICIENTE', telefono: '73600004', saldo: 5 });
        expect(await saldoDe('73600004')).toBe(5);
        expect(await saldoDe('73600005')).toBeNull();
    });

    test('⚠ el tope por número del cajero también vale al restar (400 TOPE_DE_PUNTOS); el admin no lo tiene', async () => {
        await ajustar('73600006', 300);
        await habilitar(true);
        const pasada = [{ telefono: '73600006', puntos: -101 }];
        const res = await cargar(cajero, pasada);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'TOPE_DE_PUNTOS', tope: 100 });
        expect(res.body.message).toContain('(para el 73600006 escribiste -101)');
        expect(await saldoDe('73600006')).toBe(300);

        // Justo en el tope, sí
        expect((await cargar(cajero, [{ telefono: '73600006', puntos: -100 }])).status).toBe(201);
        expect((await cargar(admin, pasada)).status).toBe(201);
        expect(await saldoDe('73600006')).toBe(99);
    });

    test('⚠ P-24: el cajero tiene el tope por número (400 TOPE_DE_PUNTOS); el admin no', async () => {
        await habilitar(true);
        const lineas = [
            { telefono: '73700001', puntos: 100 },
            { telefono: '73700002', puntos: 101 }
        ];
        const res = await cargar(cajero, lineas);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'TOPE_DE_PUNTOS', tope: 100 });
        expect(await saldoDe('73700001')).toBeNull();

        expect((await cargar(admin, lineas)).status).toBe(201);
        expect(await saldoDe('73700002')).toBe(101);
    });

    test('el mesero no tiene el permiso: 403, aunque el interruptor esté encendido', async () => {
        await habilitar(true);
        const res = await cargar(mesero, [{ telefono: '73800001', puntos: 1 }]);
        expect(res.status).toBe(403);
        expect(res.body.permiso).toBe('puntos.carga_masiva');
        expect(await saldoDe('73800001')).toBeNull();
    });

    test('la misma clave dos veces aplica el lote una sola vez; con otras líneas, 409 CLAVE_USADA', async () => {
        const clave = randomUUID();
        const lineas = [
            { telefono: '73900001', puntos: 4 },
            { telefono: '73900002', puntos: 6 }
        ];
        const primera = await cargar(admin, lineas, 'Torneo', clave);
        // El mismo lote con las líneas en otro orden es el mismo contenido
        const segunda = await cargar(admin, [...lineas].reverse(), 'Torneo', clave);
        expect(primera.status).toBe(201);
        expect(segunda.status).toBe(200);
        expect(segunda.body.repetida).toBe(true);
        expect(segunda.body.operacion.id).toBe(primera.body.operacion.id);
        expect(await saldoDe('73900001')).toBe(4);

        const otras = await cargar(admin, [{ telefono: '73900001', puntos: 40 }], 'Torneo', clave);
        expect(otras.status).toBe(409);
        expect(otras.body.codigo).toBe('CLAVE_USADA');
        const otroMotivo = await cargar(admin, lineas, 'Otro motivo', clave);
        expect(otroMotivo.status).toBe(409);
        expect(await saldoDe('73900001')).toBe(4);
        expect(await OperacionPuntos.count({ where: { clave } })).toBe(1);
    });

    test('datos inválidos: 400 y no cambia nada', async () => {
        const uno = [{ telefono: '74000001', puntos: 1 }];
        const cincuentaYUno = Array.from({ length: 51 }, (_, i) => ({
            telefono: `740${String(i).padStart(5, '0')}`,
            puntos: 1
        }));
        const casos = [
            { clave: 'no-es-uuid', motivo: 'Torneo', lineas: uno },
            { clave: randomUUID(), motivo: '  ', lineas: uno },
            { clave: randomUUID(), lineas: uno },
            { clave: randomUUID(), motivo: 'Torneo', lineas: [] },
            { clave: randomUUID(), motivo: 'Torneo', lineas: cincuentaYUno },
            { clave: randomUUID(), motivo: 'Torneo', lineas: [...uno, { telefono: '7400 0001', puntos: 2 }] },
            { clave: randomUUID(), motivo: 'Torneo', lineas: [{ telefono: '74000001', puntos: 0 }] },
            { clave: randomUUID(), motivo: 'Torneo', lineas: [{ telefono: '74000001', puntos: 1.5 }] },
            { clave: randomUUID(), motivo: 'Torneo', lineas: [{ telefono: '24000001', puntos: 1 }] }
        ];
        for (const cuerpo of casos) {
            const res = await admin.post('/puntos/carga-masiva').send(cuerpo);
            expect(res.status).toBe(400);
        }
        expect(await saldoDe('74000001')).toBeNull();
    });

    test('hasta 50 números en un lote', async () => {
        const cincuenta = Array.from({ length: 50 }, (_, i) => ({
            telefono: `741${String(i).padStart(5, '0')}`,
            puntos: 2
        }));
        const res = await cargar(admin, cincuenta);
        expect(res.status).toBe(201);
        expect(res.body.lineas).toHaveLength(50);
    });
});

describe('Carga masiva con lotes simultáneos', () => {
    test('lotes con los mismos números en distinto orden, a la vez: todos terminan, sin deadlock', async () => {
        // Dos números que ya existen, creados al revés de su orden por número (el id no sigue al número),
        // y dos nuevos que los lotes crean a la vez
        await ajustar('75000004', 1);
        await ajustar('65000001', 1);
        await habilitar(true);
        const numeros = ['65000001', '75000002', '65000003', '75000004'];
        const lotes = Array.from({ length: PEDIDOS }, (_, i) => {
            const orden = i % 2 === 0 ? numeros : [...numeros].reverse();
            // Rotar también el inicio, para que cada lote mande los números en un orden distinto
            const rotados = [...orden.slice(i % 4), ...orden.slice(0, i % 4)];
            return rotados.map((telefono) => ({ telefono, puntos: 1 }));
        });

        const respuestas = await Promise.all(lotes.map((lineas, i) => cargar(i % 2 === 0 ? cajero : admin, lineas)));
        expect(respuestas.map((r) => r.status)).toEqual(Array(PEDIDOS).fill(201));
        for (const telefono of numeros) {
            const clientes = await Cliente.findAll({ where: { telefono } });
            expect(clientes).toHaveLength(1);
            const inicial = ['75000004', '65000001'].includes(telefono) ? 1 : 0;
            expect(clientes[0].puntos).toBe(inicial + PEDIDOS);
        }
    });

    test('lotes que restan del mismo saldo a la vez: solo se aplican los que alcanzan, enteros', async () => {
        await ajustar('75100001', 5);
        await ajustar('75100002', 100);
        await habilitar(true);
        // El cajero y el admin a la vez (#364). Cada lote resta 2 a uno y 1 al otro: con 5 puntos alcanzan dos lotes y el resto falla entero
        const respuestas = await Promise.all(
            Array.from({ length: PEDIDOS }, (_, i) =>
                cargar(i % 2 === 0 ? cajero : admin, [
                    { telefono: '75100002', puntos: -1 },
                    { telefono: '75100001', puntos: -2 }
                ])
            )
        );
        const estados = respuestas.map((r) => r.status);
        expect(estados.filter((s) => s === 201)).toHaveLength(2);
        expect(estados.filter((s) => s === 409)).toHaveLength(PEDIDOS - 2);
        expect(await saldoDe('75100001')).toBe(1);
        expect(await saldoDe('75100002')).toBe(98);
    });
});

test('con una sola moneda, el aviso de saldo la nombra en singular (#553)', async () => {
    const admin = await comoRol('ADMIN');
    const cargar = (puntos) =>
        admin
            .post('/puntos/carga-masiva')
            .send({ clave: randomUUID(), motivo: 'Singular', lineas: [{ telefono: '73990017', puntos }] });
    await cargar(1).expect(201);
    const res = await cargar(-2).expect(409);
    expect(res.body.message).toContain('tiene 1 Dragomoneda:');
});
