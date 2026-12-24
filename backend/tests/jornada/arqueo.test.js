'use strict';

// Arqueo de la caja (#65, RF-23): el dinero que hay al abrir, el que se cuenta al cerrar y la diferencia con
// lo que debería haber (monto inicial + cobrado en efectivo).
const { randomUUID } = require('crypto');
const { comoRol, iniciarSesion, USUARIOS } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { Asistencia, Empleado, Horario, Jornada, Orden, Producto, sequelize } = require('../../src/models');
const reloj = require('../../src/utils/reloj');
const { diaDeLaSemana } = require('../../src/utils/atraso');
const { fechaLocal } = require('../../src/utils/fechas');

let cajero;
let mesero;
let admin;
let platos;

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
    admin = await comoRol('ADMIN');
    platos = {
        340.5: await Producto.create({ nombre: 'Consumo 340.50', precio: 340.5, zona: 'COCINA' }),
        410: await Producto.create({ nombre: 'Consumo 410', precio: 410, zona: 'COCINA' }),
        0.1: await Producto.create({ nombre: 'Consumo 0.10', precio: 0.1, zona: 'COCINA' }),
        0.2: await Producto.create({ nombre: 'Consumo 0.20', precio: 0.2, zona: 'COCINA' })
    };
});

// Cada prueba empieza sin órdenes, sin llegadas pendientes y sin ningún día
beforeEach(async () => {
    jest.restoreAllMocks();
    await sequelize.query('UPDATE orden SET "deletedAt" = now() WHERE "deletedAt" IS NULL');
    await sequelize.query('UPDATE mesa SET estado = 0');
    await sequelize.query('DELETE FROM asistencia');
    await sequelize.query('DELETE FROM operacion_sin_conexion');
    await sequelize.query('DELETE FROM lote_sin_conexion');
    await sequelize.query('DELETE FROM jornada');
});

const abrir = (monto_inicial, extra = {}) =>
    cajero.post('/jornadas').send({ ...USUARIOS.CAJERO, monto_inicial, ...extra });
// Acepta la comida sin entregar, que aquí nadie marca (comidaSinEntregar.test.js prueba ese aviso)
const cerrar = (monto_contado, extra = {}) =>
    cajero
        .post('/jornadas/actual/cerrar')
        .send({ ...USUARIOS.CAJERO, monto_contado, cerrar_sin_entregar: true, ...extra });
const reabrir = (id) => admin.post(`/jornadas/${id}/reabrir`).send({ ...USUARIOS.ADMIN, motivo: 'Faltó una venta' });
const hayDiaAbierto = async () => (await Jornada.count({ where: { cerrada_en: null } })) === 1;

async function ordenPor(monto) {
    const mesa = await mesaLibre();
    const { body } = await mesero.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
    await mesero
        .post('/ordenes-productos')
        .send({ orden_id: body.orden.id, producto_id: platos[monto].id, cantidad: 1 })
        .expect(201);
    return body.orden.id;
}
const cobrar = (ordenId, tipo, monto) => cajero.post(`/ordenes/${ordenId}/cobros`).send({ pagos: [{ tipo, monto }] });

async function venta(monto, tipo = 'EFECTIVO') {
    const ordenId = await ordenPor(monto);
    const { body } = await cobrar(ordenId, tipo, monto).expect(201);
    return { ordenId, cobroId: body.cobro.id };
}

const INVALIDOS = [
    ['sin monto', undefined],
    ['vacío', ''],
    ['null', null],
    ['negativo', -1],
    ['con 3 decimales', 10.555],
    ['un texto', 'doscientos'],
    ['una lista', [0]],
    ['más de lo que entra en la columna', 100_000_000]
];

describe('AR1 · monto inicial al abrir', () => {
    test.each(INVALIDOS)('%s: 400 y no se abre', async (_, monto) => {
        const res = await abrir(monto);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/dinero que hay en la caja/);
        expect(await Jornada.count()).toBe(0);
    });

    test.each([
        [0, '0.00'],
        ['0', '0.00'],
        [200, '200.00'],
        ['200.50', '200.50']
    ])('con %p abre y lo guarda', async (monto, guardado) => {
        const res = await abrir(monto).expect(201);
        expect(res.body.jornada.monto_inicial).toBe(guardado);
    });

    test('la base no acepta un monto inicial negativo, aunque sea a mano', async () => {
        await abrir(200).expect(201);
        await expect(sequelize.query('UPDATE jornada SET monto_inicial = -1')).rejects.toMatchObject({
            parent: expect.objectContaining({ constraint: 'jornada_monto_inicial_no_negativo' })
        });
    });
});

describe('AR2 · lo contado al cerrar', () => {
    test.each(INVALIDOS)('%s: 400 y el día sigue abierto', async (_, monto) => {
        await abrir(0).expect(201);
        expect((await cerrar(monto)).status).toBe(400);
        expect(await hayDiaAbierto()).toBe(true);
    });

    test('200 al abrir + 340.50 en efectivo: contar 540.50 cierra sin diferencia, y el QR no cambia la cuenta', async () => {
        await abrir(200).expect(201);
        await venta(340.5);
        await venta(410, 'QR');
        const { resumen } = (await cerrar(540.5).expect(200)).body.jornada;
        expect(resumen).toMatchObject({ efectivo: 340.5, qr: 410 });
        expect(resumen.caja).toEqual({ esperado: 540.5, contado: 540.5, diferencia: 0, nota: null });
    });

    test('contar 535.50: 409 sin montos y el día sigue abierto; aceptándola, guarda −5.00 y la nota', async () => {
        await abrir(200).expect(201);
        await venta(340.5);

        const aviso = await cerrar(535.5).expect(409);
        // Cuenta a ciegas (P-57): la respuesta no dice cuánto debería haber, ni si falta o sobra
        expect(aviso.body).toEqual({
            success: false,
            status: 409,
            message: 'El dinero contado no coincide con lo que debería haber en la caja. Cuéntelo otra vez.',
            codigo: 'ARQUEO_NO_CUADRA'
        });
        expect(await hayDiaAbierto()).toBe(true);

        await cerrar(535.5, { aceptar_diferencia: 'true' }).expect(409); // tiene que ser true, no un texto
        const nota_arqueo = '  Se compró hielo  ';
        const { resumen } = (await cerrar(535.5, { aceptar_diferencia: true, nota_arqueo }).expect(200)).body.jornada;
        expect(resumen.caja).toEqual({ esperado: 540.5, contado: 535.5, diferencia: -5, nota: 'Se compró hielo' });
    });

    test('si sobra dinero también avisa, y la diferencia queda positiva', async () => {
        await abrir(200).expect(201);
        await cerrar(210).expect(409);
        const { resumen } = (await cerrar(210, { aceptar_diferencia: true }).expect(200)).body.jornada;
        expect(resumen.caja).toMatchObject({ esperado: 200, contado: 210, diferencia: 10 });
    });

    test('la cuenta es en centavos: 0.10 + 0.20 en efectivo son 0.30, sin una diferencia fantasma', async () => {
        await abrir(0).expect(201);
        await venta(0.1);
        await venta(0.2);
        const { resumen } = (await cerrar(0.3).expect(200)).body.jornada;
        expect(resumen.caja).toMatchObject({ esperado: 0.3, diferencia: 0 });
    });

    test('un cobro en efectivo anulado no suma', async () => {
        await abrir(200).expect(201);
        const { ordenId, cobroId } = await venta(340.5);
        await cajero.delete(`/ordenes/${ordenId}/cobros/${cobroId}`).send({}).expect(200);
        await cobrar(ordenId, 'QR', 340.5).expect(201);
        const { resumen } = (await cerrar(200).expect(200)).body.jornada;
        expect(resumen.caja).toMatchObject({ esperado: 200, diferencia: 0 });
    });

    test('la nota: hasta 255 caracteres y solo texto; vacía, no se guarda', async () => {
        await abrir(0).expect(201);
        await cerrar(0, { nota_arqueo: 'x'.repeat(256) }).expect(400);
        await cerrar(0, { nota_arqueo: { a: 1 } }).expect(400);
        const { resumen } = (await cerrar(0, { nota_arqueo: '   ' }).expect(200)).body.jornada;
        expect(resumen.caja.nota).toBeNull();
    });

    test('un día sin monto inicial (anterior a #65) se cierra con lo contado y sin diferencia', async () => {
        await abrir(0).expect(201);
        await sequelize.query('UPDATE jornada SET monto_inicial = NULL');
        const { resumen } = (await cerrar(123.4).expect(200)).body.jornada;
        expect(resumen.caja).toEqual({ esperado: null, contado: 123.4, diferencia: null, nota: null });
    });
});

describe('AR3 · la diferencia es el último aviso', () => {
    test('con órdenes abiertas responde ORDENES_ABIERTAS, aunque se acepte la diferencia', async () => {
        await abrir(200).expect(201);
        await ordenPor(410);
        const res = await cerrar(0, { aceptar_diferencia: true }).expect(409);
        expect(res.body.codigo).toBe('ORDENES_ABIERTAS');
    });

    test('con llegadas sin confirmar y diferencia: se aceptan los dos avisos y el día se cierra', async () => {
        await abrir(200).expect(201);
        const empleado = await Empleado.findOne({ where: { ci: USUARIOS.MESERO.ci } });
        const horario = await Horario.findOne({ where: { empleado_id: empleado.id } });
        await Asistencia.create({
            empleado_id: empleado.id,
            horario_id: horario.id,
            fecha_hora_llegada: new Date(),
            estado: 'PRESENTE'
        });

        const primero = await cerrar(100).expect(409);
        expect(primero.body.codigo).toBe('ASISTENCIAS_SIN_CONFIRMAR');
        const segundo = await cerrar(100, { cerrar_sin_confirmar: true }).expect(409);
        expect(segundo.body.codigo).toBe('ARQUEO_NO_CUADRA');
        // Aceptar solo la diferencia no acepta las llegadas
        const soloDiferencia = await cerrar(100, { aceptar_diferencia: true }).expect(409);
        expect(soloDiferencia.body.codigo).toBe('ASISTENCIAS_SIN_CONFIRMAR');
        await cerrar(100, { cerrar_sin_confirmar: true, aceptar_diferencia: true }).expect(200);
    });

    test('el aviso no deja nada escrito: las faltas se registran solo cuando el día se cierra', async () => {
        // Con el día fijado en ayer, las horas no dependen de cuándo corre la prueba
        const ayer = fechaLocal(new Date(Date.now() - 24 * 3600 * 1000));
        const aLas = (hora) => jest.spyOn(reloj, 'ahora').mockReturnValue(new Date(`${ayer}T${hora}`));
        const empleado = await Empleado.create({
            nombre: 'Ausente Arqueo',
            ci: '650650LP',
            contrasenia: 'una-de-prueba',
            rol: 'MESERO'
        });
        const horario = await Horario.create({
            dia: diaDeLaSemana(new Date(`${ayer}T12:00:00`)),
            hora_entrada: '14:00:00',
            empleado_id: empleado.id
        });
        await sequelize.query(`UPDATE horario SET "createdAt" = '2026-01-01' WHERE id = ${horario.id}`);
        const faltas = () => Asistencia.count({ where: { empleado_id: empleado.id, estado: 'FALTA' } });
        aLas('13:00:00');
        await abrir(200).expect(201);
        aLas('23:00:00');
        await cerrar(100).expect(409);
        expect(await faltas()).toBe(0);
        await cerrar(100, { aceptar_diferencia: true }).expect(200);
        expect(await faltas()).toBe(1);
    });

    test('aceptar la diferencia no salta la firma', async () => {
        await abrir(200).expect(201);
        await cerrar(0, { aceptar_diferencia: true, contrasenia: 'incorrecta' }).expect(403);
        expect(await hayDiaAbierto()).toBe(true);
    });
});

test('AR4 · reabrir guarda el arqueo anterior y conserva el monto inicial; al volver a cerrar se cuenta todo', async () => {
    await abrir(200).expect(201);
    await venta(340.5);
    const primero = (await cerrar(535.5, { aceptar_diferencia: true }).expect(200)).body.jornada;

    const reabierta = (await reabrir(primero.id).expect(200)).body.jornada;
    expect(reabierta).toMatchObject({ monto_inicial: '200.00', resumen: null });
    expect(reabierta.reaperturas[0].resumen_anterior.caja).toEqual(primero.resumen.caja);

    await venta(410);
    // Contar solo lo nuevo no cuadra: el cálculo es del día entero
    await cerrar(410).expect(409);
    const segundo = (await cerrar(950.5).expect(200)).body.jornada;
    expect(segundo.resumen.caja).toMatchObject({ esperado: 950.5, contado: 950.5, diferencia: 0 });
    expect(segundo.reaperturas[0].resumen_anterior.caja).toMatchObject({ contado: 535.5, diferencia: -5 });
});

test('AR5 · lo cobrado en efectivo sin internet entra en la cuenta', async () => {
    await abrir(200).expect(201);
    const jornada = await Jornada.findOne({ where: { cerrada_en: null } });
    const orden = randomUUID();
    const ocurrio_en = new Date().toISOString();
    const op = (tipo, datos) => ({ clave: randomUUID(), tipo, orden, ocurrio_en, datos });
    const { body } = await cajero
        .post('/sin-conexion/lotes')
        .send({
            clave: randomUUID(),
            jornada_id: jornada.id,
            foto_en: ocurrio_en,
            sesion: await iniciarSesion('CAJERO'),
            operaciones: [
                op('ABRIR_ORDEN', { mesa_id: (await mesaLibre()).id, modo_juegos: 'TAMANO' }),
                op('PEDIR', {
                    pedido: randomUUID(),
                    lineas: [{ uuid: randomUUID(), producto_id: platos[340.5].id, cantidad: 1, precio: 340.5 }]
                }),
                op('COBRAR', { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 340.5 }] })
            ]
        })
        .expect(200);
    expect(body.operaciones.map((o) => o.estado)).toEqual(['APLICADA', 'APLICADA', 'APLICADA']);
    const { resumen } = (await cerrar(540.5).expect(200)).body.jornada;
    expect(resumen.caja).toMatchObject({ esperado: 540.5, diferencia: 0 });
});

describe('AR6 · un cobro o una anulación mientras se cierra', () => {
    test('un cobro y un cierre a la vez: si el día se cierra, el cobro está en la cuenta', async () => {
        for (let ronda = 1; ronda <= 6; ronda++) {
            await sequelize.query('DELETE FROM jornada');
            await abrir(200).expect(201);
            const ordenId = await ordenPor(340.5);
            const [cobro, cierre] = await Promise.all([cobrar(ordenId, 'EFECTIVO', 340.5), cerrar(540.5)]);
            expect(cobro.status).toBe(201);
            if (cierre.status !== 200) {
                // Llegó antes que el cobro: vio la orden abierta y no cerró
                expect(cierre.body.codigo).toBe('ORDENES_ABIERTAS');
                await cerrar(540.5).expect(200);
            }
            const { resumen } = await Jornada.findOne();
            expect(resumen.caja).toMatchObject({ esperado: 540.5, diferencia: 0 });
        }
    });

    test('una anulación en medio del cierre espera y recibe 409: el efectivo que se contó no cambia', async () => {
        await abrir(200).expect(201);
        const { ordenId, cobroId } = await venta(340.5);
        // El cierre se detiene justo después de mirar las órdenes abiertas, antes de sumar el efectivo
        const original = Orden.findAll.bind(Orden);
        let avisar;
        const enElCierre = new Promise((listo) => (avisar = listo));
        jest.spyOn(Orden, 'findAll').mockImplementationOnce(async (...args) => {
            const ordenes = await original(...args);
            avisar();
            await new Promise((listo) => setTimeout(listo, 500));
            return ordenes;
        });
        const cierre = cerrar(540.5).then((res) => res);
        await enElCierre;
        const anulacion = await cajero.delete(`/ordenes/${ordenId}/cobros/${cobroId}`).send({});

        expect(anulacion.status).toBe(409);
        expect(anulacion.body.codigo).toBe('DIA_CERRADO');
        const { status, body } = await cierre;
        expect(status).toBe(200);
        expect(body.jornada.resumen.caja).toMatchObject({ esperado: 540.5, diferencia: 0 });
    });
});
