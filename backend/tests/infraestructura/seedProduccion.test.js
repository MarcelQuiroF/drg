'use strict';

// #188: el seed (contraseña pública) se niega a correr en producción o sin permiso explícito, y
// `npm run admin:crear` crea al primer administrador real sin pasar por el seed.
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const request = require('supertest');
const { Sequelize } = require('sequelize');
const app = require('../../src/app');
const { Empleado, Piso, sequelize } = require('../../src/models');
const seed = require('../../src/seeders/20251120000000-master-seed');
const { motivoParaNoCorrerSeed } = require('../../src/utils/guardiaSeed');
const { crearOReemplazarAdmin, validarDatos } = require('../../scripts/crearAdmin');

const login = (ci, contrasenia) => request(app).post('/api/v1/auth/login').send({ ci, contrasenia });

describe('Guarda del seed (#188)', () => {
    test('niega NODE_ENV=production aunque PERMITIR_SEED esté puesto', () => {
        expect(motivoParaNoCorrerSeed({ NODE_ENV: 'production', PERMITIR_SEED: '1' })).toMatch(/production/);
    });

    test('niega si falta PERMITIR_SEED, también con NODE_ENV sin definir (como en el servidor de la guía)', () => {
        expect(motivoParaNoCorrerSeed({})).toMatch(/PERMITIR_SEED=1/);
        expect(motivoParaNoCorrerSeed({ NODE_ENV: 'development', PERMITIR_SEED: 'true' })).toMatch(/PERMITIR_SEED=1/);
    });

    test('permite el seed en desarrollo con PERMITIR_SEED=1', () => {
        expect(motivoParaNoCorrerSeed({ PERMITIR_SEED: '1' })).toBeNull();
        expect(motivoParaNoCorrerSeed({ NODE_ENV: 'test', PERMITIR_SEED: '1' })).toBeNull();
    });
});

describe('El seed se niega a correr (#188)', () => {
    const entorno = { NODE_ENV: process.env.NODE_ENV, PERMITIR_SEED: process.env.PERMITIR_SEED };
    afterEach(() => {
        process.env.NODE_ENV = entorno.NODE_ENV;
        process.env.PERMITIR_SEED = entorno.PERMITIR_SEED;
    });

    async function intentarSeed() {
        const empleadosAntes = await Empleado.count({ paranoid: false });
        const pisosAntes = await Piso.count();
        await expect(seed.up(sequelize.getQueryInterface(), Sequelize)).rejects.toThrow(/se niega a correr/);
        // No tocó la base
        expect(await Empleado.count({ paranoid: false })).toBe(empleadosAntes);
        expect(await Piso.count()).toBe(pisosAntes);
    }

    test('con NODE_ENV=production, sin tocar la base', async () => {
        process.env.NODE_ENV = 'production';
        await intentarSeed();
    });

    test('sin PERMITIR_SEED, sin tocar la base', async () => {
        delete process.env.PERMITIR_SEED;
        await intentarSeed();
    });

    test('el mensaje dice qué hacer en un servidor real', async () => {
        delete process.env.PERMITIR_SEED;
        await expect(seed.up(sequelize.getQueryInterface(), Sequelize)).rejects.toThrow(/npm run admin:crear/);
    });
});

describe('Primer administrador (npm run admin:crear)', () => {
    const CONTRASENIA = 'una-clave-larga-y-privada';

    test('crea un ADMIN activo que puede iniciar sesión', async () => {
        const accion = await crearOReemplazarAdmin({ ci: '9990001SC', nombre: 'Dueña Real', contrasenia: CONTRASENIA });
        expect(accion).toBe('creado');
        const empleado = await Empleado.findOne({ where: { ci: '9990001SC' } });
        expect(empleado).toMatchObject({ nombre: 'Dueña Real', rol: 'ADMIN', activo: true });
        expect(empleado.contrasenia).not.toBe(CONTRASENIA); // guardada cifrada
        const res = await login('9990001SC', CONTRASENIA);
        expect(res.status).toBe(200);
        expect(res.body.token).toBeTruthy();
    });

    test('reemplaza al existente: la contraseña pública del seed deja de entrar', async () => {
        expect((await login('1234567LP', 'drg-desarrollo')).status).toBe(200);
        const accion = await crearOReemplazarAdmin({ ci: '1234567LP', nombre: 'Admin Real', contrasenia: CONTRASENIA });
        expect(accion).toBe('reemplazado');
        expect((await login('1234567LP', 'drg-desarrollo')).status).toBe(401);
        expect((await login('1234567LP', CONTRASENIA)).status).toBe(200);
        expect(await Empleado.count({ where: { ci: '1234567LP' } })).toBe(1);
    });

    test('un empleado desactivado y borrado vuelve como ADMIN activo', async () => {
        const cajero = await Empleado.findOne({ where: { ci: '2345678LP' } });
        await cajero.update({ activo: false });
        await cajero.destroy();
        await crearOReemplazarAdmin({ ci: '2345678LP', nombre: 'Ex cajero', contrasenia: CONTRASENIA });
        const vuelto = await Empleado.findOne({ where: { ci: '2345678LP' } });
        expect(vuelto).toMatchObject({ rol: 'ADMIN', activo: true });
        expect((await login('2345678LP', CONTRASENIA)).status).toBe(200);
    });

    test('rechaza datos inválidos sin tocar la base', async () => {
        const antes = await Empleado.count({ paranoid: false });
        await expect(crearOReemplazarAdmin({ ci: '', nombre: 'X', contrasenia: CONTRASENIA })).rejects.toThrow(/CI/);
        await expect(crearOReemplazarAdmin({ ci: '1', nombre: '', contrasenia: CONTRASENIA })).rejects.toThrow(
            /nombre/
        );
        await expect(crearOReemplazarAdmin({ ci: '1', nombre: 'X', contrasenia: 'corta' })).rejects.toThrow(/al menos/);
        expect(await Empleado.count({ paranoid: false })).toBe(antes);
    });

    test('no acepta la contraseña pública del seed', () => {
        expect(validarDatos({ ci: '1', nombre: 'X', contrasenia: 'drg-desarrollo' }).join(' ')).toMatch(/pública/);
    });

    test('el comando lee ADMIN_CI, ADMIN_NOMBRE y ADMIN_CONTRASENIA del entorno y no imprime la contraseña', () => {
        const salida = execFileSync(process.execPath, [path.join(__dirname, '../../scripts/crearAdmin.js')], {
            env: {
                ...process.env,
                ADMIN_CI: '9990002SC',
                ADMIN_NOMBRE: 'Desde el comando',
                ADMIN_CONTRASENIA: CONTRASENIA
            },
            encoding: 'utf8'
        });
        expect(salida).toMatch(/Administrador creado \(CI 9990002SC\)/);
        expect(salida).not.toContain(CONTRASENIA);
    });

    test('sin datos y sin terminal, el comando falla con un mensaje claro', () => {
        const res = spawnSync(process.execPath, [path.join(__dirname, '../../scripts/crearAdmin.js')], {
            env: { ...process.env, ADMIN_CI: '', ADMIN_NOMBRE: '', ADMIN_CONTRASENIA: '' },
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        });
        expect(res.status).toBe(1);
        expect(res.stderr).toMatch(/ADMIN_CI/);
    });
});
