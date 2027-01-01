'use strict';

// Aviso al cerrar el día si quedó comida sin entregar (#346, RF-64, P-34): avisa y no impide cerrar.
const { randomUUID } = require('crypto');
const { comoRol, iniciarSesion, cobrarEnEfectivo, USUARIOS } = require('../soporte/api');
const { mesaLibre, fecharOrden } = require('../soporte/datos');
const { Asistencia, Empleado, Horario, Jornada, Mesa, Producto, sequelize } = require('../../src/models');

let cajero;
let mesero;
let admin;
let nachos;
let cafe;

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
    admin = await comoRol('ADMIN');
    nachos = await Producto.create({ nombre: 'Nachos de prueba', precio: 30, zona: 'COCINA' });
    cafe = await Producto.create({ nombre: 'Café de prueba', precio: 10, zona: 'CAFETERIA' });
});

// Cada prueba empieza sin órdenes ni llegadas, con el aviso encendido y el día recién abierto con 200 Bs
beforeEach(async () => {
    await sequelize.query('UPDATE orden SET "deletedAt" = now() WHERE "deletedAt" IS NULL');
    await sequelize.query('UPDATE mesa SET estado = 0');
    await sequelize.query('DELETE FROM asistencia');
    await sequelize.query('DELETE FROM operacion_sin_conexion');
    await sequelize.query('DELETE FROM lote_sin_conexion');
    await sequelize.query('DELETE FROM jornada');
    await sequelize.query("UPDATE configuracion SET valor = 'SI' WHERE clave = 'avisar_comida_sin_entregar'");
    await cajero
        .post('/jornadas')
        .send({ ...USUARIOS.CAJERO, monto_inicial: 200 })
        .expect(201);
});

const cerrar = (monto_contado, extra = {}) =>
    cajero.post('/jornadas/actual/cerrar').send({ ...USUARIOS.CAJERO, monto_contado, ...extra });
const hayDiaAbierto = async () => (await Jornada.count({ where: { cerrada_en: null } })) === 1;

// Abre una orden en una mesa nueva con esas líneas [producto, cantidad]
async function pedir(...lineas) {
    const mesa = await mesaLibre();
    const { body } = await mesero.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
    const items = [];
    for (const [producto, cantidad] of lineas) {
        const res = await mesero
            .post('/ordenes-productos')
            .send({ orden_id: body.orden.id, producto_id: producto.id, cantidad })
            .expect(201);
        items.push(res.body);
    }
    return { mesa, orden: body.orden, items };
}
const cobrar = async (orden) => expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
const alistar = (item, cantidad) =>
    admin.post(`/comandas/${item.id}/preparar`).send({ desde: 'PENDIENTE', hacia: 'LISTO', cantidad }).expect(200);
async function entregar(item, cantidad) {
    await alistar(item, cantidad);
    await mesero.post(`/comandas/${item.id}/entregar`).send({ cantidad }).expect(200);
}

describe('CE1 · qué se avisa', () => {
    test('una mesa pagada con un plato en Listo: 409 con la mesa, el plato y la cantidad; aceptándolo, se cierra', async () => {
        const { mesa, orden, items } = await pedir([nachos, 1]);
        await alistar(items[0], 1);
        await cobrar(orden);

        const aviso = await cerrar(230).expect(409);
        expect(aviso.body).toEqual({
            success: false,
            status: 409,
            message: 'Quedó comida sin entregar: 1 unidad(es).',
            codigo: 'COMIDA_SIN_ENTREGAR',
            comidaSinEntregar: [
                {
                    id: items[0].id,
                    orden_id: orden.id,
                    mesa: { id: mesa.id, nombre: mesa.nombre, numero: mesa.numero, etiqueta: `Mesa ${mesa.numero}` },
                    producto: { id: nachos.id, nombre: 'Nachos de prueba', zona: 'COCINA' },
                    cantidad: 1
                }
            ]
        });
        expect(await hayDiaAbierto()).toBe(true);

        await cerrar(230, { cerrar_sin_entregar: 'true' }).expect(409); // tiene que ser true, no un texto
        await cerrar(230, { cerrar_sin_entregar: true }).expect(200);
        expect(await hayDiaAbierto()).toBe(false);
    });

    test('cuenta solo las unidades que faltan, en cualquier estado y de las dos zonas', async () => {
        const { orden, items } = await pedir([nachos, 3], [cafe, 2]);
        await entregar(items[0], 1);
        await alistar(items[0], 1);
        await cobrar(orden);
        const { body } = await cerrar(310).expect(409);
        expect(body.message).toMatch(/4 unidad/);
        expect(body.comidaSinEntregar.map((c) => [c.producto.nombre, c.cantidad])).toEqual([
            ['Nachos de prueba', 2],
            ['Café de prueba', 2]
        ]);
    });

    test('con todo entregado no avisa', async () => {
        const { orden, items } = await pedir([nachos, 2]);
        await entregar(items[0], 2);
        await cobrar(orden);
        await cerrar(260).expect(200);
    });

    test('una mesa y un producto que ya no se usan salen con su nombre', async () => {
        const viejo = await Producto.create({ nombre: 'Plato retirado', precio: 5, zona: 'COCINA' });
        const { mesa, orden } = await pedir([viejo, 1]);
        await cobrar(orden);
        await viejo.destroy();
        await Mesa.destroy({ where: { id: mesa.id } });
        const { body } = await cerrar(205).expect(409);
        expect(body.comidaSinEntregar).toMatchObject([
            { mesa: { nombre: mesa.nombre }, producto: { nombre: 'Plato retirado' } }
        ]);
    });
});

describe('CE2 · qué no se avisa', () => {
    test('un ítem quitado, una orden borrada y lo de un día anterior', async () => {
        const { orden, items } = await pedir([nachos, 1], [cafe, 1]);
        await entregar(items[0], 1);
        await mesero.delete(`/ordenes-productos/${items[1].id}`).expect(200);
        await cobrar(orden);

        const borrada = await pedir([nachos, 1]);
        await mesero.delete(`/ordenes/${borrada.orden.id}`).expect(200);

        const deAyer = await pedir([nachos, 1]);
        await cobrar(deAyer.orden);
        await fecharOrden(deAyer.orden.id, new Date(Date.now() - 24 * 3600 * 1000));

        await cerrar(230).expect(200);
    });

    test('lo pedido sin internet: entra como entregado (ADR-016)', async () => {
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
                        lineas: [{ uuid: randomUUID(), producto_id: nachos.id, cantidad: 1, precio: 30 }]
                    }),
                    op('COBRAR', { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 30 }] })
                ]
            })
            .expect(200);
        expect(body.operaciones.map((o) => o.estado)).toEqual(['APLICADA', 'APLICADA', 'APLICADA']);
        await cerrar(230).expect(200);
    });

    test('con el aviso apagado (solo comanda impresa, ⚠ P-60) se cierra sin avisar', async () => {
        const { orden } = await pedir([nachos, 1]);
        await cobrar(orden);
        await cerrar(230).expect(409);
        await admin.put('/configuracion/cierre').send({ avisar_comida_sin_entregar: 'NO' }).expect(200);
        await cerrar(230).expect(200);
    });
});

describe('CE3 · con los otros avisos', () => {
    test('con una orden abierta responde ORDENES_ABIERTAS, aunque se acepte la comida', async () => {
        await pedir([nachos, 1]);
        const { body } = await cerrar(200, { cerrar_sin_entregar: true }).expect(409);
        expect(body.codigo).toBe('ORDENES_ABIERTAS');
    });

    test('llegadas, comida y arqueo salen en ese orden; aceptar uno no acepta otro ni hace volver al anterior', async () => {
        const { orden } = await pedir([nachos, 1]);
        await cobrar(orden);
        const empleado = await Empleado.findOne({ where: { ci: USUARIOS.MESERO.ci } });
        const horario = await Horario.findOne({ where: { empleado_id: empleado.id } });
        await Asistencia.create({
            empleado_id: empleado.id,
            horario_id: horario.id,
            fecha_hora_llegada: new Date(),
            estado: 'PRESENTE'
        });
        const [llegadas, comida, diferencia] = [
            { cerrar_sin_confirmar: true },
            { cerrar_sin_entregar: true },
            { aceptar_diferencia: true }
        ];
        const codigo = async (...aceptados) =>
            (await cerrar(100, Object.assign({}, ...aceptados)).expect(409)).body.codigo;

        expect(await codigo()).toBe('ASISTENCIAS_SIN_CONFIRMAR');
        expect(await codigo(comida, diferencia)).toBe('ASISTENCIAS_SIN_CONFIRMAR');
        expect(await codigo(llegadas)).toBe('COMIDA_SIN_ENTREGAR');
        expect(await codigo(llegadas, diferencia)).toBe('COMIDA_SIN_ENTREGAR');
        expect(await codigo(llegadas, comida)).toBe('ARQUEO_NO_CUADRA');
        expect(await hayDiaAbierto()).toBe(true);
        await cerrar(100, { ...llegadas, ...comida, ...diferencia }).expect(200);
    });
});
