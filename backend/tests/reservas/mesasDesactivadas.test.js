'use strict';

// #289: una mesa desactivada, o de un piso desactivado, no se reserva (RF-03, RN-09), y crear o mover
// una reserva bloquea la mesa (FOR UPDATE) igual que desactivarla (#48). Sin ese bloqueo, una reserva
// creada mientras se desactiva la mesa lee la mesa todavía activa y se cuela.
const { repetirCarrera } = require('../soporte/carreras');
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { Cliente, Mesa, Piso, Reserva, sequelize } = require('../../src/models');

let api;
let cliente;
let pisoApagado;

const enDias = (dias, minutosExtra = 0) => new Date(Date.now() + (dias * 24 * 60 + minutosExtra) * 60 * 1000);

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente #289', telefono: '70000289' });
    pisoApagado = await Piso.create({ nombre: 'Terraza cerrada', numero: 289, activo: false });
});

function reservar(mesa, hora = enDias(1)) {
    return api.post('/reservas').send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: hora.toISOString() });
}

async function reservaEn(mesa, hora = enDias(1)) {
    const res = await reservar(mesa, hora);
    expect(res.status).toBe(201);
    return res.body;
}

describe('Crear una reserva', () => {
    test('en una mesa desactivada responde 409 MESA_DESACTIVADA y no la crea', async () => {
        const mesa = await mesaLibre({ activo: false });
        const res = await reservar(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_DESACTIVADA');
        expect(res.body.message).toMatch(/desactivada/);
        expect(await Reserva.count({ where: { mesa_id: mesa.id } })).toBe(0);
    });

    test('en una mesa activa de un piso desactivado responde 409 PISO_DESACTIVADO', async () => {
        // Dato de antes de #48: hoy una mesa activa no puede quedar en un piso apagado
        const mesa = await mesaLibre({ piso_id: pisoApagado.id });
        const res = await reservar(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PISO_DESACTIVADO');
        expect(res.body.message).toMatch(/Terraza cerrada/);
        expect(await Reserva.count({ where: { mesa_id: mesa.id } })).toBe(0);
    });
});

describe('Mover una reserva a otra mesa', () => {
    test('a una mesa desactivada responde 409 y la reserva sigue en su mesa', async () => {
        const origen = await mesaLibre();
        const reserva = await reservaEn(origen);
        const destino = await mesaLibre({ activo: false });

        const res = await api.put(`/reservas/${reserva.id}`).send({ mesa_id: destino.id });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_DESACTIVADA');
        expect((await Reserva.findByPk(reserva.id)).mesa_id).toBe(origen.id);
    });

    test('a una mesa de un piso desactivado responde 409 PISO_DESACTIVADO', async () => {
        const reserva = await reservaEn(await mesaLibre());
        const destino = await mesaLibre({ piso_id: pisoApagado.id });

        const res = await api.put(`/reservas/${reserva.id}`).send({ mesa_id: String(destino.id) });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PISO_DESACTIVADO');
    });

    test('regresión: a una mesa activa se mueve como antes', async () => {
        const reserva = await reservaEn(await mesaLibre());
        const destino = await mesaLibre();
        const res = await api.put(`/reservas/${reserva.id}`).send({ mesa_id: destino.id });
        expect(res.status).toBe(200);
        expect((await Reserva.findByPk(reserva.id)).mesa_id).toBe(destino.id);
    });

    test('una reserva que ya estaba en una mesa desactivada se puede cambiar de hora o cancelar', async () => {
        // Datos de antes de #289: si no, no habría cómo corregirla
        const mesa = await mesaLibre();
        const reserva = await reservaEn(mesa);
        await Mesa.update({ activo: false }, { where: { id: mesa.id } });

        const res = await api.put(`/reservas/${reserva.id}`).send({ hora: enDias(2).toISOString() });
        expect(res.status).toBe(200);
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
    });
});

// Una desactivación "lenta": la prueba hace lo que hace PUT /mesas/:id con { activo: false } (#48),
// bloquear la mesa y apagarla, sin confirmar todavía. Sin el FOR UPDATE de la mesa al reservar, la
// reserva leería la mesa todavía activa (lo no confirmado no se ve) y se crearía: 201.
async function desactivacionEnCurso(mesa) {
    const t = await sequelize.transaction();
    await sequelize.query('SELECT id FROM mesa WHERE id = :id FOR UPDATE', {
        replacements: { id: mesa.id },
        transaction: t
    });
    await sequelize.query('UPDATE mesa SET activo = false WHERE id = :id', {
        replacements: { id: mesa.id },
        transaction: t
    });
    return t;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

describe('Concurrencia: reservar mientras se desactiva la mesa', () => {
    test('crear la reserva espera a la desactivación y responde 409', async () => {
        const mesa = await mesaLibre();
        const t = await desactivacionEnCurso(mesa);
        // .then: Supertest manda el pedido recién cuando alguien lo espera
        const pedido = reservar(mesa).then((r) => r);
        await esperar(500);
        await t.commit();

        const res = await pedido;
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_DESACTIVADA');
        expect(await Reserva.count({ where: { mesa_id: mesa.id } })).toBe(0);
    });

    test('mover una reserva a esa mesa espera a la desactivación y responde 409', async () => {
        const reserva = await reservaEn(await mesaLibre());
        const destino = await mesaLibre();
        const t = await desactivacionEnCurso(destino);
        const pedido = api
            .put(`/reservas/${reserva.id}`)
            .send({ mesa_id: destino.id })
            .then((r) => r);
        await esperar(500);
        await t.commit();

        const res = await pedido;
        expect(res.status).toBe(409);
        expect(await Reserva.count({ where: { mesa_id: destino.id } })).toBe(0);
    });

    test('si la desactivación se deshace, la reserva sigue y se crea', async () => {
        const mesa = await mesaLibre();
        const t = await desactivacionEnCurso(mesa);
        const pedido = reservar(mesa).then((r) => r);
        await esperar(200);
        await t.rollback();
        expect((await pedido).status).toBe(201);
    });
});

describe('Concurrencia: dos reservas a la vez', () => {
    // El mismo bloqueo de la mesa ordena dos reservas que llegan juntas: la segunda espera, ve la
    // primera y choca por ventana_bloqueo (400, como hoy fuera de la carrera). Sin el bloqueo, las dos
    // revisan el horario antes de que la otra exista y quedan dos reservas a la misma hora.
    test('en la misma mesa y a la misma hora queda una sola', async () => {
        const rondas = 8;
        const mesas = [];
        for (let n = 0; n < rondas; n++) mesas.push(await mesaLibre());
        const hora = enDias(3);

        const estados = await repetirCarrera(rondas, (n) => [
            reservar(mesas[n - 1], hora),
            reservar(mesas[n - 1], hora)
        ]);
        expect(estados).toEqual(Array(rondas).fill([201, 400]));
        for (const mesa of mesas) expect(await Reserva.count({ where: { mesa_id: mesa.id } })).toBe(1);
    });
});

describe('Concurrencia: reservar y desactivar la mesa a la vez (#296)', () => {
    // PUT /mesas/:id { activo: false } bloquea la mesa y cuenta sus reservas pendientes (#48); crear la
    // reserva bloquea la misma mesa. Gana uno y el otro responde 409: o la reserva ve la mesa apagada, o
    // la desactivación ve la reserva. Sin el bloqueo al reservar, las dos terminan bien ([200, 201]).
    test('nunca terminan bien las dos', async () => {
        const admin = await comoRol('ADMIN');
        const rondas = 8;
        const mesas = [];
        for (let n = 0; n < rondas; n++) mesas.push(await mesaLibre());

        const estados = await repetirCarrera(rondas, (n) => [
            admin.put(`/mesas/${mesas[n - 1].id}`).send({ activo: false }),
            reservar(mesas[n - 1])
        ]);
        for (const ronda of estados)
            expect([
                [201, 409],
                [200, 409]
            ]).toContainEqual(ronda);
        for (const mesa of mesas) {
            const desactivada = !(await Mesa.findByPk(mesa.id)).activo;
            const reservas = await Reserva.count({ where: { mesa_id: mesa.id, estado: 'PENDIENTE' } });
            expect(desactivada && reservas > 0).toBe(false);
        }
    });
});
