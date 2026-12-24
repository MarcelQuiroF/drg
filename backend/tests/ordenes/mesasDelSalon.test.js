'use strict';

// #403: lo que GET /mesas trae para la pantalla de Mesas: el total y la hora de apertura de la orden abierta, y las
// reservas que todavía pueden llegar, con el nombre del cliente y sin su teléfono ni su CI.
const { comoRol, comoRolEnPedidos } = require('../soporte/api');
const { mesaLibre, producto, juego } = require('../soporte/datos');
const { Cliente, Orden, Producto, Reserva, sequelize } = require('../../src/models');
const reloj = require('../../src/utils/reloj');

const UN_MINUTO = 60 * 1000;
const RESERVADA = 3;
const TELEFONO = '70000403';
const CI = '4030403LP';

let api;
let admin;
let cliente;

const minutos = (n) => new Date(Date.now() + n * UN_MINUTO);

async function mesaEnLista(mesa, quien = api) {
    const res = await quien.get(`/mesas?piso_id=${mesa.piso_id}&activo=true`);
    expect(res.status).toBe(200);
    return res.body.find((m) => m.id === mesa.id);
}

async function abrirEn(mesa) {
    const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden.id;
}

// En la base y no por la API: así la reserva puede tener una hora que ya pasó
async function reservar(mesa, hora, datos = {}) {
    const reserva = await Reserva.create({
        cliente_id: cliente.id,
        mesa_id: mesa.id,
        hora: minutos(24 * 60),
        ...datos
    });
    await sequelize.query('UPDATE reserva SET hora = :hora WHERE id = :id', {
        replacements: { hora, id: reserva.id }
    });
    return reserva;
}

beforeAll(async () => {
    api = await comoRol('MESERO');
    admin = await comoRol('ADMIN');
    cliente = await Cliente.create({ nombre: 'Cliente de Prueba', telefono: TELEFONO, ci: CI });
});

describe('La orden abierta', () => {
    test('el total es el de la cuenta: con descuentos, después de un pago parcial y aunque cambie el catálogo', async () => {
        const mesa = await mesaLibre();
        const ordenId = await abrirEn(mesa);
        const totalDeLaCuenta = async () => (await api.get(`/ordenes/${ordenId}/cuenta`)).body.total;
        const totalDeLaMesa = async () => (await mesaEnLista(mesa)).orden_abierta.total;

        expect(await totalDeLaMesa()).toBe(0);

        const cafe = await Producto.create({ nombre: 'Café de la mesa 403', precio: 18.5, zona: 'CAFETERIA' });
        const pedido = await api
            .post('/ordenes-productos')
            .send({ orden_id: ordenId, producto_id: cafe.id, cantidad: 3 });
        expect(pedido.status).toBe(201);
        const catan = await juego('Catan');
        const prestamo = await api.post('/ordenes-juegos').send({ orden_id: ordenId, juego_id: catan.id, cantidad: 1 });
        expect(prestamo.status).toBe(201);
        expect(await totalDeLaMesa()).toBe(80.5); // 3 × 18.50 + 25
        expect(await totalDeLaCuenta()).toBe(80.5);

        const descuento = await api
            .post(`/ordenes/${ordenId}/descuento`)
            .send({ porcentaje: 10, comentario: 'Prueba #403' });
        expect(descuento.status).toBeLessThan(300);
        expect(await totalDeLaMesa()).toBe(72.45);
        expect(await totalDeLaCuenta()).toBe(72.45);

        // Decisión de Marcelo (24/12/2026): el total de la cuenta, no lo que falta
        const cobro = await api.post(`/ordenes/${ordenId}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 20 }] });
        expect(cobro.status).toBe(201);
        await cafe.update({ precio: 99 });
        expect(await totalDeLaMesa()).toBe(72.45);
        expect(await totalDeLaCuenta()).toBe(72.45);
    });

    test('trae desde cuándo está abierta, y nada cuando la orden se cobra', async () => {
        const mesa = await mesaLibre();
        expect((await mesaEnLista(mesa)).orden_abierta).toBeNull();

        const ordenId = await abrirEn(mesa);
        const { orden_abierta: abierta } = await mesaEnLista(mesa);
        const orden = await Orden.findByPk(ordenId);
        expect(abierta).toEqual({ id: ordenId, total: 0, abierta_en: orden.createdAt.toISOString() });

        const cappuccino = await producto('Cappuccino');
        const pedido = { orden_id: ordenId, producto_id: cappuccino.id, cantidad: 1 };
        expect((await api.post('/ordenes-productos').send(pedido)).status).toBe(201);
        const { falta } = (await api.get(`/ordenes/${ordenId}/cuenta`)).body;
        const cobro = await api
            .post(`/ordenes/${ordenId}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: falta }] });
        expect(cobro.status).toBe(201);
        expect((await mesaEnLista(mesa)).orden_abierta).toBeNull();
    });
});

describe('Las reservas', () => {
    afterEach(() => jest.restoreAllMocks());

    test('un cliente que llega tarde sigue saliendo hasta el límite de la tolerancia (RN-02)', async () => {
        const mesa = await mesaLibre({ estado: RESERVADA });
        const hora = minutos(0);
        await reservar(mesa, hora, { cantidad_personas: 4 });
        const alPasar = async (min, ms = 0) => {
            jest.spyOn(reloj, 'ahora').mockImplementation(() => new Date(hora.getTime() + min * UN_MINUTO + ms));
            return (await mesaEnLista(mesa)).Reservas;
        };
        const esperada = [{ hora: hora.toISOString(), cantidad_personas: 4, cliente: 'Cliente de Prueba' }];

        expect(await alPasar(-10)).toEqual(esperada);
        expect(await alPasar(15)).toEqual(esperada);
        expect(await alPasar(30)).toEqual(esperada);
        expect(await alPasar(30, 1)).toEqual([]);
    });

    test('van de la más próxima a la más lejana, sin las canceladas ni las que ya llegaron', async () => {
        const mesa = await mesaLibre();
        await reservar(mesa, minutos(400));
        await reservar(mesa, minutos(200), { cantidad_personas: 2 });
        await reservar(mesa, minutos(100), { estado: 'CANCELADA' });
        await reservar(mesa, minutos(110), { estado: 'LLEGO' });
        const { Reservas: reservas } = await mesaEnLista(mesa);
        expect(reservas.map((r) => r.cantidad_personas)).toEqual([2, null]);
    });

    test('una mesa ocupada con dos reservas trae una sola orden y las dos reservas', async () => {
        const mesa = await mesaLibre();
        const ordenId = await abrirEn(mesa);
        await reservar(mesa, minutos(200));
        await reservar(mesa, minutos(400));
        const leida = await mesaEnLista(mesa);
        expect(leida.orden_abierta.id).toBe(ordenId);
        expect(leida.Reservas).toHaveLength(2);
    });

    test('la respuesta no trae el teléfono ni el CI del cliente, para ningún rol', async () => {
        const mesa = await mesaLibre();
        await reservar(mesa, minutos(200));
        const meseroEnPedidos = await comoRolEnPedidos('MESERO');
        for (const quien of [api, meseroEnPedidos, admin]) {
            const leida = await mesaEnLista(mesa, quien);
            expect(leida.Reservas).toHaveLength(1);
            expect(Object.keys(leida.Reservas[0]).sort()).toEqual(['cantidad_personas', 'cliente', 'hora']);
            const texto = JSON.stringify(leida);
            expect(texto).not.toContain(TELEFONO);
            expect(texto).not.toContain(CI);
        }
    });
});
