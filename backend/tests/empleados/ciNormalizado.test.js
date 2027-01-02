'use strict';

// El CI de un empleado se guarda y se compara sin espacios y en mayúsculas (#571): "7654321lp",
// "7654321LP" y "7654321 LP" son la misma persona al crear, al editar, al entrar y al firmar.
const request = require('supertest');
const { app, API, USUARIOS, comoRol, anonimo } = require('../soporte/api');
const { Empleado, sequelize } = require('../../src/models');
const { LIMITES } = require('../../src/utils/limiteDeCredenciales');
const { crearOReemplazarAdmin, validarDatos } = require('../../scripts/crearAdmin');

const REPETIDO = 'Esta Cédula de Identidad (CI) ya está registrada';
const CONTRASENIA = 'una-contrasenia';
const MALA = 'contrasenia-incorrecta';

let admin;
let siguiente = 7650000;
const numeroNuevo = () => (siguiente += 1);

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

const crear = (ci, datos = {}) =>
    admin.post('/empleados').send({ nombre: 'Empleado', ci, contrasenia: CONTRASENIA, rol: 'MESERO', ...datos });
const variantes = (n) => [`${n}lp`, `${n} LP`, ` ${n}LP `, `${n}\tlP`];

describe('Crear y editar', () => {
    test('el CI se guarda normalizado, y repetirlo escrito distinto responde 400', async () => {
        const n = numeroNuevo();
        const creado = await crear(` ${n} lp `);
        expect(creado.status).toBe(201);
        expect(creado.body.data.ci).toBe(`${n}LP`);

        for (const ci of variantes(n)) {
            const res = await crear(ci);
            expect([ci, res.status, res.body.message]).toEqual([ci, 400, REPETIDO]);
        }
        expect(await Empleado.count({ where: { ci: `${n}LP` } })).toBe(1);
    });

    test('dos pedidos a la vez con el mismo CI escrito distinto crean un solo empleado', async () => {
        const n = numeroNuevo();
        const respuestas = await Promise.all([crear(`${n}lp`), crear(`${n} LP`)]);
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 400]);
    });

    test('editar: no puede tomar el CI de otro, y el suyo escrito distinto queda normalizado', async () => {
        const [n, m] = [numeroNuevo(), numeroNuevo()];
        await crear(`${n}LP`).expect(201);
        const { id } = (await crear(`${m}LP`).expect(201)).body.data;

        const choca = await admin.put(`/empleados/${id}`).send({ ci: `${n} lp` });
        expect([choca.status, choca.body.message]).toEqual([400, REPETIDO]);

        await admin
            .put(`/empleados/${id}`)
            .send({ ci: `${m} lp` })
            .expect(200);
        expect((await Empleado.findByPk(id)).ci).toBe(`${m}LP`);
    });

    test('un CI null responde 400 (antes se guardaba el texto "null")', async () => {
        const { id } = (await crear(`${numeroNuevo()}LP`).expect(201)).body.data;
        const res = await admin.put(`/empleados/${id}`).send({ ci: null });
        expect([res.status, res.body.message]).toEqual([400, 'El CI es obligatorio.']);
    });

    test('la contraseña no puede ser el CI, tampoco si solo cambian los espacios de uno de los dos', async () => {
        const n = numeroNuevo();
        for (const [ci, contrasenia] of [
            [`${n} LP`, `${n}lp`],
            [`${n}LP`, `${n} lp`]
        ]) {
            const res = await crear(ci, { contrasenia });
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(/igual a la CI/);
        }
    });
});

describe('Entrar y firmar', () => {
    const numero = parseInt(USUARIOS.CAJERO.ci, 10);
    const { contrasenia } = USUARIOS.CAJERO;

    test.each(variantes(numero))('entra con el CI escrito %j', async (ci) => {
        const res = await anonimo.post('/auth/login').send({ ci, contrasenia });
        expect(res.status).toBe(200);
        expect(res.body.empleado.ci).toBe(USUARIOS.CAJERO.ci);
    });

    test('los espacios no cuentan para el largo máximo del CI', async () => {
        const ci = '12345678901234567890';
        await crear(ci).expect(201);
        await anonimo
            .post('/auth/login')
            .send({ ci: `${ci} `, contrasenia: CONTRASENIA })
            .expect(200);
    });

    test('un CI de solo espacios responde 400, y no entra como un empleado sin CI', async () => {
        const { id } = (await crear(`${numeroNuevo()}LP`).expect(201)).body.data;
        await sequelize.query('UPDATE empleado SET ci = NULL WHERE id = :id', { replacements: { id } });
        const res = await anonimo.post('/auth/login').send({ ci: '   ', contrasenia: CONTRASENIA });
        expect([res.status, res.body.message]).toEqual([400, 'El CI es obligatorio.']);
    });

    test.each(variantes(parseInt(USUARIOS.ADMIN.ci, 10)))('firma con el CI escrito %j', async (ci) => {
        await admin.post('/asistencias/confirmar').send({ ci, contrasenia: USUARIOS.ADMIN.contrasenia }).expect(200);
    });

    test('los fallos con el CI escrito distinto se suman en la misma cuenta', async () => {
        const entrar = (ci, clave) =>
            request(app)
                .post(`${API}/auth/login`)
                .set('X-Forwarded-For', '203.0.113.71')
                .send({ ci, contrasenia: clave });
        for (let i = 0; i < LIMITES.POR_CI_Y_ORIGEN.maximo; i += 1) {
            await entrar(variantes(numero)[i % 4], MALA).expect(401);
        }
        await entrar(USUARIOS.CAJERO.ci, contrasenia).expect(429);
    });
});

describe('npm run admin:crear', () => {
    test('reemplaza al empleado que ya tiene ese CI, aunque esté escrito distinto o borrado', async () => {
        const n = numeroNuevo();
        const { id } = (await crear(`${n}LP`).expect(201)).body.data;
        await Empleado.destroy({ where: { id } });

        const datos = { ci: `${n} lp`, nombre: 'Dueña', contrasenia: CONTRASENIA };
        expect(await crearOReemplazarAdmin(datos)).toBe('reemplazado');
        expect(await Empleado.findAll({ where: { ci: `${n}LP` }, paranoid: false })).toMatchObject([
            { id, rol: 'ADMIN', deletedAt: null }
        ]);
    });

    test('crea con el CI normalizado, y pide uno si son solo espacios', async () => {
        const n = numeroNuevo();
        expect(await crearOReemplazarAdmin({ ci: `${n} lp`, nombre: 'Dueña', contrasenia: CONTRASENIA })).toBe(
            'creado'
        );
        expect(await Empleado.count({ where: { ci: `${n}LP` } })).toBe(1);
        expect(validarDatos({ ci: '  ', nombre: 'X', contrasenia: CONTRASENIA })).toEqual(['La CI es obligatoria.']);
    });
});
