'use strict';

// #60: el token solo identifica al empleado. Si sigue activo y qué rol tiene se lee de la base en
// cada petición, así que una desactivación, un borrado o un cambio de rol se aplican desde la
// siguiente petición, sin esperar a que el token venza (8 h).
//
// Se usan empleados creados aquí, no los del seed: soporte/api.js guarda los tokens del seed y otras
// pruebas los necesitan vigentes.
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { comoRol, anonimo, API, app } = require('../soporte/api');
const { Empleado } = require('../../src/models');
const { permisosDe } = require('../../src/config/permisos');

const CONTRASENIA = 'una-contrasenia';
// Rutas que distinguen los roles (docs/03_diseno/permisos.md)
const SOLO_SESION = '/empleados/perfil';
const SOLO_ADMIN = '/descuentos'; // descuentos.controlar
const SOLO_CAJERO = '/puntos/carga-masiva'; // puntos.carga_masiva: CAJERO sí, MESERO no
const OPERACION = '/mesas'; // espacio.ver: los tres roles

let admin;
let siguienteCi = 8100000;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

// Crea un empleado por la API, inicia sesión con él y devuelve su fila y un cliente con su token
async function empleadoConSesion(rol) {
    siguienteCi += 1;
    const ci = `${siguienteCi}LP`;
    const creado = await admin
        .post('/empleados')
        .send({ nombre: `Sesión ${rol} ${siguienteCi}`, ci, contrasenia: CONTRASENIA, rol });
    expect(creado.status).toBe(201);

    const login = await anonimo.post('/auth/login').send({ ci, contrasenia: CONTRASENIA });
    expect(login.status).toBe(200);
    const token = login.body.token;
    const get = (ruta) => request(app).get(`${API}${ruta}`).set('Authorization', `Bearer ${token}`);

    return { empleado: await Empleado.findByPk(creado.body.data.id), token, get };
}

function esperar401DeSesionInvalida(res) {
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/desactivado o ya no existe/);
    // Con 401 el frontend borra la sesión y vuelve al login con este mensaje (manejarSesion, #26)
    expect(res.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
}

describe('Empleado desactivado (#60)', () => {
    test('su sesión abierta deja de funcionar desde la siguiente petición: 401', async () => {
        const { empleado, get } = await empleadoConSesion('MESERO');
        expect((await get(OPERACION)).status).toBe(200);

        const res = await admin.put(`/empleados/${empleado.id}`).send({ activo: false });
        expect(res.status).toBe(200);

        esperar401DeSesionInvalida(await get(OPERACION));
        esperar401DeSesionInvalida(await get(SOLO_SESION));
    });

    test('tampoco puede volver a iniciar sesión', async () => {
        const { empleado } = await empleadoConSesion('CAJERO');
        await admin.put(`/empleados/${empleado.id}`).send({ activo: false });

        const login = await anonimo.post('/auth/login').send({ ci: empleado.ci, contrasenia: CONTRASENIA });
        expect(login.status).toBe(401);
        expect(login.body).not.toHaveProperty('token');
    });

    test('un empleado borrado (borrado lógico) también pierde la sesión: 401', async () => {
        const { empleado, get } = await empleadoConSesion('MESERO');
        await empleado.destroy();

        esperar401DeSesionInvalida(await get(OPERACION));
    });

    test('un token bien firmado con el id de un empleado que no existe responde 401', async () => {
        const token = jwt.sign({ id: 999999, rol: 'ADMIN', nombre: 'Nadie' }, process.env.JWT_SECRET);
        const res = await request(app).get(`${API}${OPERACION}`).set('Authorization', `Bearer ${token}`);
        esperar401DeSesionInvalida(res);
    });

    test('un token bien firmado sin id responde 401, no 500', async () => {
        const token = jwt.sign({ rol: 'ADMIN' }, process.env.JWT_SECRET);
        const res = await request(app).get(`${API}${OPERACION}`).set('Authorization', `Bearer ${token}`);
        esperar401DeSesionInvalida(res);
    });
});

describe('Rol cambiado (#60)', () => {
    test('el rol se toma de la base: un token que dice ADMIN con el id de un mesero no entra al panel (403)', async () => {
        const { empleado } = await empleadoConSesion('MESERO');
        // Firmado con el secreto real: simula un token emitido cuando el empleado era ADMIN
        const token = jwt.sign(
            { id: empleado.id, rol: 'ADMIN', nombre: empleado.nombre, sesion: empleado.sesion_web },
            process.env.JWT_SECRET
        );

        const res = await request(app).get(`${API}${SOLO_ADMIN}`).set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(403);
    });

    test('al quitarle un permiso con el cambio de rol, la sesión abierta lo pierde enseguida (CAJERO → MESERO)', async () => {
        const { empleado, get } = await empleadoConSesion('CAJERO');
        expect((await get(SOLO_CAJERO)).status).toBe(200);

        await admin.put(`/empleados/${empleado.id}`).send({ rol: 'MESERO' });

        expect((await get(SOLO_CAJERO)).status).toBe(403);
        // Sigue con sesión: solo cambió lo que puede hacer
        expect((await get(OPERACION)).status).toBe(200);
    });

    test('al darle un rol mayor, la sesión abierta lo usa sin volver a iniciar sesión (MESERO → ADMIN)', async () => {
        const { empleado, get } = await empleadoConSesion('MESERO');
        expect((await get(SOLO_ADMIN)).status).toBe(403);

        await admin.put(`/empleados/${empleado.id}`).send({ rol: 'ADMIN' });

        expect((await get(SOLO_ADMIN)).status).toBe(200);
    });

    test('el perfil devuelve los datos de la base, con el rol y los permisos nuevos, no los del token', async () => {
        const { empleado, token, get } = await empleadoConSesion('CAJERO');
        await admin.put(`/empleados/${empleado.id}`).send({ rol: 'MESERO', nombre: 'Nombre corregido' });

        const res = await get(SOLO_SESION);
        expect(res.status).toBe(200);
        expect(res.body.empleado).toEqual({
            id: empleado.id,
            nombre: 'Nombre corregido',
            ci: empleado.ci,
            rol: 'MESERO',
            // La sesión de la web no tiene alcance (#200)
            alcance: null
        });
        expect(res.body.permisos).toEqual(permisosDe('MESERO'));
        // El token sigue diciendo CAJERO: lo que vale es la base
        expect(jwt.decode(token).rol).toBe('CAJERO');
    });
});
