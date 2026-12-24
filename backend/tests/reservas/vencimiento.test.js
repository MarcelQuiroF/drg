'use strict';

// #51 (RF-29, RN-02, RN-12): lo que cambia en una reserva y en su mesa solo porque pasa el tiempo. Todo lo hace
// vencimientoReservasService. Los bordes se prueban con el reloj del servidor puesto a una hora exacta
// (jest.spyOn de utils/reloj), con una reserva para mañana a las 20:00, como el ejemplo de la issue.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { Cliente, Mesa, Orden, Reserva, sequelize } = require('../../src/models');
const reloj = require('../../src/utils/reloj');
const vencimiento = require('../../src/services/vencimientoReservasService');

const { actualizarReservasYMesas, programarVencimiento } = vencimiento;
const [LIBRE, OCUPADA, RESERVADA] = [0, 1, 3];
const UN_MINUTO = 60 * 1000;

let api;
let cliente;

const minutos = (n) => new Date(Date.now() + n * UN_MINUTO);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const estadoDe = async (mesa) => (await Mesa.findByPk(mesa.id)).estado;
const estadoReserva = async (reserva) => (await Reserva.findByPk(reserva.id)).estado;

const las20 = new Date();
las20.setDate(las20.getDate() + 1);
las20.setHours(20, 0, 0, 0);
const sonLas = (fecha) => jest.spyOn(reloj, 'ahora').mockImplementation(() => new Date(fecha));
const alas20 = (min, ms = 0) => new Date(las20.getTime() + min * UN_MINUTO + ms);

// En la base y no por la API: así la mesa empieza libre y la reserva puede tener una hora pasada
async function conReserva(hora, datosMesa = {}) {
    const mesa = await mesaLibre(datosMesa);
    const reserva = await Reserva.create({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(24 * 60) });
    await sequelize.query('UPDATE reserva SET hora = :hora WHERE id = :id', {
        replacements: { hora, id: reserva.id }
    });
    return { mesa, reserva };
}

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente que no llega', telefono: '70000051' });
});

afterEach(async () => {
    jest.restoreAllMocks();
    if (!process.env.MOSTRAR_LOGS) {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    }
    // Cada prueba con sus reservas: la tarea las mira todas
    await Reserva.update({ estado: 'CANCELADA' }, { where: { estado: 'PENDIENTE' } });
});

describe('Bordes con una reserva a las 20:00', () => {
    test('la mesa sigue libre hasta las 19:00 y a las 19:00 queda reservada (RN-12)', async () => {
        const { mesa, reserva } = await conReserva(las20);
        sonLas(alas20(-60, -1));
        await actualizarReservasYMesas();
        expect(await estadoDe(mesa)).toBe(LIBRE);

        sonLas(alas20(-60));
        await actualizarReservasYMesas();
        expect(await estadoDe(mesa)).toBe(RESERVADA);
        expect(await estadoReserva(reserva)).toBe('PENDIENTE');
    });

    test('a las 20:30 todavía se la espera; pasadas las 20:30 vence y la mesa queda libre (RN-02)', async () => {
        const { mesa, reserva } = await conReserva(las20);
        sonLas(alas20(30));
        await actualizarReservasYMesas();
        expect(await estadoReserva(reserva)).toBe('PENDIENTE');
        expect(await estadoDe(mesa)).toBe(RESERVADA);

        sonLas(alas20(30, 1));
        await actualizarReservasYMesas();
        expect(await estadoReserva(reserva)).toBe('EXPIRADA');
        expect(await estadoDe(mesa)).toBe(LIBRE);
    });

    test('abrir una orden antes de las 19:00 no pregunta; desde las 19:00 hay que confirmar la reserva (#49)', async () => {
        const antes = await conReserva(las20);
        const desde = await conReserva(las20);
        sonLas(alas20(-60, -1));
        expect((await api.post('/ordenes').send({ mesa_id: antes.mesa.id })).status).toBe(201);
        expect(await estadoReserva(antes.reserva)).toBe('PENDIENTE');

        sonLas(alas20(-60));
        const sinConfirmar = await api.post('/ordenes').send({ mesa_id: desde.mesa.id });
        expect(sinConfirmar.status).toBe(409);
        expect(sinConfirmar.body.codigo).toBe('MESA_RESERVADA');
        expect(await estadoReserva(desde.reserva)).toBe('PENDIENTE');

        const datos = { mesa_id: desde.mesa.id, reserva_id: desde.reserva.id };
        expect((await api.post('/ordenes').send(datos)).status).toBe(201);
        expect(await estadoReserva(desde.reserva)).toBe('LLEGO');
    });
});

describe('La tarea', () => {
    test('una mesa ocupada sigue ocupada aunque venza su reserva', async () => {
        const { mesa, reserva } = await conReserva(minutos(-45), { estado: OCUPADA });
        await actualizarReservasYMesas();
        expect(await estadoReserva(reserva)).toBe('EXPIRADA');
        expect(await estadoDe(mesa)).toBe(OCUPADA);
    });

    test('si vence una y la mesa tiene otra próxima, sigue reservada', async () => {
        const { mesa, reserva } = await conReserva(minutos(-45), { estado: RESERVADA });
        const otra = await Reserva.create({ cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(50) });
        await actualizarReservasYMesas();
        expect(await estadoReserva(reserva)).toBe('EXPIRADA');
        expect(await estadoReserva(otra)).toBe('PENDIENTE');
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('no toca una reserva que llegó ni libera su mesa', async () => {
        const { mesa, reserva } = await conReserva(minutos(-45), { estado: RESERVADA });
        await reserva.update({ estado: 'LLEGO' });
        await actualizarReservasYMesas();
        expect(await estadoReserva(reserva)).toBe('LLEGO');
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('GET /mesas y GET /reservas solo leen', async () => {
        const vencida = await conReserva(minutos(-45), { estado: RESERVADA });
        const proxima = await conReserva(minutos(50));
        expect((await api.get('/mesas')).status).toBe(200);
        expect((await api.get('/reservas')).status).toBe(200);
        expect(await estadoReserva(vencida.reserva)).toBe('PENDIENTE');
        expect(await estadoDe(vencida.mesa)).toBe(RESERVADA);
        expect(await estadoDe(proxima.mesa)).toBe(LIBRE);
    });

    test('corre al programarla y se repite sola; un error no la detiene', async () => {
        const primera = await conReserva(minutos(-45), { estado: RESERVADA });
        const tarea = programarVencimiento(50);
        try {
            await esperar(300);
            expect(await estadoReserva(primera.reserva)).toBe('EXPIRADA');

            const falla = jest.spyOn(Reserva, 'findAll').mockRejectedValue(new Error('la base no responde'));
            await esperar(200);
            expect(falla).toHaveBeenCalled();
            falla.mockRestore();

            const segunda = await conReserva(minutos(-45), { estado: RESERVADA });
            await esperar(300);
            expect(await estadoReserva(segunda.reserva)).toBe('EXPIRADA');
            expect(await estadoDe(segunda.mesa)).toBe(LIBRE);
        } finally {
            clearInterval(tarea);
            await esperar(100); // que termine la vuelta en curso
        }
    });
});

describe('Concurrencia', () => {
    test('si marcan LLEGO justo cuando vence, vale LLEGO y la mesa no se libera', async () => {
        const { mesa, reserva } = await conReserva(minutos(-45), { estado: RESERVADA });
        const t = await sequelize.transaction();
        await Mesa.findByPk(mesa.id, { transaction: t, lock: t.LOCK.UPDATE });
        await Reserva.update({ estado: 'LLEGO' }, { where: { id: reserva.id }, transaction: t });
        await Mesa.update({ estado: OCUPADA }, { where: { id: mesa.id }, transaction: t });
        const tarea = actualizarReservasYMesas(); // ya la vio PENDIENTE y espera la mesa
        await esperar(500);
        await t.commit();

        await tarea;
        expect(await estadoReserva(reserva)).toBe('LLEGO');
        expect(await estadoDe(mesa)).toBe(OCUPADA);
    });

    test('dos vueltas a la vez, con la apertura de una orden y una cancelación, no se traban', async () => {
        const rondas = 8;
        const casos = [];
        for (let n = 0; n < rondas; n++) {
            casos.push({
                vencida: await conReserva(minutos(-45), { estado: RESERVADA }),
                otra: await conReserva(minutos(50))
            });
        }
        const vuelta = () => actualizarReservasYMesas().then(() => ({ status: 200 }));
        const estados = await repetirCarrera(rondas, (n) => [
            vuelta(),
            vuelta(),
            api.post('/ordenes').send({ mesa_id: casos[n - 1].vencida.mesa.id }),
            api.delete(`/reservas/${casos[n - 1].otra.reserva.id}`)
        ]);
        expect(estados).toEqual(Array(rondas).fill([200, 200, 200, 201]));
        for (const { vencida, otra } of casos) {
            expect(await estadoReserva(vencida.reserva)).toBe('EXPIRADA');
            expect(await estadoDe(vencida.mesa)).toBe(OCUPADA);
            expect(await Orden.count({ where: { mesa_id: vencida.mesa.id, finalizado: false } })).toBe(1);
            expect(await estadoDe(otra.mesa)).toBe(LIBRE);
        }
    });
});

describe('Al reservar', () => {
    test('una reserva para dentro de poco aparta la mesa en el momento', async () => {
        const mesa = await mesaLibre();
        const datos = { cliente_id: cliente.id, mesa_id: mesa.id, hora: minutos(50).toISOString() };
        expect((await api.post('/reservas').send(datos)).status).toBe(201);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('mudarla a otra mesa aparta la nueva y libera la anterior', async () => {
        const { mesa, reserva } = await conReserva(minutos(50), { estado: RESERVADA });
        const destino = await mesaLibre();
        expect((await api.put(`/reservas/${reserva.id}`).send({ mesa_id: destino.id })).status).toBe(200);
        expect(await estadoDe(mesa)).toBe(LIBRE);
        expect(await estadoDe(destino)).toBe(RESERVADA);
    });
});
