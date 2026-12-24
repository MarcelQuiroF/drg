'use strict';

// #157: al cancelar una reserva, o moverla a otra mesa u hora, la mesa que ya figuraba como "reservada"
// (estado 3) vuelve a libre si no le queda otra reserva próxima. Se mira la fila de la mesa en la base y no
// GET /mesas, porque la mesa se libera en la misma transacción que cambia la reserva.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { Cliente, Configuracion, Mesa, Reserva, sequelize } = require('../../src/models');
const { actualizarReservasYMesas } = require('../../src/services/vencimientoReservasService');

const LIBRE = 0;
const OCUPADA = 1;
const RESERVADA = 3;

let api;
let cliente;

const minutos = (n) => new Date(Date.now() + n * 60 * 1000);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const estadoDe = async (mesa) => (await Mesa.findByPk(mesa.id)).estado;

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente que cancela', telefono: '70000157' });
});

async function reservar(mesa, hora) {
    const res = await api
        .post('/reservas')
        .send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: hora.toISOString() });
    expect(res.status).toBe(201);
    return res.body;
}

// Una mesa con una reserva dentro de 15 minutos (ventana_llegada es 60): queda apartada al reservar (#51)
async function mesaReservada() {
    const mesa = await mesaLibre();
    const reserva = await reservar(mesa, minutos(15));
    expect(await estadoDe(mesa)).toBe(RESERVADA);
    return { mesa, reserva };
}

describe('Cancelar la reserva libera la mesa', () => {
    test('con DELETE', async () => {
        const { mesa, reserva } = await mesaReservada();
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
        const mesas = (await api.get('/mesas')).body;
        expect(mesas.find((m) => m.id === mesa.id).estado).toBe(LIBRE);
    });

    test('con PUT { estado: CANCELADA }', async () => {
        const { mesa, reserva } = await mesaReservada();
        expect((await api.put(`/reservas/${reserva.id}`).send({ estado: 'CANCELADA' })).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('si a la mesa le queda otra reserva próxima, sigue reservada', async () => {
        const { mesa, reserva } = await mesaReservada();
        // La API no deja dos reservas tan juntas (ventana_bloqueo): se crea en la base, como si el ADMIN
        // hubiera bajado esa ventana
        await Reserva.create({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(20) });
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('una reserva de otro día en la misma mesa no la deja reservada', async () => {
        const { mesa, reserva } = await mesaReservada();
        await reservar(mesa, minutos(24 * 60));
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('cancelar la de otro día no libera la mesa que espera a la reserva de hoy', async () => {
        const { mesa } = await mesaReservada();
        const deManana = await reservar(mesa, minutos(24 * 60));
        expect((await api.delete(`/reservas/${deManana.id}`)).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('no libera una mesa ocupada', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(24 * 60));
        expect((await api.post('/ordenes').send({ mesa_id: mesa.id })).status).toBe(201);
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(OCUPADA);
    });

    test('cancelar una reserva que no existe responde 404', async () => {
        expect((await api.delete('/reservas/2147483647')).status).toBe(404);
    });
});

describe('Mover la reserva libera la mesa', () => {
    test('a otra mesa: la anterior queda libre y la nueva, reservada', async () => {
        const { mesa, reserva } = await mesaReservada();
        const destino = await mesaLibre();
        expect((await api.put(`/reservas/${reserva.id}`).send({ mesa_id: destino.id })).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
        expect((await api.get('/mesas')).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
        expect(await estadoDe(destino)).toBe(RESERVADA);
    });

    test('a otra hora, lejos: la mesa queda libre', async () => {
        const { mesa, reserva } = await mesaReservada();
        const res = await api.put(`/reservas/${reserva.id}`).send({ hora: minutos(24 * 60).toISOString() });
        expect(res.status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('a otra hora que sigue siendo próxima: la mesa sigue reservada', async () => {
        const { mesa, reserva } = await mesaReservada();
        const res = await api.put(`/reservas/${reserva.id}`).send({ hora: minutos(20).toISOString() });
        expect(res.status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('si el cambio se rechaza (409), la mesa sigue reservada', async () => {
        const { mesa, reserva } = await mesaReservada();
        const destino = await mesaLibre();
        await reservar(destino, minutos(15));
        expect((await api.put(`/reservas/${reserva.id}`).send({ mesa_id: destino.id })).status).toBe(409);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });
});

describe('Cambios que no liberan la mesa', () => {
    test('marcar LLEGO: el cliente ya está y la mesa sigue apartada hasta abrir la orden', async () => {
        const { mesa, reserva } = await mesaReservada();
        expect((await api.put(`/reservas/${reserva.id}`).send({ estado: 'LLEGO' })).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('cambiar solo la cantidad de personas', async () => {
        const { mesa, reserva } = await mesaReservada();
        expect((await api.put(`/reservas/${reserva.id}`).send({ cantidad_personas: 3 })).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });
});

describe('Concurrencia', () => {
    test('la tarea que aparta mesas, mientras se cancela: no marca la mesa con la reserva ya cancelada', async () => {
        // Una cancelación "lenta": tiene la mesa bloqueada y la reserva cancelada sin confirmar. La tarea todavía
        // ve la reserva PENDIENTE; si marcara la mesa con esa lectura, quedaría reservada sin ninguna reserva que
        // después la libere. La reserva se crea en la base para que la mesa empiece libre.
        const mesa = await mesaLibre();
        const reserva = await Reserva.create({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(15) });
        const t = await sequelize.transaction();
        await Mesa.findByPk(mesa.id, { transaction: t, lock: t.LOCK.UPDATE });
        await Reserva.update({ estado: 'CANCELADA' }, { where: { id: reserva.id }, transaction: t });
        const tarea = actualizarReservasYMesas();
        await esperar(500);
        await t.commit();

        await tarea;
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('cancelar dos veces a la vez, con la tarea en el medio, deja la mesa libre', async () => {
        const rondas = 8;
        const casos = [];
        for (let n = 0; n < rondas; n++) {
            const mesa = await mesaLibre();
            casos.push({ mesa, reserva: await reservar(mesa, minutos(15)) });
        }
        const estados = await repetirCarrera(rondas, (n) => [
            actualizarReservasYMesas().then(() => ({ status: 200 })),
            api.delete(`/reservas/${casos[n - 1].reserva.id}`),
            api.delete(`/reservas/${casos[n - 1].reserva.id}`)
        ]);
        expect(estados).toEqual(Array(rondas).fill([200, 200, 200]));
        for (const { mesa } of casos) expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('dos reservas que se cruzan de mesa a la vez no se traban (sin deadlock)', async () => {
        // Cada movimiento bloquea las dos mesas. Si cada uno empezara por la suya, los dos quedarían
        // esperando la del otro y PostgreSQL cortaría uno (500); por eso van de menor a mayor id.
        const rondas = 8;
        const casos = [];
        for (let n = 0; n < rondas; n++) {
            const [a, b] = [await mesaLibre(), await mesaLibre()];
            casos.push({
                a,
                b,
                deA: await reservar(a, minutos(24 * 60)),
                deB: await reservar(b, minutos(48 * 60))
            });
        }
        const estados = await repetirCarrera(rondas, (n) => {
            const { a, b, deA, deB } = casos[n - 1];
            return [
                api.put(`/reservas/${deA.id}`).send({ mesa_id: b.id }),
                api.put(`/reservas/${deB.id}`).send({ mesa_id: a.id })
            ];
        });
        expect(estados).toEqual(Array(rondas).fill([200, 200]));
    });

    test('si otra persona mueve la reserva mientras tanto, cancelar responde 409 y se puede reintentar', async () => {
        const { mesa, reserva } = await mesaReservada();
        const destino = await mesaLibre();
        const t = await sequelize.transaction();
        await Mesa.findByPk(mesa.id, { transaction: t, lock: t.LOCK.UPDATE });
        await Reserva.update({ mesa_id: destino.id }, { where: { id: reserva.id }, transaction: t });
        const cancelar = api.delete(`/reservas/${reserva.id}`).then((r) => r);
        await esperar(500);
        await t.commit();

        const res = await cancelar;
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('RESERVA_CAMBIO');
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado: 'PENDIENTE' });
        expect((await api.delete(`/reservas/${reserva.id}`)).status).toBe(200);
    });
});

describe('Reserva vencida (RF-29, RN-02)', () => {
    // Antes GET /reservas la pasaba a EXPIRADA sin tocar la mesa, y GET /mesas solo liberaba las que vencía él
    test('aunque la lista de reservas se abra primero, la mesa también vuelve a libre (#51)', async () => {
        const { mesa, reserva } = await mesaReservada();
        const { valor } = await Configuracion.findOne({ where: { clave: 'minutos_tolerancia' }, rejectOnEmpty: true });
        await sequelize.query('UPDATE reserva SET hora = :hora WHERE id = :id', {
            replacements: { hora: minutos(-(Number(valor) + 5)), id: reserva.id }
        });
        expect((await api.get('/reservas')).status).toBe(200);
        await actualizarReservasYMesas();
        expect((await api.get('/mesas')).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });
});
