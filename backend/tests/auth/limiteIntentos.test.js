'use strict';

// Límite de intentos fallidos de login y de firmas con CI y contraseña (#174, S-1).
// Las pruebas cambian la IP con X-Forwarded-For (app.js confía en el proxy de loopback).
const request = require('supertest');
const { app, API, USUARIOS, comoRol } = require('../soporte/api');
const { LIMITES } = require('../../src/utils/limiteDeCredenciales');

const IP_A = '203.0.113.1';
const IP_B = '203.0.113.2';
const MALA = 'contrasenia-incorrecta';

const login = (cuerpo, ip = IP_A) => request(app).post(`${API}/auth/login`).set('X-Forwarded-For', ip).send(cuerpo);
const fallar = async (ci, veces, ip = IP_A) => {
    for (let i = 0; i < veces; i += 1) {
        expect((await login({ ci, contrasenia: MALA }, ip)).status).toBe(401);
    }
};

describe('Límite de intentos del login', () => {
    const { maximo } = LIMITES.POR_CI_Y_ORIGEN;

    test(`tras ${maximo} fallos de la misma CI desde la misma IP, el siguiente intento responde 429 con Retry-After`, async () => {
        await fallar(USUARIOS.CAJERO.ci, maximo);
        const res = await login({ ci: USUARIOS.CAJERO.ci, contrasenia: MALA });
        expect(res.status).toBe(429);
        expect(res.body).toMatchObject({ codigo: 'DEMASIADOS_INTENTOS' });
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    test('bloqueado, ni la contraseña correcta entra (si no, se seguiría probando)', async () => {
        await fallar(USUARIOS.CAJERO.ci, maximo);
        expect((await login(USUARIOS.CAJERO)).status).toBe(429);
    });

    test('el atacante no bloquea al empleado que entra desde otra IP', async () => {
        await fallar(USUARIOS.CAJERO.ci, maximo, IP_A);
        const res = await login(USUARIOS.CAJERO, IP_B);
        expect(res.status).toBe(200);
    });

    test('un inicio correcto reinicia el contador de esa CI en esa IP', async () => {
        await fallar(USUARIOS.CAJERO.ci, maximo - 1);
        expect((await login(USUARIOS.CAJERO)).status).toBe(200);
        await fallar(USUARIOS.CAJERO.ci, maximo - 1);
        expect((await login(USUARIOS.CAJERO)).status).toBe(200);
    });

    test('escribir la CI en minúsculas o con espacios no evade el límite', async () => {
        const ci = USUARIOS.CAJERO.ci;
        await fallar(ci, maximo - 1);
        expect((await login({ ci: ` ${ci.toLowerCase()} `, contrasenia: MALA })).status).toBe(401);
        expect((await login(USUARIOS.CAJERO)).status).toBe(429);
    });

    test('una IP que falla con muchas CI distintas se frena sola', async () => {
        for (let i = 0; i < LIMITES.POR_ORIGEN.maximo; i += 1) {
            expect((await login({ ci: `${1000 + i}XX`, contrasenia: MALA })).status).toBe(401);
        }
        const res = await login({ ci: '9999999ZZ', contrasenia: MALA });
        expect(res.status).toBe(429);
        // y esa IP tampoco entra con una CI buena; otra IP sí
        expect((await login(USUARIOS.CAJERO)).status).toBe(429);
        expect((await login(USUARIOS.CAJERO, IP_B)).status).toBe(200);
    });

    test('el ataque repartido en muchas IP contra una CI también se frena', async () => {
        const { maximo: tope } = LIMITES.POR_CI;
        for (let i = 0; i < tope; i += 1) {
            expect((await login({ ci: USUARIOS.CAJERO.ci, contrasenia: MALA }, `198.51.100.${i + 1}`)).status).toBe(
                401
            );
        }
        expect((await login(USUARIOS.CAJERO, '198.51.100.200')).status).toBe(429);
        // Otra CI no se afecta
        expect((await login(USUARIOS.MESERO, '198.51.100.200')).status).toBe(200);
    });
});

describe('Límite de intentos en las firmas con CI y contraseña', () => {
    const { maximo } = LIMITES.POR_CI_Y_ORIGEN;
    const abrir = (api, cuerpo) =>
        api
            .post('/jornadas')
            .set('X-Forwarded-For', IP_A)
            .send({ monto_inicial: 0, ...cuerpo });

    test('las firmas fallidas al abrir el día cuentan y, agotadas, responden 429', async () => {
        const cajero = await comoRol('CAJERO');
        for (let i = 0; i < maximo; i += 1) {
            expect((await abrir(cajero, { ...USUARIOS.CAJERO, contrasenia: MALA })).status).toBe(403);
        }
        const res = await abrir(cajero, { ...USUARIOS.CAJERO, contrasenia: MALA });
        expect(res.status).toBe(429);
        expect(res.headers['retry-after']).toBeDefined();
    });

    test('el límite es compartido: los fallos del login también bloquean las firmas de esa CI e IP', async () => {
        const cajero = await comoRol('CAJERO');
        await fallar(USUARIOS.CAJERO.ci, maximo);
        expect((await abrir(cajero, USUARIOS.CAJERO)).status).toBe(429);
    });
});
