'use strict';

// #191 (RF-74): "Salir" cierra la sesión en el servidor, y cambiar la contraseña o desactivar a un
// empleado cierra las que tenga abiertas. También el secreto y el algoritmo del token.
const jwt = require('jsonwebtoken');
const { anonimo, comoRol, conElToken } = require('../soporte/api');
const { Empleado } = require('../../src/models');
const { ALCANCES } = require('../../src/config/permisos');
const { COLUMNA_DE_SESION } = require('../../src/services/authService');
const { validarEntorno } = require('../../src/config/env');
const { firmanteDeSesion } = require('../../src/utils/jwt');
const { crearOReemplazarAdmin } = require('../../scripts/crearAdmin');

const CONTRASENIA = 'una-contrasenia';
const PERFIL = '/empleados/perfil';

let admin;
let siguienteCi = 8300000;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

async function empleadoNuevo(rol = 'MESERO') {
    const ci = `${(siguienteCi += 1)}LP`;
    const res = await admin.post('/empleados').send({ nombre: `Salir ${ci}`, ci, contrasenia: CONTRASENIA, rol });
    expect(res.status).toBe(201);
    return Empleado.findByPk(res.body.data.id);
}

async function entrar(empleado, { aplicacion, contrasenia = CONTRASENIA } = {}) {
    const res = await anonimo.post('/auth/login').send({ ci: empleado.ci, contrasenia, aplicacion });
    expect(res.status).toBe(200);
    return { ...conElToken(res.body.token), token: res.body.token, cuerpo: res.body };
}

const vale = async (sesion) => expect((await sesion.get(PERFIL)).status).toBe(200);
async function estaCerrada(sesion) {
    const res = await sesion.get(PERFIL);
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/se cerró o la contraseña cambió/);
    expect(res.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
}

describe('POST /auth/logout', () => {
    test('el token deja de servir, y se puede volver a entrar', async () => {
        const empleado = await empleadoNuevo();
        const sesion = await entrar(empleado);
        await vale(sesion);

        const res = await sesion.post('/auth/logout');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ message: 'Sesión cerrada.' });

        await estaCerrada(sesion);
        expect((await sesion.post('/auth/logout')).status).toBe(401);
        await vale(await entrar(empleado));
    });

    test('sin sesión responde 401', async () => {
        expect((await anonimo.post('/auth/logout')).status).toBe(401);
    });

    test('no toca las sesiones de otros empleados', async () => {
        const [uno, otro] = [await entrar(await empleadoNuevo()), await entrar(await empleadoNuevo())];
        await uno.post('/auth/logout').expect(200);
        await vale(otro);
    });

    test('salir de la caja no cierra la PWA del celular, y al revés', async () => {
        const empleado = await empleadoNuevo();
        const caja = await entrar(empleado);
        const celular = await entrar(empleado, { aplicacion: 'pedidos' });

        await caja.post('/auth/logout').expect(200);
        await estaCerrada(caja);
        await vale(celular);

        const cajaOtraVez = await entrar(empleado);
        await celular.post('/auth/logout').expect(200);
        await estaCerrada(celular);
        await vale(cajaOtraVez);
    });

    test('cierra todas las sesiones de ese empleado en la misma aplicación', async () => {
        const empleado = await empleadoNuevo();
        const [una, otra] = [await entrar(empleado), await entrar(empleado)];
        await una.post('/auth/logout').expect(200);
        await estaCerrada(otra);
    });

    test('no cuenta como una edición del empleado (updatedAt no cambia)', async () => {
        const empleado = await empleadoNuevo();
        await (await entrar(empleado)).post('/auth/logout').expect(200);
        expect((await Empleado.findByPk(empleado.id)).updatedAt).toEqual(empleado.updatedAt);
    });
});

describe('Cambios que cierran las sesiones abiertas', () => {
    test('cambiar la contraseña cierra la web y la PWA; la nueva sirve para entrar', async () => {
        const empleado = await empleadoNuevo();
        const sesiones = [await entrar(empleado), await entrar(empleado, { aplicacion: 'pedidos' })];

        await admin.put(`/empleados/${empleado.id}`).send({ contrasenia: 'otra-contrasenia' }).expect(200);

        for (const sesion of sesiones) await estaCerrada(sesion);
        await vale(await entrar(empleado, { contrasenia: 'otra-contrasenia' }));
    });

    test('un empleado reactivado no recupera la sesión que tenía antes de que lo desactivaran', async () => {
        const empleado = await empleadoNuevo();
        const sesiones = [await entrar(empleado), await entrar(empleado, { aplicacion: 'pedidos' })];
        await admin.put(`/empleados/${empleado.id}`).send({ activo: false }).expect(200);
        await admin.put(`/empleados/${empleado.id}`).send({ activo: true }).expect(200);

        for (const sesion of sesiones) await estaCerrada(sesion);
        await vale(await entrar(empleado));
    });

    test('npm run admin:crear sobre alguien que ya existe también las cierra', async () => {
        const empleado = await empleadoNuevo('ADMIN');
        const sesion = await entrar(empleado);
        await crearOReemplazarAdmin({ ci: empleado.ci, nombre: 'Reemplazado', contrasenia: 'clave-del-servidor' });
        await estaCerrada(sesion);
    });

    test('editar otros datos o cambiar el rol no la cierra (#60)', async () => {
        const empleado = await empleadoNuevo();
        const sesion = await entrar(empleado);
        // Lo que manda el formulario: `activo` con el mismo valor y sin contraseña
        const cambios = { nombre: 'Otro nombre', telefono: '70000009', activo: true, rol: 'CAJERO' };
        await admin.put(`/empleados/${empleado.id}`).send(cambios).expect(200);
        await vale(sesion);
    });
});

describe('El identificador de sesión', () => {
    test('un token bien firmado sin identificador (de antes de #191) o con otro responde 401', async () => {
        const { id } = await empleadoNuevo();
        for (const datos of [{}, { sesion: null }, { sesion: '3f1f5a52-0000-4000-8000-000000000000' }]) {
            await estaCerrada(conElToken(jwt.sign({ id, rol: 'MESERO', ...datos }, process.env.JWT_SECRET)));
        }
    });

    test('el de la web no sirve como sesión de la PWA', async () => {
        const { id, sesion_web: sesion } = await empleadoNuevo();
        const token = jwt.sign({ id, rol: 'MESERO', alcance: 'pedidos', sesion }, process.env.JWT_SECRET);
        await estaCerrada(conElToken(token));
    });

    test('no sale en el login, el perfil, la lista ni al crear', async () => {
        const empleado = await empleadoNuevo();
        const sesion = await entrar(empleado);
        const creado = await admin
            .post('/empleados')
            .send({ nombre: 'Sin id', ci: `${(siguienteCi += 1)}LP`, contrasenia: CONTRASENIA, rol: 'MESERO' });
        const respuestas = [
            sesion.cuerpo.empleado,
            (await sesion.get(PERFIL)).body,
            (await admin.get('/empleados')).body,
            creado.body
        ];
        for (const cuerpo of respuestas) expect(JSON.stringify(cuerpo)).not.toMatch(/sesion_/);
    });

    test('cada alcance de config/permisos.js tiene su columna', () => {
        expect(Object.keys(COLUMNA_DE_SESION).sort()).toEqual(['web', ...Object.keys(ALCANCES)].sort());
        for (const columna of Object.values(COLUMNA_DE_SESION)) {
            expect(Object.keys(Empleado.getAttributes())).toContain(columna);
        }
    });
});

describe('Firma del token', () => {
    test('se firma con HS256 y no se acepta otro algoritmo, aunque el secreto sea el correcto', async () => {
        const empleado = await empleadoNuevo();
        const { token } = await entrar(empleado);
        expect(jwt.decode(token, { complete: true }).header.alg).toBe('HS256');

        const { id, sesion } = jwt.decode(token);
        const otro = jwt.sign({ id, sesion }, process.env.JWT_SECRET, { algorithm: 'HS512' });
        const res = await conElToken(otro).get(PERFIL);
        expect(res.status).toBe(401);
        expect(res.body.message).toMatch(/Token inválido/);
        expect(firmanteDeSesion(otro)).toBeNull();
    });

    test('una sesión cerrada sigue diciendo quién trabajó sin internet (ADR-016, decisión 9)', async () => {
        const empleado = await empleadoNuevo();
        const sesion = await entrar(empleado);
        await sesion.post('/auth/logout').expect(200);
        expect(firmanteDeSesion(sesion.token)).toMatchObject({ id: empleado.id });
    });

    test.each([
        ['31 caracteres', 'x'.repeat(31), false],
        ['31 y espacios', `${'x'.repeat(31)}   `, false],
        ['32 caracteres', 'x'.repeat(32), true]
    ])('el servidor arranca solo con un JWT_SECRET de 32 o más: %s', (_caso, secreto, arranca) => {
        const { DATABASE_URL, JWT_SECRET } = process.env;
        Object.assign(process.env, { DATABASE_URL: DATABASE_URL || 'postgres://x', JWT_SECRET: secreto });
        try {
            if (arranca) expect(() => validarEntorno()).not.toThrow();
            else expect(() => validarEntorno()).toThrow(/JWT_SECRET es demasiado corto/);
        } finally {
            process.env.JWT_SECRET = JWT_SECRET;
            if (DATABASE_URL === undefined) delete process.env.DATABASE_URL;
        }
    });
});
