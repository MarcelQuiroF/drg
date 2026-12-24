'use strict';

// Reservas: crear, cruces de horario, edición, llegada automática y vencimiento.
// Casos T9, T9b, T9c, R2 y R3 del análisis. Las horas se calculan desde "ahora" y los minutos
// de las ventanas se leen de la configuración, para no depender del valor del seed.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { Cliente, Configuracion, Reserva, Mesa, sequelize } = require('../../src/models');
const { actualizarReservasYMesas } = require('../../src/services/vencimientoReservasService');

let api;
let cliente;

const minutos = (n) => new Date(Date.now() + n * 60 * 1000);
// Desde #230 la base guarda el valor como texto
const config = async (clave) => Number((await Configuracion.findOne({ where: { clave }, rejectOnEmpty: true })).valor);

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente de prueba', telefono: '70000000' });
});

// La API no deja crear reservas en el pasado: se crean en el futuro y se mueve la hora en la base.
async function moverHora(id, hora) {
    await sequelize.query('UPDATE reserva SET hora = :hora WHERE id = :id', { replacements: { hora, id } });
}

function reservar(mesa, hora) {
    return api.post('/reservas').send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: hora.toISOString() });
}

describe('Crear una reserva', () => {
    test('una reserva futura en una mesa libre se crea PENDIENTE', async () => {
        const mesa = await mesaLibre();
        const res = await reservar(mesa, minutos(24 * 60));
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ mesa_id: mesa.id, estado: 'PENDIENTE' });
    });

    test('una reserva con hora pasada se rechaza con 400', async () => {
        const res = await reservar(await mesaLibre(), minutos(-60));
        expect(res.status).toBe(400);
    });

    test('sin cliente, mesa u hora responde 400', async () => {
        const res = await api.post('/reservas').send({ cliente_id: cliente.id });
        expect(res.status).toBe(400);
    });
});

describe('Cruces de horario (ventana_bloqueo)', () => {
    test('T9 · una segunda reserva de la misma mesa dentro de ventana_bloqueo se rechaza', async () => {
        const bloqueo = await config('ventana_bloqueo');
        const mesa = await mesaLibre();
        expect((await reservar(mesa, minutos(24 * 60))).status).toBe(201);
        const res = await reservar(mesa, minutos(24 * 60 + bloqueo - 10));
        expect(res.status).toBe(400);
        expect(await Reserva.count({ where: { mesa_id: mesa.id } })).toBe(1);
    });

    test('T9b · dos reservas de la misma mesa separadas por más que ventana_bloqueo se crean', async () => {
        const bloqueo = await config('ventana_bloqueo');
        const mesa = await mesaLibre();
        expect((await reservar(mesa, minutos(24 * 60))).status).toBe(201);
        expect((await reservar(mesa, minutos(24 * 60 + bloqueo + 10))).status).toBe(201);
    });

    test('T9f · RN-12: justo a la separación se acepta; un minuto menos, antes o después, no (#51)', async () => {
        const bloqueo = await config('ventana_bloqueo');
        const mesa = await mesaLibre();
        const hora = minutos(48 * 60);
        const a = (n) => new Date(hora.getTime() + n * 60 * 1000);
        expect((await reservar(mesa, hora)).status).toBe(201);
        expect((await reservar(mesa, a(bloqueo - 1))).status).toBe(400);
        expect((await reservar(mesa, a(-(bloqueo - 1)))).status).toBe(400);
        expect((await reservar(mesa, a(bloqueo))).status).toBe(201);
        expect((await reservar(mesa, a(-bloqueo))).status).toBe(201);
    });

    test('T9g · una reserva que ya pasó la tolerancia no ocupa el horario, aunque siga PENDIENTE (#51)', async () => {
        const mesa = await mesaLibre();
        const vieja = await reservar(mesa, minutos(24 * 60));
        await moverHora(vieja.body.id, minutos(-((await config('minutos_tolerancia')) + 1)));
        expect((await reservar(mesa, minutos(10))).status).toBe(201);
    });

    test('la misma hora en otra mesa no se cruza', async () => {
        const hora = minutos(24 * 60);
        expect((await reservar(await mesaLibre(), hora)).status).toBe(201);
        expect((await reservar(await mesaLibre(), hora)).status).toBe(201);
    });

    test('cancelar una reserva libera el horario', async () => {
        const mesa = await mesaLibre();
        const hora = minutos(24 * 60);
        const primera = await reservar(mesa, hora);
        expect((await api.delete(`/reservas/${primera.body.id}`)).status).toBe(200);
        expect((await reservar(mesa, hora)).status).toBe(201);
    });
});

describe('T9c · editar una reserva', () => {
    test('cambiar el estado responde 200', async () => {
        const reserva = (await reservar(await mesaLibre(), minutos(24 * 60))).body;
        const res = await api.put(`/reservas/${reserva.id}`).send({ estado: 'CANCELADA' });
        expect(res.status).toBe(200);
        expect(res.body.data.estado).toBe('CANCELADA');
    });

    test('T9d · mandar la misma mesa_id como texto, como lo hace el formulario, responde 200 (#50)', async () => {
        const mesa = await mesaLibre();
        const reserva = (await reservar(mesa, minutos(24 * 60))).body;
        const res = await api
            .put(`/reservas/${reserva.id}`)
            .send({ cliente_id: cliente.id, mesa_id: String(mesa.id), hora: reserva.hora });
        expect(res.status).toBe(200);
    });

    test('mover una reserva a otra mesa ocupada, con mesa_id como texto, responde 409 (#50)', async () => {
        const hora = minutos(24 * 60);
        const origen = await mesaLibre();
        const destino = await mesaLibre();
        const reserva = await reservar(origen, hora);
        expect(reserva.status).toBe(201);
        expect((await reservar(destino, hora)).status).toBe(201);

        const res = await api.put(`/reservas/${reserva.body.id}`).send({ mesa_id: String(destino.id) });

        expect(res.status).toBe(409);
        expect(res.body.message).toBe('La mesa ya tiene una reserva en ese horario.');
        await expect(Reserva.findByPk(reserva.body.id)).resolves.toMatchObject({ mesa_id: origen.id });
    });

    test('mandar la misma mesa_id como número responde 200', async () => {
        const mesa = await mesaLibre();
        const reserva = (await reservar(mesa, minutos(24 * 60))).body;
        const res = await api.put(`/reservas/${reserva.id}`).send({ mesa_id: mesa.id, hora: reserva.hora });
        expect(res.status).toBe(200);
    });

    test('una reserva pasada se puede marcar CANCELADA si no se reenvía la hora', async () => {
        const reserva = (await reservar(await mesaLibre(), minutos(24 * 60))).body;
        await moverHora(reserva.id, minutos(-5));
        const res = await api.put(`/reservas/${reserva.id}`).send({ estado: 'CANCELADA' });
        expect(res.status).toBe(200);
    });

    test('una reserva pasada se puede marcar LLEGO aunque el formulario reenvíe la misma hora', async () => {
        const mesa = await mesaLibre();
        const reserva = (await reservar(mesa, minutos(24 * 60))).body;
        const pasada = minutos(-5);
        await moverHora(reserva.id, pasada);
        const res = await api
            .put(`/reservas/${reserva.id}`)
            .send({ mesa_id: String(mesa.id), hora: pasada.toISOString(), estado: 'LLEGO' });
        // #50 temía que fallara la validación isFuture: no pasa, porque Sequelize solo valida
        // los campos que cambian y la hora es la misma
        expect(res.status).toBe(200);
        expect(res.body.data.estado).toBe('LLEGO');
    });

    test('cambiar la hora por otra en el pasado responde 400', async () => {
        const reserva = (await reservar(await mesaLibre(), minutos(24 * 60))).body;
        await moverHora(reserva.id, minutos(-5));
        const res = await api.put(`/reservas/${reserva.id}`).send({ hora: minutos(-10).toISOString() });
        expect(res.status).toBe(400);
    });
});

describe('Cancelar una reserva (RF-28)', () => {
    test('R4 · DELETE deja la reserva en estado CANCELADA y la quita de la lista de pendientes (#50)', async () => {
        const reserva = (await reservar(await mesaLibre(), minutos(24 * 60))).body;
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
        const detalle = await api.get(`/reservas/${reserva.id}`);
        expect(detalle.status).toBe(200);
        expect(detalle.body).toMatchObject({ estado: 'CANCELADA' });
        const listado = await api.get('/reservas');
        expect(listado.status).toBe(200);
        expect(listado.body.map((r) => r.id)).not.toContain(reserva.id);
    });
});

describe('R2 · llegada al abrir la orden (ventana_llegada)', () => {
    test('confirmar la reserva al abrir la orden, dentro de ventana_llegada, la marca LLEGO', async () => {
        const mesa = await mesaLibre();
        const reserva = (await reservar(mesa, minutos(15))).body;
        const datos = { mesa_id: mesa.id, reserva_id: reserva.id };
        expect((await api.post('/ordenes').send(datos)).status).toBe(201);
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'LLEGO' });
    });

    test('una reserva fuera de ventana_llegada sigue PENDIENTE', async () => {
        const llegada = await config('ventana_llegada');
        const mesa = await mesaLibre();
        const reserva = (await reservar(mesa, minutos(llegada + 30))).body;
        expect((await api.post('/ordenes').send({ mesa_id: mesa.id })).status).toBe(201);
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'PENDIENTE' });
    });

    test('la mesa con una reserva dentro de ventana_llegada aparece reservada (estado 3) en GET /mesas', async () => {
        const mesa = await mesaLibre();
        expect((await reservar(mesa, minutos(15))).status).toBe(201);
        const mesas = (await api.get('/mesas')).body;
        expect(mesas.find((m) => m.id === mesa.id).estado).toBe(3);
    });
});

describe('R3 · reserva vencida (RN-02)', () => {
    async function reservaVencida(mesa) {
        const tolerancia = await config('minutos_tolerancia');
        const reserva = (await reservar(mesa, minutos(24 * 60))).body;
        await moverHora(reserva.id, minutos(-(tolerancia + 5)));
        return reserva;
    }

    test('pasada la tolerancia, no sale en la lista de pendientes y la tarea la pasa a EXPIRADA', async () => {
        const reserva = await reservaVencida(await mesaLibre());
        const res = await api.get('/reservas');
        expect(res.status).toBe(200);
        expect(res.body.map((r) => r.id)).not.toContain(reserva.id);
        await actualizarReservasYMesas();
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'EXPIRADA' });
    });

    test('al vencer la reserva, la mesa reservada vuelve a libre', async () => {
        const mesa = await mesaLibre();
        await mesa.update({ estado: 3 });
        const reserva = await reservaVencida(mesa);
        await actualizarReservasYMesas();
        const mesas = (await api.get('/mesas')).body;
        expect(mesas.find((m) => m.id === mesa.id).estado).toBe(0);
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'EXPIRADA' });
        await expect(Mesa.findByPk(mesa.id)).resolves.toMatchObject({ estado: 0 });
    });
});
