'use strict';

// Política de contraseñas (RF-73, #190): al menos 8 caracteres, y solo el administrador la cambia.
const { comoRol, anonimo } = require('../soporte/api');
const { Empleado } = require('../../src/models');
const { problemaDeContrasenia } = require('../../src/utils/contrasenia');
const { validarDatos } = require('../../scripts/crearAdmin');

const BUENA = 'clave-de-prueba';
const RECHAZADAS = [
    ['7 caracteres', 'abcdefg', /al menos 8/],
    ['8 espacios', '        ', /al menos 8/],
    ['73 bytes', 'a'.repeat(73), /demasiado larga/],
    ['37 eñes, 74 bytes', 'ñ'.repeat(37), /demasiado larga/],
    ['la pública del seed', 'drg-desarrollo', /pública/],
    ['un número', 12345678, /texto/],
    ['una lista', ['clave-de-prueba'], /texto/]
];

let admin;
let siguienteCi = 7600000;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

const nuevaCi = () => `${(siguienteCi += 1)}LP`;
const crear = (datos) =>
    admin.post('/empleados').send({ nombre: 'Clave', rol: 'MESERO', contrasenia: BUENA, ...datos });
const entrar = (ci, contrasenia) => anonimo.post('/auth/login').send({ ci, contrasenia });

async function empleadoNuevo() {
    const res = await crear({ ci: nuevaCi() });
    expect(res.status).toBe(201);
    return Empleado.findByPk(res.body.data.id);
}

describe('Crear un empleado', () => {
    test.each(RECHAZADAS)('con %s: 400 con el motivo y no se guarda', async (_caso, contrasenia, motivo) => {
        const ci = nuevaCi();
        const res = await crear({ ci, contrasenia });
        expect(res.status).toBe(400);
        // Una contraseña de solo espacios también entra aquí: no es "vacía" al crear
        expect(res.body.message).toMatch(motivo);
        expect(await Empleado.count({ where: { ci }, paranoid: false })).toBe(0);
    });

    test('con la CI como contraseña (también con otra mayúscula o espacios): 400', async () => {
        const ci = nuevaCi();
        for (const contrasenia of [ci, ci.toLowerCase(), ` ${ci} `]) {
            const res = await crear({ ci, contrasenia });
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(/igual a la CI/);
        }
    });

    test.each([
        ['8 caracteres justos', 'abcdefgh'],
        ['72 bytes justos', 'a'.repeat(72)]
    ])('con %s: 201 y entra con ella', async (_caso, contrasenia) => {
        const ci = nuevaCi();
        expect((await crear({ ci, contrasenia })).status).toBe(201);
        expect((await entrar(ci, contrasenia)).status).toBe(200);
    });
});

describe('Editar un empleado', () => {
    // Los espacios quedan afuera: al editar, una contraseña en blanco significa "no cambiarla"
    test.each(RECHAZADAS.filter(([, clave]) => String(clave).trim() !== ''))(
        'con %s: 400, no cambia nada y la contraseña anterior sigue sirviendo',
        async (_caso, contrasenia, motivo) => {
            const empleado = await empleadoNuevo();
            const res = await admin.put(`/empleados/${empleado.id}`).send({ nombre: 'Otro nombre', contrasenia });
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(motivo);
            expect((await empleado.reload()).nombre).toBe('Clave');
            expect((await entrar(empleado.ci, BUENA)).status).toBe(200);
        }
    );

    test('compara con la CI nueva si la CI cambia en la misma petición', async () => {
        const empleado = await empleadoNuevo();
        const ci = nuevaCi();
        const res = await admin.put(`/empleados/${empleado.id}`).send({ ci, contrasenia: ci });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/igual a la CI/);
    });

    test.each([
        ['sin contraseña', {}],
        ['con la contraseña vacía', { contrasenia: '' }],
        ['con solo espacios', { contrasenia: '   ' }],
        ['con null', { contrasenia: null }]
    ])('%s: 200 y no toca una contraseña anterior a la regla', async (_caso, cuerpo) => {
        // Directo en la base: simula un empleado creado antes de exigir 8 caracteres
        const empleado = await Empleado.create({ nombre: 'Vieja', ci: nuevaCi(), contrasenia: '123', rol: 'MESERO' });
        const res = await admin.put(`/empleados/${empleado.id}`).send({ nombre: 'Editado', ...cuerpo });
        expect(res.status).toBe(200);
        expect((await empleado.reload()).nombre).toBe('Editado');
        expect((await entrar(empleado.ci, '123')).status).toBe(200);
    });
});

describe('Solo el administrador cambia contraseñas', () => {
    test.each(['CAJERO', 'MESERO', 'COCINA', 'CAFETERIA'])('%s no puede cambiar ni la suya: 403', async (rol) => {
        const ci = nuevaCi();
        const creado = await crear({ ci, rol });
        const { token } = (await entrar(ci, BUENA)).body;
        const res = await anonimo
            .put(`/empleados/${creado.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ contrasenia: 'otra-clave-valida' });
        expect(res.status).toBe(403);
        expect((await entrar(ci, BUENA)).status).toBe(200);
    });
});

test('npm run admin:crear usa la misma regla que la API', () => {
    for (const [, contrasenia] of RECHAZADAS) {
        expect(validarDatos({ ci: '1', nombre: 'X', contrasenia })).toEqual([problemaDeContrasenia(contrasenia, '1')]);
    }
    expect(validarDatos({ ci: '7999999LP', nombre: 'X', contrasenia: '7999999LP' })).toEqual([
        'La contraseña no puede ser igual a la CI.'
    ]);
    expect(validarDatos({ ci: '1', nombre: 'X', contrasenia: BUENA })).toEqual([]);
});
