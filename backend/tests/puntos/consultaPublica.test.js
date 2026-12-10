'use strict';

// Dragomonedas: consulta pública del saldo (#170; plan de puntos v2, §7 y las pruebas de I-8 del §12).
// Es la única ruta de DRG sin sesión que lee datos de clientes: la consulta 31 del minuto desde una IP
// y la séptima del mismo número dan 429; un número que no existe responde igual que uno con saldo 0;
// dos IP detrás del proxy no comparten el límite; y la respuesta no trae nada más que el saldo.
const request = require('supertest');
const { randomUUID } = require('crypto');
const app = require('../../src/app');
const { comoRol } = require('../soporte/api');
const { comprobarSaldos } = require('../soporte/puntos');
const { reiniciarLimites, LIMITES } = require('../../src/middlewares/consultaPublica');

const RUTA = '/api/v1/publico/puntos';
let admin;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

// Cada prueba empieza sin consultas previas
beforeEach(reiniciarLimites);
afterEach(comprobarSaldos);

// Como llega detrás de Nginx: la IP del cliente viene en X-Forwarded-For
const consultar = (cuerpo, ip = '203.0.113.10') =>
    request(app).post(RUTA).set('X-Forwarded-For', ip).set('Content-Type', 'application/json').send(cuerpo);

const darPuntos = (telefono, puntos) =>
    admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono, puntos, motivo: 'Saldo de prueba' });

// 8 dígitos que empiezan con 7, distintos para cada i
const numero = (i) => `7${String(1000000 + i).slice(-7)}`;

describe('el saldo', () => {
    test('un cliente con puntos recibe solo su saldo', async () => {
        expect((await darPuntos('71234567', 12)).status).toBe(201);
        const res = await consultar({ telefono: '71234567' });
        expect(res.status).toBe(200);
        // Nada más que el saldo: ni nombre, ni id, ni teléfono, ni "existe"
        expect(res.body).toEqual({ puntos: 12 });
    });

    test('el número se normaliza: espacios, guiones y el prefijo +591 son el mismo cliente', async () => {
        await darPuntos('72345678', 5);
        for (const telefono of ['7234 5678', '+591 7234-5678', '59172345678', 72345678]) {
            const res = await consultar({ telefono }, `198.51.100.${Math.floor(Math.random() * 200)}`);
            expect(res.body).toEqual({ puntos: 5 });
        }
    });

    test('un número que no existe responde igual que uno con saldo 0', async () => {
        await darPuntos('61112222', 3);
        await darPuntos('61112222', -3);
        const conSaldoCero = await consultar({ telefono: '61112222' });
        const inexistente = await consultar({ telefono: '79998888' });
        expect(conSaldoCero.status).toBe(200);
        expect(inexistente.status).toBe(200);
        expect(inexistente.body).toEqual({ puntos: 0 });
        expect(inexistente.body).toEqual(conSaldoCero.body);
        expect(inexistente.headers['content-length']).toBe(conSaldoCero.headers['content-length']);
    });

    test('consultar no crea clientes ni cambia ningún saldo', async () => {
        const { Cliente } = require('../../src/models');
        const antes = await Cliente.count();
        await consultar({ telefono: '78887777' });
        expect(await Cliente.count()).toBe(antes);
    });
});

describe('las cabeceras y el formato', () => {
    test('la respuesta trae Cache-Control: no-store y Referrer-Policy: no-referrer', async () => {
        const res = await consultar({ telefono: '71234567' });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['referrer-policy']).toBe('no-referrer');
    });

    test.each([
        ['vacío', {}],
        ['con letras', { telefono: 'abcdefgh' }],
        ['de otro país', { telefono: '12345678' }],
        ['corto', { telefono: '7123' }],
        ['como lista', { telefono: ['71234567'] }],
        ['como objeto', { telefono: { n: '71234567' } }]
    ])('un número %s responde 400 NUMERO_INVALIDO', async (_nombre, cuerpo) => {
        const res = await consultar(cuerpo);
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('NUMERO_INVALIDO');
        expect(res.headers['cache-control']).toBe('no-store');
    });

    test('un cuerpo de más de 128 bytes responde 413', async () => {
        const res = await consultar({ telefono: '71234567', relleno: 'x'.repeat(200) });
        expect(res.status).toBe(413);
    });

    test('un JSON mal escrito responde 400', async () => {
        const res = await request(app)
            .post(RUTA)
            .set('X-Forwarded-For', '203.0.113.11')
            .set('Content-Type', 'application/json')
            .send('{"telefono": ');
        expect(res.status).toBe(400);
    });

    test('otro Content-Type responde 415', async () => {
        const res = await request(app)
            .post(RUTA)
            .set('X-Forwarded-For', '203.0.113.12')
            .set('Content-Type', 'application/x-www-form-urlencoded')
            .send('telefono=71234567');
        expect(res.status).toBe(415);
    });

    test('un GET no consulta nada (404): los números no viajan en la URL', async () => {
        const res = await request(app).get(`${RUTA}?telefono=71234567`);
        expect(res.status).toBe(404);
        expect(res.body.puntos).toBeUndefined();
    });
});

describe('el límite de consultas', () => {
    test('la consulta 31 del minuto desde la misma IP responde 429 con Retry-After', async () => {
        for (let i = 0; i < LIMITES.MAX_POR_IP; i++) {
            // Un número distinto en cada consulta: aquí solo cuenta el límite por IP
            expect((await consultar({ telefono: numero(i) })).status).toBe(200);
        }
        const res = await consultar({ telefono: numero(99) });
        expect(res.status).toBe(429);
        expect(res.body.codigo).toBe('DEMASIADAS_CONSULTAS');
        expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body.puntos).toBeUndefined();
    });

    test('la séptima consulta del mismo número desde la misma IP responde 429', async () => {
        for (let i = 0; i < LIMITES.MAX_POR_IP_Y_NUMERO; i++) {
            expect((await consultar({ telefono: '71234567' })).status).toBe(200);
        }
        const septima = await consultar({ telefono: '71234567' });
        expect(septima.status).toBe(429);
        expect(Number(septima.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        // Otro número desde esa IP todavía puede consultar
        expect((await consultar({ telefono: '61112222' })).status).toBe(200);
        // y el mismo número, escrito de otra forma, cuenta como el mismo
        expect((await consultar({ telefono: '+591 7123 4567' })).status).toBe(429);
    });

    test('dos IP distintas detrás del proxy no comparten el límite', async () => {
        for (let i = 0; i < LIMITES.MAX_POR_IP_Y_NUMERO; i++) await consultar({ telefono: '71234567' }, '203.0.113.20');
        expect((await consultar({ telefono: '71234567' }, '203.0.113.20')).status).toBe(429);
        expect((await consultar({ telefono: '71234567' }, '203.0.113.21')).status).toBe(200);

        // Tampoco comparten el límite por IP
        for (let i = 0; i < LIMITES.MAX_POR_IP; i++) await consultar({ telefono: numero(i) }, '203.0.113.30');
        expect((await consultar({ telefono: numero(1) }, '203.0.113.30')).status).toBe(429);
        expect((await consultar({ telefono: numero(1) }, '203.0.113.31')).status).toBe(200);
    });

    test('las consultas con número inválido también gastan el límite por IP', async () => {
        for (let i = 0; i < LIMITES.MAX_POR_IP; i++) await consultar({ telefono: 'x' });
        expect((await consultar({ telefono: '71234567' })).status).toBe(429);
    });
});

describe('trust proxy', () => {
    // Detrás de Nginx hay que leer la IP real; pero solo se le cree a un proxy que está en la misma
    // máquina: si no, cualquiera cambiaría su IP con X-Forwarded-For y evitaría el límite
    test('solo se confía en un proxy local', () => {
        const confia = app.get('trust proxy fn');
        expect(confia('127.0.0.1', 0)).toBe(true);
        expect(confia('::1', 0)).toBe(true);
        expect(confia('203.0.113.9', 0)).toBe(false);
        expect(confia('10.0.0.5', 0)).toBe(false);
    });

    test('sin X-Forwarded-For (Nginx siempre lo manda), se usa la IP de la conexión', async () => {
        const res = await request(app)
            .post(RUTA)
            .set('Content-Type', 'application/json')
            .send({ telefono: '71234567' });
        expect(res.status).toBe(200);
    });
});
