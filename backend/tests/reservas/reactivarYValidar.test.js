'use strict';

// #567 (B03 del plan de bugs): volver a activar una reserva cancelada o vencida revisa su horario y su mesa como
// una nueva (RN-12, RF-03); los datos que no son válidos responden 400 sin guardar nada; y la reserva de un
// cliente borrado sigue diciendo de quién es.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { Cliente, Mesa, Reserva } = require('../../src/models');

const LIBRE = 0;
const RESERVADA = 3;

let api;
let cliente;

const minutos = (n) => new Date(Date.now() + n * 60 * 1000);
const UN_DIA = 24 * 60;
const estadoDe = async (mesa) => (await Mesa.findByPk(mesa.id)).estado;
const editar = (reserva, datos) => api.put(`/reservas/${reserva.id}`).send(datos);

beforeAll(async () => {
    api = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente #567', telefono: '70000567' });
});

const pedir = (mesa, hora, datos = {}) =>
    api.post('/reservas').send({ cliente_id: cliente.id, mesa_id: mesa.id, hora: hora.toISOString(), ...datos });

async function reservar(mesa, hora = minutos(UN_DIA), datos = {}) {
    const res = await pedir(mesa, hora, datos);
    expect(res.status).toBe(201);
    return res.body;
}

// Una reserva que dejó libre su horario: `estado` es CANCELADA o EXPIRADA
async function reservaApagada(mesa, hora, estado = 'CANCELADA') {
    const reserva = await reservar(mesa, hora);
    expect((await editar(reserva, { estado })).status).toBe(200);
    return reserva;
}

describe('Reactivar una reserva', () => {
    test.each([
        ['CANCELADA', 'PENDIENTE'],
        ['EXPIRADA', 'PENDIENTE'],
        ['CANCELADA', 'LLEGO']
    ])('de %s a %s, con el horario ya tomado: 409 y no cambia', async (antes, despues) => {
        const mesa = await mesaLibre();
        const hora = minutos(UN_DIA);
        const primera = await reservaApagada(mesa, hora, antes);
        await reservar(mesa, hora);

        const res = await editar(primera, { estado: despues });

        expect(res.status).toBe(409);
        expect(res.body.message).toBe('La mesa ya tiene una reserva en ese horario.');
        await expect(Reserva.findByPk(primera.id)).resolves.toMatchObject({ estado: antes });
    });

    test('con el horario libre vuelve a PENDIENTE y, si es próxima, aparta su mesa', async () => {
        const mesa = await mesaLibre();
        const reserva = await reservaApagada(mesa, minutos(15));
        expect(await estadoDe(mesa)).toBe(LIBRE);

        const res = await editar(reserva, { estado: 'PENDIENTE' });

        expect(res.status).toBe(200);
        expect(res.body.data.estado).toBe('PENDIENTE');
        expect(await estadoDe(mesa)).toBe(RESERVADA);
    });

    test('con el horario tomado, se puede reactivar moviéndola a otra mesa en el mismo pedido', async () => {
        const mesa = await mesaLibre();
        const destino = await mesaLibre();
        const primera = await reservaApagada(mesa, minutos(15));
        await reservar(mesa, minutos(15));

        const res = await editar(primera, { estado: 'PENDIENTE', mesa_id: destino.id });

        expect(res.status).toBe(200);
        expect(await estadoDe(mesa)).toBe(RESERVADA);
        expect(await estadoDe(destino)).toBe(RESERVADA);
    });

    test.each(['CANCELADA', 'LLEGO'])('una %s en una mesa que se desactivó: 409 MESA_DESACTIVADA', async (estado) => {
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa);
        expect((await editar(reserva, { estado })).status).toBe(200);
        await Mesa.update({ activo: false }, { where: { id: mesa.id } });

        const res = await editar(reserva, { estado: 'PENDIENTE' });

        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_DESACTIVADA');
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ estado });
    });

    test('a la vez que se crea otra en el mismo horario: queda una sola activa', async () => {
        const rondas = 8;
        const casos = [];
        for (let n = 0; n < rondas; n++) {
            const mesa = await mesaLibre();
            const hora = minutos(UN_DIA);
            casos.push({ mesa, hora, cancelada: await reservaApagada(mesa, hora) });
        }
        await repetirCarrera(rondas, (n) => {
            const { mesa, hora, cancelada } = casos[n - 1];
            return [editar(cancelada, { estado: 'PENDIENTE' }), pedir(mesa, hora)];
        });
        for (const { mesa } of casos) {
            expect(await Reserva.count({ where: { mesa_id: mesa.id, estado: 'PENDIENTE' } })).toBe(1);
        }
    });
});

describe('Datos que no son válidos: 400 y no se guarda nada', () => {
    const INVALIDOS = [
        ['hora que no es una fecha', { hora: 'abc' }],
        ['un día que no existe', { hora: '2099-02-30T19:00:00' }],
        ['una fecha sin hora', { hora: '2099-02-20' }],
        ['hora numérica', { hora: 4102444800000 }],
        ['cliente nulo', { cliente_id: null }],
        ['cliente con texto', { cliente_id: 'abc' }],
        ['mesa nula', { mesa_id: null }],
        ['mesa con decimales', { mesa_id: 1.5 }],
        ['mesa fuera del rango de un entero', { mesa_id: '99999999999' }]
    ];

    test.each(INVALIDOS)('al crear, %s', async (_caso, datos) => {
        const antes = await Reserva.count();
        expect((await pedir(await mesaLibre(), minutos(UN_DIA), datos)).status).toBe(400);
        expect(await Reserva.count()).toBe(antes);
    });

    test.each([...INVALIDOS, ['estado que no existe', { estado: 'VOLVIO' }], ['estado nulo', { estado: null }]])(
        'al editar, %s',
        async (_caso, datos) => {
            const reserva = await reservar(await mesaLibre());
            const antes = (await Reserva.findByPk(reserva.id)).toJSON();
            expect((await editar(reserva, { cantidad_personas: 3, ...datos })).status).toBe(400);
            expect((await Reserva.findByPk(reserva.id)).toJSON()).toEqual(antes);
        }
    );

    test.each(['hola', '2026-13-45', '2026-02-30'])('GET /reservas?fecha=%s', async (fecha) => {
        const res = await api.get('/reservas').query({ fecha });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Fecha inválida/);
    });

    test('editar con un cliente que no existe responde 404', async () => {
        const reserva = await reservar(await mesaLibre());
        expect((await editar(reserva, { cliente_id: 2147483647 })).status).toBe(404);
    });
});

describe('Solo se guardan los campos de la reserva', () => {
    test('al crear, el estado que se mande no cuenta: nace PENDIENTE', async () => {
        const reserva = await reservar(await mesaLibre(), minutos(UN_DIA), { estado: 'LLEGO' });
        expect(reserva.estado).toBe('PENDIENTE');
    });

    test('al editar, deletedAt no la borra', async () => {
        const reserva = await reservar(await mesaLibre());
        const res = await editar(reserva, { deletedAt: new Date().toISOString(), cantidad_personas: 2 });
        expect(res.status).toBe(200);
        await expect(Reserva.findByPk(reserva.id)).resolves.toMatchObject({ cantidad_personas: 2 });
    });

    test('regresión: la hora sin zona, como la manda el formulario, es la de Bolivia', async () => {
        const reserva = await reservar(await mesaLibre(), minutos(UN_DIA), { hora: '2099-02-20T19:00:00' });
        expect(reserva.hora).toBe('2099-02-20T23:00:00.000Z');
    });
});

describe('Cliente borrado', () => {
    test('su reserva conserva nombre y teléfono, y se puede editar sin cambiar de cliente', async () => {
        const borrado = await Cliente.create({ nombre: 'Ana Borrada', telefono: '70005670' });
        const mesa = await mesaLibre();
        const reserva = await reservar(mesa, minutos(UN_DIA), { cliente_id: borrado.id });
        await borrado.destroy();
        const esperado = { nombre: 'Ana Borrada', telefono: '70005670' };

        const lista = (await api.get('/reservas')).body;
        expect(lista.find((r) => r.id === reserva.id).Cliente).toEqual(esperado);
        expect((await api.get(`/reservas/${reserva.id}`)).body.Cliente).toMatchObject(esperado);

        // El formulario reenvía todos los campos, con los id como texto
        const res = await editar(reserva, {
            cliente_id: String(borrado.id),
            mesa_id: String(mesa.id),
            hora: reserva.hora,
            cantidad_personas: 4
        });
        expect(res.status).toBe(200);
        expect(res.body.data.cantidad_personas).toBe(4);
    });
});
