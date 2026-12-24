'use strict';

// Tipo y largo de la CI y la contraseña, en el login y en las firmas (#193).
const bcrypt = require('bcrypt');
const { anonimo, comoRol, USUARIOS } = require('../soporte/api');
const limite = require('../../src/utils/limiteDeCredenciales');
const { Empleado } = require('../../src/models');

const { ci, contrasenia } = USUARIOS.ADMIN;
const CASOS = [
    ['la contraseña es un número', { ci, contrasenia: 12345678 }],
    ['la contraseña es una lista', { ci, contrasenia: [contrasenia] }],
    ['la contraseña es un objeto', { ci, contrasenia: { valor: contrasenia } }],
    ['la contraseña es true', { ci, contrasenia: true }],
    ['la CI es un número', { ci: 1234567, contrasenia }],
    ['la CI es una lista', { ci: [ci], contrasenia }],
    ['la CI es un objeto', { ci: { valor: ci }, contrasenia }],
    ['la CI pasa de 20 caracteres', { ci: '1'.repeat(21), contrasenia }],
    ['la contraseña pasa de 72 bytes', { ci, contrasenia: 'a'.repeat(73) }],
    ['la contraseña pasa de 72 bytes por las tildes', { ci, contrasenia: 'á'.repeat(37) }],
    ['la contraseña ocupa varios KB', { ci, contrasenia: 'a'.repeat(50000) }]
];

let buscar;
let comparar;
let contar;

beforeEach(() => {
    limite.reiniciarLimites();
    buscar = jest.spyOn(Empleado, 'findOne');
    comparar = jest.spyOn(bcrypt, 'compare');
    contar = jest.spyOn(limite, 'registrarFallo');
});
afterEach(() => jest.restoreAllMocks());

// La sesión de la petición también lee empleados (por id): solo cuentan las búsquedas por CI
const busquedasPorCi = () => buscar.mock.calls.filter(([opciones]) => 'ci' in (opciones?.where ?? {}));

function esperarRechazoSinComprobar(res) {
    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.any(String));
    expect(busquedasPorCi()).toHaveLength(0);
    expect(comparar).not.toHaveBeenCalled();
    expect(contar).not.toHaveBeenCalled();
}

describe('Login', () => {
    test.each(CASOS)('responde 400 si %s', async (_caso, cuerpo) => {
        esperarRechazoSinComprobar(await anonimo.post('/auth/login').send(cuerpo));
    });

    test('sin cuerpo JSON responde 400', async () => {
        esperarRechazoSinComprobar(await anonimo.post('/auth/login'));
    });

    test('con 20 caracteres de CI y 72 bytes de contraseña sí se comprueba (401)', async () => {
        const res = await anonimo.post('/auth/login').send({ ci: '1'.repeat(20), contrasenia: 'a'.repeat(72) });
        expect(res.status).toBe(401);
        expect(busquedasPorCi()).toHaveLength(1);
    });
});

// Una ruta por cada camino que llega a verificarCredenciales: la jornada y las asistencias
describe.each([
    ['abrir el día', '/jornadas', { monto_inicial: 0 }],
    ['confirmar las llegadas', '/asistencias/confirmar', {}]
])('Firma para %s', (_accion, ruta, extra) => {
    test.each(CASOS)('responde 400 si %s', async (_caso, cuerpo) => {
        const admin = await comoRol('ADMIN');
        jest.clearAllMocks(); // iniciar la sesión de la prueba también busca por CI
        const res = await admin.post(ruta).send({ ...extra, ...cuerpo });
        esperarRechazoSinComprobar(res);
    });
});
