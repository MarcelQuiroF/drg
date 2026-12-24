'use strict';
const logger = require('../../src/config/logger');

// Registro de accesos (RNF-12, #192): qué eventos deja, qué datos no pueden aparecer y cuándo se borra.
// Se lee el archivo de verdad (en la carpeta temporal de soporte/entorno.js), no un simulacro.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, API, USUARIOS, comoRol, comoRolEnPedidos, iniciarSesion } = require('../soporte/api');
const { Empleado } = require('../../src/models');
const { LIMITES } = require('../../src/utils/limiteDeCredenciales');
const {
    registrarAcceso,
    borrarAccesosViejos,
    programarLimpieza,
    enmascararCi
} = require('../../src/utils/registroDeAccesos');
const reloj = require('../../src/utils/reloj');

const CARPETA = process.env.REGISTRO_ACCESOS_DIR;
const IP = '203.0.113.7';
const MALA = 'contrasenia-incorrecta';

const archivos = () => (fs.existsSync(CARPETA) ? fs.readdirSync(CARPETA).sort() : []);
const texto = () =>
    archivos()
        .map((archivo) => fs.readFileSync(path.join(CARPETA, archivo), 'utf8'))
        .join('');
const eventos = () =>
    texto()
        .split('\n')
        .filter(Boolean)
        .map((linea) => JSON.parse(linea));
const vaciar = () => fs.rmSync(CARPETA, { recursive: true, force: true });

const login = (cuerpo) => request(app).post(`${API}/auth/login`).set('X-Forwarded-For', IP).send(cuerpo);
const idDe = async (rol) => (await Empleado.findOne({ where: { ci: USUARIOS[rol].ci } })).id;

beforeEach(vaciar);
afterEach(() => jest.restoreAllMocks());

describe('Eventos del registro de accesos', () => {
    test('un inicio de sesión correcto dice quién (por id), desde dónde y en qué aplicación', async () => {
        expect((await login(USUARIOS.CAJERO)).status).toBe(200);
        expect(eventos()).toEqual([
            {
                fecha: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-04:00$/),
                nivel: 'info',
                evento: 'login',
                resultado: 'correcto',
                ip: IP,
                empleado_id: await idDe('CAJERO'),
                aplicacion: 'web'
            }
        ]);
    });

    test('la PWA del personal queda como "pedidos"', async () => {
        await login({ ...USUARIOS.MESERO, aplicacion: 'pedidos' });
        expect(eventos()[0]).toMatchObject({ evento: 'login', resultado: 'correcto', aplicacion: 'pedidos' });
    });

    test('un inicio fallido dice el motivo, que la respuesta al navegador no dice', async () => {
        const conMala = await login({ ci: USUARIOS.CAJERO.ci, contrasenia: MALA });
        const desconocida = await login({ ci: '9999999ZZ', contrasenia: MALA });
        expect(conMala.status).toBe(401);
        expect(desconocida.body).toEqual(conMala.body);

        const [contrasenia, ciDesconocida] = eventos();
        const empleadoId = await idDe('CAJERO');
        const fallido = { nivel: 'warn', evento: 'login', resultado: 'fallido', ip: IP };
        expect(contrasenia).toMatchObject({ ...fallido, motivo: 'contrasenia', empleado_id: empleadoId, ci: '***8LP' });
        expect(ciDesconocida).toMatchObject({ ...fallido, motivo: 'ci_desconocida', ci: '***9ZZ' });
        expect(ciDesconocida).not.toHaveProperty('empleado_id');
    });

    test('un empleado inactivo que escribe bien su contraseña queda como "inactivo"', async () => {
        const empleado = await Empleado.findOne({ where: { ci: USUARIOS.COCINA.ci } });
        await empleado.update({ activo: false });
        try {
            expect((await login(USUARIOS.COCINA)).status).toBe(401);
            expect(eventos()[0]).toMatchObject({
                resultado: 'fallido',
                motivo: 'inactivo',
                empleado_id: empleado.id
            });
        } finally {
            await empleado.update({ activo: true });
        }
    });

    test('una firma con la contraseña mal queda como "firma", con el empleado que se quiso usar', async () => {
        const api = await comoRol('CAJERO');
        vaciar();
        const res = await api.post('/asistencias/confirmar').send({ ci: USUARIOS.MESERO.ci, contrasenia: MALA });
        expect(res.status).toBe(403);
        expect(eventos()).toEqual([
            expect.objectContaining({
                nivel: 'warn',
                evento: 'firma',
                resultado: 'fallido',
                motivo: 'contrasenia',
                empleado_id: await idDe('MESERO'),
                ci: '***9LP'
            })
        ]);
    });

    test('una firma correcta de alguien sin el permiso queda como denegada', async () => {
        const api = await comoRol('CAJERO');
        vaciar();
        const res = await api.post('/jornadas').send({ ...USUARIOS.COCINA, monto_inicial: 0 });
        expect(res.status).toBe(403);
        expect(eventos()).toEqual([
            expect.objectContaining({
                evento: 'firma',
                resultado: 'denegado',
                motivo: 'rol',
                permiso: 'dia.abrir_cerrar',
                empleado_id: await idDe('COCINA')
            })
        ]);
    });

    test('un 403 por permiso dice quién y qué permiso le faltó', async () => {
        const api = await comoRol('MESERO');
        vaciar();
        expect((await api.post('/empleados').send({})).status).toBe(403);
        expect(eventos()).toEqual([
            expect.objectContaining({
                nivel: 'warn',
                evento: 'permiso',
                resultado: 'denegado',
                motivo: 'rol',
                permiso: 'empleados.gestionar',
                empleado_id: await idDe('MESERO'),
                ip: expect.any(String)
            })
        ]);
    });

    test('pedir desde la PWA algo que es de la caja queda con motivo "aplicacion"', async () => {
        const api = await comoRolEnPedidos('ADMIN');
        vaciar();
        const res = await api.get('/empleados');
        expect(res.body.codigo).toBe('FUERA_DE_LA_APLICACION');
        expect(eventos()[0]).toMatchObject({ evento: 'permiso', resultado: 'denegado', motivo: 'aplicacion' });
    });

    test('en el local todos comparten la IP: el registro distingue el equipo por el comienzo de su id (#303)', async () => {
        const cookie = (await login(USUARIOS.CAJERO)).headers['set-cookie'][0].split(';')[0];
        await request(app)
            .post(`${API}/auth/login`)
            .set('Cookie', cookie)
            .send({ ci: USUARIOS.ADMIN.ci, contrasenia: MALA });
        const [primero, fallo] = eventos();
        expect(primero).not.toHaveProperty('dispositivo'); // al entrar por primera vez todavía no era conocido
        expect(fallo.dispositivo).toMatch(/^[0-9a-f]{8}$/);
        expect(texto()).not.toContain(cookie.split('=')[1]);
    });

    test('un intento de fuerza bruta se reconstruye: los fallos en orden y después el bloqueo', async () => {
        const { maximo } = LIMITES.POR_CI_Y_ORIGEN;
        for (let i = 0; i < maximo + 2; i += 1) await login({ ci: USUARIOS.CAJERO.ci, contrasenia: MALA });

        const lista = eventos();
        expect(lista.map((e) => e.resultado)).toEqual([...Array(maximo).fill('fallido'), 'bloqueado', 'bloqueado']);
        // Todas las líneas se pueden juntar por la IP y por la CI enmascarada
        expect(new Set(lista.map((e) => `${e.ip} ${e.ci}`))).toEqual(new Set([`${IP} ***8LP`]));
    });
});

describe('Datos que nunca aparecen', () => {
    test('ni la contraseña, ni el token, ni la CI completa, ni el nombre: tampoco en la consola', async () => {
        const consola = [];
        for (const metodo of ['log', 'error', 'warn', 'info']) {
            jest.spyOn(console, metodo).mockImplementation((...partes) => consola.push(partes.map(String).join(' ')));
        }
        for (const metodo of ['trace', 'debug', 'error', 'warn', 'info', 'fatal']) {
            jest.spyOn(logger, metodo).mockImplementation((...partes) => consola.push(JSON.stringify(partes)));
        }
        const { ci, contrasenia } = USUARIOS.CAJERO;
        const { body } = await login(USUARIOS.CAJERO);
        await login({ ci, contrasenia: MALA });
        const api = await comoRol('CAJERO');
        await api.post('/asistencias/confirmar').send({ ci, contrasenia: MALA });
        await api.post('/empleados').send({});
        for (let i = 0; i < LIMITES.POR_CI_Y_ORIGEN.maximo; i += 1) await login({ ci, contrasenia: MALA });

        const { nombre } = await Empleado.findOne({ where: { ci } });
        const token = await iniciarSesion('CAJERO');
        const todo = `${texto()}\n${consola.join('\n')}`;
        expect(eventos().map((e) => e.resultado)).toEqual(expect.arrayContaining(['correcto', 'fallido', 'bloqueado']));
        for (const secreto of [ci, contrasenia, MALA, body.token, token, nombre]) {
            expect(todo).not.toContain(secreto);
        }
    });

    test('si alguien escribe la contraseña en el campo de la CI, tampoco se lee', () => {
        expect(enmascararCi('1234567LP')).toBe('***7LP');
        expect(enmascararCi(' 1234567lp ')).toBe('***7LP');
        expect(enmascararCi('abc12')).toBe('***');
        expect(enmascararCi(null)).toBe('***');
    });

    test('un salto de línea en la CI no inventa una línea en el registro', async () => {
        await login({ ci: '1\n{"evento":"x"}\n2', contrasenia: MALA }); // hasta 20 caracteres (#193)
        expect(eventos()).toHaveLength(1);
        expect(eventos()[0].resultado).toBe('fallido');
    });
});

describe('Una semana y se borra (RNF-12)', () => {
    const escribir = (...nombres) => {
        fs.mkdirSync(CARPETA, { recursive: true });
        for (const nombre of nombres) fs.writeFileSync(path.join(CARPETA, nombre), '');
    };
    const alas = (iso) => jest.spyOn(reloj, 'ahora').mockReturnValue(new Date(iso));

    test('guarda 7 días completos además de hoy, y no toca otros archivos', () => {
        alas('2026-12-22T12:00:00-04:00');
        escribir('accesos-2026-12-14.log', 'accesos-2026-12-15.log', 'accesos-2026-12-22.log', 'notas.txt');
        borrarAccesosViejos();
        expect(archivos()).toEqual(['accesos-2026-12-15.log', 'accesos-2026-12-22.log', 'notas.txt']);
    });

    test('el día es el de Bolivia: a las 21:00 todavía es hoy, aunque en UTC ya sea mañana', () => {
        alas('2026-12-22T21:00:00-04:00');
        registrarAcceso('login', 'correcto', { ip: IP, empleadoId: 1 });
        expect(archivos()).toEqual(['accesos-2026-12-22.log']);
        expect(eventos()[0].fecha).toBe('2026-12-22T21:00:00-04:00');
    });

    test('se limpia al arrancar y cada hora, aunque nadie inicie sesión', () => {
        jest.useFakeTimers();
        let temporizador;
        try {
            const hoy = alas('2026-12-22T12:00:00-04:00');
            escribir('accesos-2026-12-14.log', 'accesos-2026-12-15.log');
            temporizador = programarLimpieza();
            expect(archivos()).toEqual(['accesos-2026-12-15.log']);
            hoy.mockReturnValue(new Date('2026-12-23T00:30:00-04:00'));
            jest.advanceTimersByTime(60 * 60 * 1000);
            expect(archivos()).toEqual([]);
        } finally {
            clearInterval(temporizador);
            jest.useRealTimers();
        }
    });

    test('sin carpeta todavía, limpiar no falla', () => {
        const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
        borrarAccesosViejos();
        expect(error).not.toHaveBeenCalled();
    });
});

test('si no se puede escribir el registro, el empleado entra igual', async () => {
    const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
    jest.spyOn(fs, 'appendFileSync').mockImplementation(() => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    });
    expect((await login(USUARIOS.CAJERO)).status).toBe(200);
    expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.objectContaining({ codigo: 'ENOSPC' }) }),
        expect.stringContaining('registro de accesos')
    );
});

test('solo el usuario del servidor puede leer los archivos', () => {
    if (process.platform === 'win32') return; // Windows no tiene estos permisos
    registrarAcceso('login', 'correcto', { ip: IP, empleadoId: 1 });
    expect(fs.statSync(CARPETA).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(CARPETA, archivos()[0])).mode & 0o777).toBe(0o600);
});
