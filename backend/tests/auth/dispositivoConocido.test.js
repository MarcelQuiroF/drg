'use strict';

// Dispositivos conocidos (RNF-13, #303): todo el local sale por la misma IP, así que los fallos de uno no
// pueden frenar al resto. La cookie de dispositivo solo cambia DÓNDE se cuentan los fallos: no autentica.
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { app, API, USUARIOS, iniciarSesion } = require('../soporte/api');
const { LIMITES } = require('../../src/utils/limiteDeCredenciales');
const { NOMBRE, DIAS_QUE_SE_RECUERDA } = require('../../src/utils/dispositivo');

const LOCAL = '203.0.113.10'; // la IP que comparte todo el local
const MALA = 'contrasenia-incorrecta';
const { POR_ORIGEN, POR_CI_Y_ORIGEN, POR_CI } = LIMITES;

const login = (cuerpo, { cookie, ip = LOCAL, https = false } = {}) => {
    const peticion = request(app).post(`${API}/auth/login`).set('X-Forwarded-For', ip);
    if (https) peticion.set('X-Forwarded-Proto', 'https');
    if (cookie) peticion.set('Cookie', cookie);
    return peticion.send(cuerpo);
};
const cabeceraCookie = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${NOMBRE}=`));
const cookieDe = (res) => cabeceraCookie(res)?.split(';')[0];
const idDe = (cookie) => jwt.decode(cookie.slice(NOMBRE.length + 1)).dispositivo;

// Entra una vez y devuelve la cookie del navegador, como la guardaría él
async function conocer(rol = 'CAJERO') {
    const res = await login(USUARIOS[rol], { ip: '198.51.100.99' });
    expect(res.status).toBe(200);
    return cookieDe(res);
}
async function fallar(veces, opciones, ci = (i) => `${1000 + i}XX`) {
    for (let i = 0; i < veces; i += 1) {
        expect((await login({ ci: ci(i), contrasenia: MALA }, opciones)).status).toBe(401);
    }
}
// Otro equipo del local, desconocido, agota el límite compartido de la IP
const bloquearLaIp = () => fallar(POR_ORIGEN.maximo);

afterEach(() => jest.restoreAllMocks());

describe('Un dispositivo conocido no depende de lo que hagan los demás', () => {
    test('con la IP del local bloqueada, puede iniciar sesión; uno desconocido, no', async () => {
        const cookie = await conocer();
        await bloquearLaIp();
        expect((await login(USUARIOS.MESERO)).status).toBe(429);
        expect((await login(USUARIOS.MESERO, { cookie })).status).toBe(200);
    });

    test('con la IP del local bloqueada, también puede firmar', async () => {
        const cookie = await conocer();
        const token = await iniciarSesion('CAJERO');
        const abrirElDia = (conCookie) => {
            const peticion = request(app).post(`${API}/jornadas`).set('X-Forwarded-For', LOCAL);
            peticion.set('Authorization', `Bearer ${token}`);
            if (conCookie) peticion.set('Cookie', cookie);
            return peticion.send({ ...USUARIOS.CAJERO, contrasenia: MALA, monto_inicial: 0 });
        };
        await bloquearLaIp();
        expect((await abrirElDia(false)).status).toBe(429);
        expect((await abrirElDia(true)).status).toBe(403); // comprobó la contraseña en lugar de bloquear
    });

    test('aunque otro haya bloqueado justo esa CI desde la misma IP', async () => {
        const cookie = await conocer();
        await fallar(POR_CI_Y_ORIGEN.maximo, {}, () => USUARIOS.CAJERO.ci);
        expect((await login(USUARIOS.CAJERO)).status).toBe(429);
        expect((await login(USUARIOS.CAJERO, { cookie })).status).toBe(200);
    });

    test('sus fallos no bloquean a los demás: ni a otro conocido ni a la IP', async () => {
        const [uno, otro] = [await conocer(), await conocer('MESERO')];
        await fallar(POR_ORIGEN.maximo, { cookie: uno });
        expect((await login(USUARIOS.CAJERO, { cookie: uno })).status).toBe(429);
        expect((await login(USUARIOS.CAJERO, { cookie: otro })).status).toBe(200);
        expect((await login(USUARIOS.CAJERO)).status).toBe(200);
    });
});

describe('Un dispositivo conocido también se frena', () => {
    test('si insiste con una misma CI: 429 con Retry-After, y las otras CI siguen entrando ahí', async () => {
        const cookie = await conocer();
        await fallar(POR_CI_Y_ORIGEN.maximo, { cookie }, () => USUARIOS.ADMIN.ci);
        const res = await login(USUARIOS.ADMIN, { cookie });
        expect(res.status).toBe(429);
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect((await login(USUARIOS.CAJERO, { cookie })).status).toBe(200);
    });

    test('cambiar de IP no le da más intentos', async () => {
        const cookie = await conocer();
        await fallar(POR_CI_Y_ORIGEN.maximo, { cookie }, () => USUARIOS.ADMIN.ci);
        expect((await login(USUARIOS.ADMIN, { cookie, ip: '198.51.100.5' })).status).toBe(429);
    });

    test('volver a entrar no le da un contador nuevo: conserva su id', async () => {
        const cookie = await conocer();
        await fallar(POR_CI_Y_ORIGEN.maximo, { cookie }, () => USUARIOS.ADMIN.ci);
        const renovada = cookieDe(await login(USUARIOS.CAJERO, { cookie }));
        expect(idDe(renovada)).toBe(idDe(cookie));
        expect((await login(USUARIOS.ADMIN, { cookie: renovada })).status).toBe(429);
    });

    test(`quien junta varias cookies con su propia cuenta choca con el tope por CI (${POR_CI.maximo} por hora)`, async () => {
        for (let hechos = 0; hechos < POR_CI.maximo; hechos += POR_CI_Y_ORIGEN.maximo) {
            await fallar(POR_CI_Y_ORIGEN.maximo, { cookie: await conocer('MESERO') }, () => USUARIOS.ADMIN.ci);
        }
        expect((await login(USUARIOS.ADMIN, { cookie: await conocer('MESERO') })).status).toBe(429);
    });
});

describe('Una cookie que no vale es un dispositivo desconocido', () => {
    const rechazada = async (cookie) => {
        await bloquearLaIp();
        expect((await login(USUARIOS.CAJERO, { cookie })).status).toBe(429);
    };

    test('inventada', () => rechazada(`${NOMBRE}=cualquier-cosa`));

    test('alterada', async () => {
        const [cabeza, , firma] = (await conocer()).split('.');
        const datos = Buffer.from(JSON.stringify({ dispositivo: 'otro', exp: 9999999999 })).toString('base64url');
        await rechazada([cabeza, datos, firma].join('.'));
    });

    test('firmada con JWT_SECRET (un token de sesión puesto como cookie)', async () => {
        const token = jwt.sign({ dispositivo: 'x' }, process.env.JWT_SECRET, { algorithm: 'HS256' });
        await rechazada(`${NOMBRE}=${token}`);
    });

    test('sin firma (alg none)', () =>
        rechazada(`${NOMBRE}=${jwt.sign({ dispositivo: 'x' }, '', { algorithm: 'none' })}`));

    test(`vencida: a los ${DIAS_QUE_SE_RECUERDA} días sin entrar se olvida`, async () => {
        const cookie = await conocer();
        const DIA = 24 * 60 * 60 * 1000;
        const ahora = Date.now();
        await bloquearLaIp();
        const reloj = jest.spyOn(Date, 'now').mockReturnValue(ahora + (DIAS_QUE_SE_RECUERDA - 1) * DIA);
        expect((await login(USUARIOS.CAJERO, { cookie })).status).toBe(200);
        reloj.mockReturnValue(ahora + (DIAS_QUE_SE_RECUERDA + 1) * DIA);
        expect((await login(USUARIOS.CAJERO, { cookie })).status).toBe(429);
    });
});

describe('La cookie', () => {
    test('no autentica: sin token, la API responde 401; y puesta como token, también', async () => {
        const cookie = await conocer('ADMIN');
        const pedir = () => request(app).get(`${API}/mesas`).set('Cookie', cookie);
        expect((await pedir()).status).toBe(401);
        const comoToken = `Bearer ${cookie.slice(NOMBRE.length + 1)}`;
        expect((await pedir().set('Authorization', comoToken)).status).toBe(401);
    });

    test('es HttpOnly y SameSite=Strict, y Secure cuando se entra por HTTPS', async () => {
        const porHttp = cabeceraCookie(await login(USUARIOS.CAJERO));
        expect(porHttp).toMatch(/; Path=\/api\/v1;/);
        expect(porHttp).toMatch(/; HttpOnly/);
        expect(porHttp).toMatch(/; SameSite=Strict/);
        expect(porHttp).not.toMatch(/Secure/); // en desarrollo se usa HTTP
        expect(cabeceraCookie(await login(USUARIOS.CAJERO, { https: true }))).toMatch(/; Secure/);
    });

    test('solo se entrega al entrar bien, y no dice quién entró', async () => {
        expect(cabeceraCookie(await login({ ci: USUARIOS.CAJERO.ci, contrasenia: MALA }))).toBeUndefined();
        const datos = jwt.decode((await conocer()).slice(NOMBRE.length + 1));
        expect(Object.keys(datos).sort()).toEqual(['dispositivo', 'exp', 'iat']);
    });
});
