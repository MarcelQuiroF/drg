'use strict';

const express = require('express');
const request = require('supertest');
const { errorHandler } = require('../../src/middlewares/errorHandler');

const logger = require('../../src/config/logger');
const { detalleError } = require('../../src/utils/detalleError');

beforeEach(() => jest.spyOn(logger, 'error').mockImplementation(() => {}));

function responder(error) {
    const req = {
        method: 'GET',
        baseUrl: '/clientes',
        route: { path: '/:id' },
        originalUrl: '/clientes/12345678?token=privado',
        empleado: { id: 3, rol: 'ADMIN', nombre: 'Persona Ficticia' },
        body: { password: 'privado' },
        headers: { authorization: 'privado' }
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    errorHandler(error, req, res, jest.fn());
    return res.json.mock.calls[0][0];
}

afterEach(() => jest.restoreAllMocks());

test.each([
    ['/:id', '/12345678', '/api/v1/clientes/:id'],
    ['/:id/pagos/:pago', '/12345678/pagos/5/', '/api/v1/clientes/:id/pagos/:pago'],
    ['/', '/', '/api/v1/clientes']
])('conserva el prefijo del router montado para %s', async (patron, sufijo, esperado) => {
    const app = express();
    const router = express.Router();
    router.get(patron, () => {
        throw new Error('Fallo');
    });
    app.use('/api/v1/clientes', router);
    app.use(errorHandler);
    await request(app).get(`/api/v1/clientes${sufijo}?token=privado`).expect(500);
    expect(logger.error.mock.calls[0][0].ruta).toBe(esperado);
});

test('un 500 oculta el detalle al cliente y registra el patrón y la traza', () => {
    const error = new TypeError('Falta el índice 12345678');
    expect(responder(error)).toEqual({ success: false, status: 500, message: 'Error interno del servidor.' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatchObject({
        metodo: 'GET',
        ruta: '/clientes/:id',
        status: 500,
        empleadoId: 3,
        rol: 'ADMIN',
        error: {
            nombre: 'TypeError',
            mensaje: 'Falta el índice [oculto]',
            traza: expect.arrayContaining([expect.stringMatching(/^ {4}at /)])
        }
    });
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/Persona|12345678|privado/);
});

test('registra solo metadatos de PostgreSQL, también como causa de un 503', () => {
    const secreto = 'Persona Ficticia 12345678 76543210\n    at Persona Ficticia (archivo.js:1:2)';
    const db = Object.assign(new Error(secreto), {
        name: 'SequelizeDatabaseError',
        sql: secreto,
        parameters: [secreto],
        parent: { code: '23505', constraint: 'cliente_ci_unico', table: 'cliente', column: 'ci', detail: secreto }
    });
    expect(responder(db).message).toBe('Error en la base de datos.');
    expect(responder(Object.assign(new Error('Reintentar'), { status: 503, cause: db })).message).toBe('Reintentar');
    const metadatos = { sqlstate: '23505', constraint: 'cliente_ci_unico', table: 'cliente', column: 'ci' };
    expect(logger.error.mock.calls[0][0].error).toMatchObject(metadatos);
    expect(logger.error.mock.calls[1][0].error.cause).toMatchObject(metadatos);
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/Persona|12345678|76543210|parameters|detail/);
});

test('un 500 puesto a propósito conserva el mensaje en el registro, no en la respuesta', () => {
    const aviso = 'Falta la clave de configuración en la base. Corra las migraciones.';
    expect(responder(Object.assign(new Error(aviso), { status: 500 })).message).toBe('Error interno del servidor.');
    expect(logger.error.mock.calls[0][0].error.mensaje).toBe(aviso);
});

test('no registra un 409 como error', () => {
    expect(responder(Object.assign(new Error('Conflicto'), { status: 409 })).message).toBe('Conflicto');
    expect(logger.error).not.toHaveBeenCalled();
});

test.each([
    ['debug', 'debug'],
    ['invalido', 'info'],
    [undefined, 'info']
])('LOG_LEVEL=%s', (nivel, esperado) => {
    jest.replaceProperty(process, 'env', { ...process.env, LOG_LEVEL: nivel });
    jest.isolateModules(() => expect(require('../../src/config/logger').level).toBe(esperado));
});

test('detalleError descarta texto libre y limpia la traza incluso en causas circulares', () => {
    const error = new Error('clave privada');
    error.cause = error;
    error.stack =
        'Error: clave privada\nNombre Apellido\n    at leer (/home/persona/12345678.js:2:1)\n    at eyJabc.def.ghi (archivo.js:4:1)';
    const detalle = detalleError(error);
    expect(detalle.traza).toHaveLength(2);
    expect(JSON.stringify(detalle)).not.toMatch(/clave|Nombre|persona|12345678|eyJ/);
});

test('sin ruta no usa la URL original', async () => {
    const app = express();
    app.use(() => {
        throw new Error('Fallo');
    });
    app.use(errorHandler);
    await request(app).get('/privado?token=privado').expect(500);
    expect(logger.error.mock.calls[0][0].ruta).toBeUndefined();
});

test.each([
    new TypeError('Índice 12345 eyJabc.def.ghi'),
    new ReferenceError('Índice 12345 eyJabc.def.ghi'),
    new RangeError('Índice 12345 eyJabc.def.ghi'),
    Object.assign(new Error('Índice 12345 eyJabc.def.ghi'), { status: 503 }),
    Object.assign(new Error('Índice 12345 eyJabc.def.ghi'), { statusCode: 500 }),
    Object.assign(new Error('Índice 12345 eyJabc.def.ghi'), { code: 'ENOSPC' })
])('enmascara el mensaje técnico de %s', (error) => {
    expect(detalleError(error).mensaje).toBe('Índice [oculto] [oculto]');
});

test.each([
    new Error('privado'),
    Object.assign(new Error('privado'), { status: 409 }),
    Object.assign(new SyntaxError('privado'), { status: 500 }),
    Object.assign(new Error('privado'), { status: 500, code: '23505' }),
    Object.assign(new TypeError('privado'), { sql: 'privado' })
])('omite el mensaje de %s', (error) => {
    expect(detalleError(error)).not.toHaveProperty('mensaje');
});
