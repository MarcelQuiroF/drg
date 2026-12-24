'use strict';

// #49 (RF-06, RN-12): abrir una orden en una mesa que una reserva ya aparta no la ocupa sin preguntar. El servidor
// responde 409 MESA_RESERVADA con los datos de la reserva y solo la abre, y la marca LLEGO, si el personal confirma
// esa reserva (`reserva_id`). Los bordes de la ventana están en vencimiento.test.js.
const { randomUUID } = require('node:crypto');
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { Cliente, Mesa, Orden, Reserva, sequelize } = require('../../src/models');

const [LIBRE, OCUPADA, RESERVADA] = [0, 1, 3];

let api;
let cliente;

const minutos = (n) => new Date(Date.now() + n * 60 * 1000);
const estadoDe = async (mesa) => (await Mesa.findByPk(mesa.id)).estado;
const estadoReserva = async (reserva) => (await Reserva.findByPk(reserva.id)).estado;
const ordenesDe = (mesa) => Orden.count({ where: { mesa_id: mesa.id } });
const abrir = (mesa, datos = {}) => api.post('/ordenes').send({ mesa_id: mesa.id, ...datos });

async function conReserva(datos = {}) {
    const mesa = await mesaLibre();
    const res = await api
        .post('/reservas')
        .send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(15).toISOString(), ...datos });
    expect(res.status).toBe(201);
    return { mesa, reserva: res.body };
}

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Ana Reservada', telefono: '70000049' });
});

describe('Sin confirmar', () => {
    test('409 MESA_RESERVADA con el nombre, la hora y las personas, y no cambia nada', async () => {
        const { mesa, reserva } = await conReserva({ cantidad_personas: 4 });

        const res = await abrir(mesa);

        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_RESERVADA');
        // toEqual: ni el teléfono ni el CI del cliente salen en la respuesta
        expect(res.body.reserva).toEqual({
            id: reserva.id,
            hora: reserva.hora,
            cantidad_personas: 4,
            cliente: 'Ana Reservada'
        });
        expect(res.body.message).toMatch(/reserva a las \d{2}:\d{2} a nombre de Ana Reservada/);
        expect(await ordenesDe(mesa)).toBe(0);
        expect(await estadoReserva(reserva)).toBe('PENDIENTE');
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('un cliente sin nombre: el mensaje no lo inventa', async () => {
        const sinNombre = await Cliente.create({ telefono: '70000050' });
        const { mesa } = await conReserva({ cliente_id: sinNombre.id });
        const res = await abrir(mesa);
        expect(res.status).toBe(409);
        expect(res.body.reserva.cliente).toBeNull();
        expect(res.body.message).toMatch(/^La mesa tiene una reserva a las \d{2}:\d{2}\. /);
    });

    test('si el cliente ya figura como LLEGO, no hay nada que preguntar', async () => {
        const { mesa, reserva } = await conReserva();
        expect((await api.put(`/reservas/${reserva.id}`).send({ estado: 'LLEGO' })).status).toBe(200);
        expect((await abrir(mesa)).status).toBe(201);
    });

    test('una mesa ocupada responde que está ocupada, no pregunta por la reserva', async () => {
        const mesa = await mesaLibre();
        expect((await abrir(mesa)).status).toBe(201);
        await Reserva.create({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(30) });
        const res = await abrir(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBeUndefined();
        expect(res.body.message).toMatch(/ocupada/);
    });
});

describe('Confirmada', () => {
    test('después del aviso, la misma clave abre la orden, con la reserva en LLEGO', async () => {
        const { mesa, reserva } = await conReserva();
        const clave = randomUUID();
        expect((await abrir(mesa, { clave })).status).toBe(409);

        const res = await abrir(mesa, { clave, reserva_id: reserva.id });

        expect(res.status).toBe(201);
        expect(res.body.orden.reserva_id).toBe(reserva.id);
        expect(await estadoReserva(reserva)).toBe('LLEGO');
        expect(await estadoDe(mesa)).toBe(OCUPADA);

        const reintento = await abrir(mesa, { clave, reserva_id: reserva.id });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, orden: { id: res.body.orden.id } });
    });

    test('confirmar otra reserva no sirve: vuelve a preguntar por la que aparta la mesa', async () => {
        const { mesa, reserva } = await conReserva();
        const otra = await conReserva();
        const res = await abrir(mesa, { reserva_id: otra.reserva.id });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'MESA_RESERVADA', reserva: { id: reserva.id } });
        expect(await estadoReserva(reserva)).toBe('PENDIENTE');
        expect(await estadoReserva(otra.reserva)).toBe('PENDIENTE');
    });

    test('si la reserva se canceló mientras se preguntaba, 409 RESERVA_CAMBIO; sin ella, la mesa se abre', async () => {
        const { mesa, reserva } = await conReserva();
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);

        const res = await abrir(mesa, { reserva_id: reserva.id });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('RESERVA_CAMBIO');
        expect(await ordenesDe(mesa)).toBe(0);
        expect(await estadoDe(mesa)).toBe(LIBRE);

        expect((await abrir(mesa)).status).toBe(201);
        expect(await estadoReserva(reserva)).toBe('CANCELADA');
    });

    test.each(['abc', -1, 1.5, {}])('reserva_id %p: 400', async (reservaId) => {
        const { mesa, reserva } = await conReserva();
        expect((await abrir(mesa, { reserva_id: reservaId })).status).toBe(400);
        expect(await estadoReserva(reserva)).toBe('PENDIENTE');
    });
});

describe('Concurrencia', () => {
    test('una cancelación en curso cuando llega la confirmación: vale la cancelación', async () => {
        const { mesa, reserva } = await conReserva();
        const t = await sequelize.transaction();
        await Reserva.update({ estado: 'CANCELADA' }, { where: { id: reserva.id }, transaction: t });
        const apertura = abrir(mesa, { reserva_id: reserva.id }).then((r) => r);
        await new Promise((r) => setTimeout(r, 500));
        await t.commit();

        const res = await apertura;
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('RESERVA_CAMBIO');
        expect(await estadoReserva(reserva)).toBe('CANCELADA');
        expect(await ordenesDe(mesa)).toBe(0);
    });

    test('dos meseros confirman la misma reserva a la vez: se abre una sola orden', async () => {
        const rondas = 6;
        const casos = [];
        for (let n = 0; n < rondas; n++) casos.push(await conReserva());
        const estados = await repetirCarrera(rondas, (n) => {
            const { mesa, reserva } = casos[n - 1];
            return [abrir(mesa, { reserva_id: reserva.id }), abrir(mesa, { reserva_id: reserva.id })];
        });
        expect(estados).toEqual(Array(rondas).fill([201, 409]));
        for (const { mesa, reserva } of casos) {
            expect(await ordenesDe(mesa)).toBe(1);
            expect(await estadoReserva(reserva)).toBe('LLEGO');
        }
    });
});
