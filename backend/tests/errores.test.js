'use strict';

const { anonimo, comoRol } = require('./soporte/api');
const { mesaLibre } = require('./soporte/datos');
const { Cliente } = require('../src/models');

let api;
let reserva;

beforeAll(async () => {
    api = await comoRol('MESERO');
    const cliente = await Cliente.create({ nombre: 'Cliente de prueba', telefono: '70000000' });
    reserva = { cliente_id: cliente.id, mesa_id: (await mesaLibre()).id, hora: new Date(Date.now() + 86400000) };
});

function verificarError(res, status, message, datos = {}) {
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ success: false, status, message, ...datos });
}

test.each(['producto', 'juego'])('404 al agregar un %s inexistente', async (tipo) => {
    const orden = await api
        .post('/ordenes')
        .send({ mesa_id: (await mesaLibre()).id })
        .expect(201);
    const res = await api
        .post('/ordenes-' + tipo + 's')
        .send({ orden_id: orden.body.orden.id, [tipo + '_id']: -1, cantidad: 1 });
    verificarError(res, 404, 'El ' + tipo + ' no existe.');
});

test.each([
    ['cliente_id', 'Cliente no encontrado.'],
    ['mesa_id', 'Mesa no encontrada.']
])('404 al reservar con %s inexistente', async (campo, mensaje) => {
    verificarError(await api.post('/reservas').send({ ...reserva, [campo]: -1 }), 404, mensaje);
});

test('404 al editar una reserva inexistente', async () => {
    verificarError(await api.put('/reservas/-1').send(reserva), 404, 'Reserva no encontrada.');
});

test('409 al reservar dos veces la misma mesa a la misma hora', async () => {
    await api.post('/reservas').send(reserva).expect(201);
    verificarError(await api.post('/reservas').send(reserva), 409, 'La mesa ya está reservada en un horario cercano.');
});

test('400 del controlador cuando falta la mesa', async () => {
    verificarError(await api.post('/ordenes').send({}), 400, 'Se requiere el ID de la mesa.');
});

test('401 sin sesión conserva el desafío Bearer', async () => {
    const res = await anonimo.get('/mesas');
    expect(res.headers['www-authenticate']).toBe('Bearer');
    verificarError(res, 401, 'Acceso denegado. Se requiere un token de autenticación (Bearer).');
});

test('403 identifica el permiso que falta', async () => {
    verificarError(
        await api.post('/empleados').send({}),
        403,
        'No tienes permiso para esta acción (empleados.gestionar).',
        { permiso: 'empleados.gestionar' }
    );
});

// #588: un dato mal escrito es culpa del pedido (400), no un fallo del servidor (500)
test.each([
    '/productos/abc',
    '/juegos/abc',
    '/ordenes/abc',
    '/reservas/abc',
    '/ordenes/99999999999',
    '/ordenes-productos?orden_id=abc'
])('400 con un dato mal escrito en GET %s', async (ruta) => {
    const admin = await comoRol('ADMIN');
    verificarError(await admin.get(ruta), 400, 'Algún dato tiene un formato o un valor no válido.');
});

test.each([
    ['un JSON mal formado', '{"mesa_id":', 400, 'El cuerpo de la petición no es un JSON válido.'],
    [
        'un cuerpo demasiado grande',
        JSON.stringify({ nota: 'x'.repeat(200 * 1024) }),
        413,
        'El contenido enviado es demasiado grande.'
    ]
])('%s responde en español', async (_caso, cuerpo, status, mensaje) => {
    verificarError(await api.post('/ordenes').set('Content-Type', 'application/json').send(cuerpo), status, mensaje);
});

test('una codificación que no se admite responde 415 en español', async () => {
    const res = await api.post('/ordenes').set('Content-Type', 'application/json; charset=latin9').send('{}');
    verificarError(res, 415, 'La codificación del contenido no está admitida.');
});
