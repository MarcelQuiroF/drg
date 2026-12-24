'use strict';

// La orden guarda de qué reserva vino (#250, D8 del plan de #244): se llena al abrir la orden cuando
// el personal confirma que es ese cliente (#49) y la reserva pasa a LLEGO, la conserva al moverse de mesa, GET /ordenes/:id la trae y la base no deja
// una reserva en dos órdenes vigentes. Las horas se calculan desde "ahora", como en reservas.test.js.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { Cliente, Orden, Reserva, sequelize } = require('../../src/models');

let mesero;
let cliente;

const minutos = (n) => new Date(Date.now() + n * 60 * 1000);

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente con reserva', telefono: '70000250' });
});

async function reservar(mesa, hora, datos = {}) {
    const res = await mesero
        .post('/reservas')
        .send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: hora.toISOString(), ...datos });
    expect(res.status).toBe(201);
    return res.body;
}

async function abrirOrden(mesa, reserva = null) {
    const res = await mesero.post('/ordenes').send({ mesa_id: mesa.id, reserva_id: reserva?.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

describe('Abrir la orden', () => {
    test('confirmada la reserva pendiente dentro de la ventana de llegada, pasa a LLEGO y la orden la guarda', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(15));

        const orden = await abrirOrden(mesa, reserva);

        expect(orden.reserva_id).toBe(reserva.id);
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'LLEGO' });
        await expect(Orden.findByPk(orden.id)).resolves.toMatchObject({ reserva_id: reserva.id });
    });

    test('sin reserva, reserva_id queda nulo', async () => {
        const orden = await abrirOrden(await mesaLibre());
        expect(orden.reserva_id).toBeNull();
        await expect(Orden.findByPk(orden.id)).resolves.toMatchObject({ reserva_id: null });
    });

    test('con una reserva fuera de la ventana de llegada, la orden no la guarda y la reserva sigue PENDIENTE', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(24 * 60));

        const orden = await abrirOrden(mesa);

        expect(orden.reserva_id).toBeNull();
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'PENDIENTE' });
    });

    test('si alguien cancela la reserva mientras se abre la orden, la orden no la guarda ni la vuelve a LLEGO', async () => {
        // Una cancelación "lenta": la prueba bloquea la reserva y la cancela sin confirmar todavía.
        // Sin el FOR UPDATE de registrarLlegadaConfirmada, la apertura leería la reserva PENDIENTE (la
        // cancelación no se ve hasta el commit) y preguntaría por una reserva que ya no existe (#49).
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(15));
        const t = await sequelize.transaction();
        await sequelize.query("UPDATE reserva SET estado = 'CANCELADA' WHERE id = :id", {
            replacements: { id: reserva.id },
            transaction: t
        });
        // .then: Supertest manda el pedido recién cuando alguien lo espera
        const apertura = mesero
            .post('/ordenes')
            .send({ mesa_id: mesa.id })
            .then((r) => r);
        await new Promise((r) => setTimeout(r, 500));
        await t.commit();

        const res = await apertura;
        expect(res.status).toBe(201);
        expect(res.body.orden.reserva_id).toBeNull();
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'CANCELADA' });
    });
});

describe('GET /ordenes/:id', () => {
    test('trae la reserva de la que vino la orden: hora, estado, personas y cliente', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(10), { cantidad_personas: 4 });
        const orden = await abrirOrden(mesa, reserva);

        const res = await mesero.get(`/ordenes/${orden.id}`);

        expect(res.status).toBe(200);
        expect(res.body.reserva_id).toBe(reserva.id);
        expect(res.body.Reserva).toEqual({
            id: reserva.id,
            hora: reserva.hora,
            estado: 'LLEGO',
            cantidad_personas: 4,
            cliente_id: cliente.id
        });
    });

    test('una orden sin reserva trae Reserva en null', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const res = await mesero.get(`/ordenes/${orden.id}`);
        expect(res.status).toBe(200);
        expect(res.body.reserva_id).toBeNull();
        expect(res.body.Reserva).toBeNull();
    });
});

describe('Mover la orden', () => {
    test('al moverla a otra mesa conserva su reserva', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(15));
        const orden = await abrirOrden(mesa, reserva);
        const destino = await mesaLibre();

        const res = await mesero.post(`/ordenes/${orden.id}/mover`).send({ mesa_id: destino.id });

        expect(res.status).toBe(200);
        await expect(Orden.findByPk(orden.id)).resolves.toMatchObject({ mesa_id: destino.id, reserva_id: reserva.id });
        expect((await mesero.get(`/ordenes/${orden.id}`)).body.Reserva).toMatchObject({ id: reserva.id });
    });
});

describe('Regla en la base: una reserva, una orden vigente', () => {
    async function reservaConOrden() {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(15));
        const orden = await abrirOrden(mesa, reserva);
        return { reserva, orden };
    }

    // Otra orden (de otra mesa) a la que se le pone la misma reserva a mano, saltándose el servicio
    const ponerReserva = (ordenId, reservaId) =>
        sequelize.query('UPDATE orden SET reserva_id = :reservaId WHERE id = :ordenId', {
            replacements: { ordenId, reservaId }
        });

    test('la misma reserva en dos órdenes vigentes no pasa el índice único', async () => {
        const { reserva } = await reservaConOrden();
        const otra = await abrirOrden(await mesaLibre());

        await expect(ponerReserva(otra.id, reserva.id)).rejects.toMatchObject({
            name: 'SequelizeUniqueConstraintError',
            parent: { constraint: 'orden_una_por_reserva' }
        });
    });

    test('una orden borrada (borrado lógico) no cuenta: la reserva puede quedar en otra orden', async () => {
        const { reserva, orden } = await reservaConOrden();
        expect((await mesero.delete(`/ordenes/${orden.id}`)).status).toBe(200);
        const otra = await abrirOrden(await mesaLibre());

        await expect(ponerReserva(otra.id, reserva.id)).resolves.toBeDefined();
    });

    test('una reserva que no existe no pasa la clave foránea', async () => {
        const orden = await abrirOrden(await mesaLibre());
        await expect(ponerReserva(orden.id, 2147483647)).rejects.toMatchObject({
            name: 'SequelizeForeignKeyConstraintError'
        });
    });
});
