'use strict';

// Respaldos (#75, RF-54, RNF-07, ADR-004). pg_dump y pg_restore son los de verdad, contra la base de pruebas: el
// respaldo se restaura en otra base y se compara el contenido completo. Solo se simulan gpg y el programa que
// sube la copia, para que la prueba no dependa de lo instalado en cada PC.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('pg');
const { comoRol, USUARIOS } = require('../soporte/api');
const { sequelize, Cliente } = require('../../src/models');
const { validarEntorno } = require('../../src/config/env');
const logger = require('../../src/config/logger');
const programas = require('../../src/utils/programas');
const reloj = require('../../src/utils/reloj');
const respaldoService = require('../../src/services/respaldoService');
const { restaurar } = require('../../scripts/restaurarRespaldo');

const URL_PRUEBAS = process.env.DATABASE_URL_TEST;
const BASE_RESTAURADA = `${programas.nombreDeLaBase(URL_PRUEBAS)}_restaurada_test`;
const VARIABLES = ['FOTOS_DIR', 'RESPALDOS_DIR', 'RESPALDO_SUBIR', 'RESPALDO_LLAVE_GPG', 'PG_BIN_DIR'];
const deAntes = Object.fromEntries(VARIABLES.map((v) => [v, process.env[v]]));

let carpeta;
let admin;

// Se restauran solo estos: jest.restoreAllMocks() también devolvería la voz a la consola (antesDeCadaArchivo.js)
const espias = [];
function espiar(objeto, metodo) {
    espias.push(jest.spyOn(objeto, metodo));
    return espias.at(-1);
}
const dejarDeEspiar = () => espias.splice(0).forEach((espia) => espia.mockRestore());

const urlDe = (base) => {
    const url = new URL(URL_PRUEBAS);
    url.pathname = `/${base}`;
    return url.toString();
};

async function conCliente(base, tarea) {
    const cliente = new Client({ connectionString: urlDe(base) });
    await cliente.connect();
    try {
        return await tarea(cliente);
    } finally {
        await cliente.end();
    }
}

const borrarRestaurada = () =>
    conCliente('postgres', (c) => c.query(`DROP DATABASE IF EXISTS "${BASE_RESTAURADA}" WITH (FORCE)`));
const crearVacia = async () => {
    await borrarRestaurada();
    await conCliente('postgres', (c) => c.query(`CREATE DATABASE "${BASE_RESTAURADA}"`));
};

// Todas las filas de todas las tablas, en texto, y el valor de cada secuencia
const contenido = (base) =>
    conCliente(base, async (c) => {
        const { rows: tablas } = await c.query(
            `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`
        );
        const todo = {};
        for (const { t } of tablas) {
            todo[t] = (await c.query(`SELECT x::text AS fila FROM "${t}" x ORDER BY 1`)).rows.map((r) => r.fila);
        }
        const { rows: secuencias } = await c.query(
            `SELECT sequencename, last_value::text FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`
        );
        return { todo, secuencias };
    });

const archivos = () => fs.readdirSync(carpeta).sort();
const rutaDelUltimo = () => path.join(carpeta, respaldoService.estado().ultimo.archivo);

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

beforeEach(() => {
    for (const variable of VARIABLES) if (variable !== 'PG_BIN_DIR') delete process.env[variable];
    carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'drg-respaldos-'));
    process.env.RESPALDOS_DIR = carpeta;
    process.env.FOTOS_DIR = path.join(carpeta, 'originales');
});

afterEach(() => {
    dejarDeEspiar();
    for (const variable of VARIABLES) {
        if (deAntes[variable] === undefined) delete process.env[variable];
        else process.env[variable] = deAntes[variable];
    }
    fs.rmSync(carpeta, { recursive: true, force: true });
});

afterAll(borrarRestaurada);
const foto = 'e7cc1000-1234-4123-9876-000000001234.webp';
function prepararFoto() {
    fs.mkdirSync(process.env.FOTOS_DIR);
    fs.writeFileSync(path.join(process.env.FOTOS_DIR, foto), 'original');
}
test('respalda y restaura fotos locales y descifradas sin sobrescribir (#463)', async () => {
    prepararFoto();
    await respaldoService.crear('MANUAL');
    const fotos = path.join(carpeta, 'fotos');
    expect(fs.readFileSync(path.join(fotos, foto), 'utf8')).toBe('original');
    const otra = foto.replace('webp', 'jpg');
    const local = foto.replace('webp', 'png');
    fs.writeFileSync(path.join(fotos, local), 'local');
    fs.writeFileSync(path.join(fotos, 'foto-' + otra), 'otra');
    fs.writeFileSync(path.join(process.env.FOTOS_DIR, foto), 'existente');
    await crearVacia();
    const resultado = await restaurar(rutaDelUltimo(), BASE_RESTAURADA, URL_PRUEBAS);
    expect(resultado.fotos).toBe(2);
    expect(fs.readFileSync(path.join(process.env.FOTOS_DIR, local), 'utf8')).toBe('local');
    expect(fs.readFileSync(path.join(process.env.FOTOS_DIR, otra), 'utf8')).toBe('otra');
    expect(fs.readFileSync(path.join(process.env.FOTOS_DIR, foto), 'utf8')).toBe('existente');
});
test('un error al copiar fotos conserva el dump y se registra (#463)', async () => {
    prepararFoto();
    fs.writeFileSync(path.join(carpeta, 'fotos'), 'ocupado');
    await expect(respaldoService.crear('MANUAL')).rejects.toThrow();
    expect(fs.existsSync(rutaDelUltimo())).toBe(true);
    expect(respaldoService.estado().ultimo_error).toBeTruthy();
});

describe('Restaurar (RNF-07)', () => {
    test('la base restaurada tiene exactamente lo mismo y se puede seguir usando', async () => {
        await Cliente.create({ nombre: 'Ñandú "O\'Higgins"; DROP', telefono: '71234567' });
        await admin.post('/respaldos').expect(201);
        // Lo de después del respaldo no tiene que aparecer
        const antes = await contenido(programas.nombreDeLaBase(URL_PRUEBAS));
        await Cliente.create({ nombre: 'Llegó después', telefono: '71234568' });

        await crearVacia();
        const { comparado, filas } = await restaurar(rutaDelUltimo(), BASE_RESTAURADA, URL_PRUEBAS);

        expect(comparado).toBe(true);
        expect(filas.empleado).toBe(5);
        expect(await contenido(BASE_RESTAURADA)).toEqual(antes);
        // Las restricciones y las secuencias también volvieron
        await conCliente(BASE_RESTAURADA, async (c) => {
            const insertar = (telefono) =>
                c.query(
                    `INSERT INTO cliente (nombre, telefono, "createdAt", "updatedAt") VALUES ('Nuevo', $1, now(), now())`,
                    [telefono]
                );
            await insertar('71234569');
            await expect(insertar('71234567')).rejects.toMatchObject({ constraint: 'cliente_telefono_unico' });
        });
    });

    test('no toca una base que ya tiene tablas, y dice cómo crear la que falta', async () => {
        await admin.post('/respaldos').expect(201);
        const enUso = programas.nombreDeLaBase(URL_PRUEBAS);
        const antes = await contenido(enUso);
        await expect(restaurar(rutaDelUltimo(), enUso, URL_PRUEBAS)).rejects.toThrow(/no está vacía/);
        expect(await contenido(enUso)).toEqual(antes);

        await borrarRestaurada();
        await expect(restaurar(rutaDelUltimo(), BASE_RESTAURADA, URL_PRUEBAS)).rejects.toThrow(/createdb -O/);
        await expect(restaurar(`${rutaDelUltimo()}.gpg`, BASE_RESTAURADA, URL_PRUEBAS)).rejects.toThrow(/cifrado/);
    });

    test('un archivo dañado falla y deja la base vacía; si faltan filas, lo dice', async () => {
        await admin.post('/respaldos').expect(201);
        const bueno = rutaDelUltimo();
        const danado = path.join(carpeta, 'danado.dump');
        const bytes = fs.readFileSync(bueno);
        fs.writeFileSync(danado, bytes.subarray(0, Math.floor(bytes.length * 0.9)));
        await crearVacia();
        await expect(restaurar(danado, BASE_RESTAURADA, URL_PRUEBAS)).rejects.toThrow(/pg_restore/);
        expect((await contenido(BASE_RESTAURADA)).todo).toEqual({});

        const datos = bueno.replace(/\.dump$/, '.json');
        const json = JSON.parse(fs.readFileSync(datos, 'utf8'));
        json.filas.empleado += 1;
        fs.writeFileSync(datos, JSON.stringify(json));
        await expect(restaurar(bueno, BASE_RESTAURADA, URL_PRUEBAS)).rejects.toThrow(/empleado: 6 → 5/);
    });
});

describe('Crear un respaldo (RF-54)', () => {
    test('a mano: 201 con el estado, y el archivo solo lo lee su dueño', async () => {
        const res = await admin.post('/respaldos').expect(201);
        expect(res.body).toMatchObject({
            configurado: true,
            atrasado: false,
            guardados: 1,
            copia_externa_configurada: false,
            ultima_copia_externa: null,
            ultimo_error: null,
            ultimo: { origen: 'MANUAL', copia_externa: { estado: 'SIN_CONFIGURAR' } }
        });
        expect(res.body.ultimo.archivo).toMatch(/^drg-\d{8}-\d{6}\.dump$/);
        expect(archivos()).toHaveLength(2);
        expect((await admin.get('/respaldos').expect(200)).body).toEqual(res.body);
        // Windows no tiene permisos de este tipo
        if (process.platform !== 'win32') expect(fs.statSync(rutaDelUltimo()).mode & 0o777).toBe(0o600);
    });

    test('dos a la vez: uno se hace y el otro responde 409', async () => {
        const respuestas = await Promise.all([admin.post('/respaldos'), admin.post('/respaldos')]);
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
        expect(respuestas.find((r) => r.status === 409).body.codigo).toBe('RESPALDO_EN_CURSO');
        expect(respaldoService.estado()).toMatchObject({ guardados: 1, ultimo_error: null });
        // El candado se soltó
        await admin.post('/respaldos').expect(201);
        expect(respaldoService.estado().guardados).toBe(2);
    });

    test('si falla: 500, queda anotado, los anteriores siguen y el siguiente bueno borra el error', async () => {
        await admin.post('/respaldos').expect(201);
        process.env.PG_BIN_DIR = path.join(carpeta, 'no-existe');
        const registro = jest.spyOn(logger, 'error');
        const res = await admin.post('/respaldos').expect(500);
        const llamadas = registro.mock.calls;
        registro.mockRestore();
        expect(llamadas.some(([datos]) => datos.error.cause?.mensaje === 'No se encontró el programa pg_dump.')).toBe(
            true
        );
        expect(res.body.message).toBe('Error interno del servidor.');
        const { body } = await admin.get('/respaldos').expect(200);
        expect(body).toMatchObject({ guardados: 1, ultimo_error: { origen: 'MANUAL' } });
        expect(archivos().filter((a) => a.endsWith('.parcial'))).toEqual([]);

        delete process.env.PG_BIN_DIR;
        if (deAntes.PG_BIN_DIR) process.env.PG_BIN_DIR = deAntes.PG_BIN_DIR;
        expect((await admin.post('/respaldos').expect(201)).body.ultimo_error).toBeNull();
    });

    test('la contraseña de la base no va en los argumentos ni en los mensajes', async () => {
        const correr = espiar(programas, 'correr');
        await admin.post('/respaldos').expect(201);
        const clave = decodeURIComponent(new URL(URL_PRUEBAS).password);
        expect(correr).toHaveBeenCalledTimes(2);
        for (const [, argumentos, opciones] of correr.mock.calls) {
            expect(argumentos.join(' ')).not.toContain(`:${clave}@`);
            expect(opciones.env.PGPASSWORD).toBe(clave);
        }
    });

    test('sin configurar: el panel lo dice, a mano responde 409 y cerrar el día no hace nada', async () => {
        delete process.env.RESPALDOS_DIR;
        expect((await admin.get('/respaldos').expect(200)).body).toEqual({ configurado: false });
        expect((await admin.post('/respaldos').expect(409)).body.codigo).toBe('RESPALDOS_SIN_CONFIGURAR');
        const correr = espiar(programas, 'correr');
        respaldoService.respaldarAlCerrar();
        expect(correr).not.toHaveBeenCalled();
    });

    test('más de un día sin respaldo: atrasado', async () => {
        expect(respaldoService.estado()).toMatchObject({ ultimo: null, atrasado: true, guardados: 0 });
        await admin.post('/respaldos').expect(201);
        const ahora = Date.now();
        const horas = (n) => espiar(reloj, 'ahora').mockReturnValue(new Date(ahora + n * 60 * 60 * 1000));
        horas(25);
        expect(respaldoService.estado().atrasado).toBe(false);
        horas(27);
        expect(respaldoService.estado().atrasado).toBe(true);
    });

    test('un programa colgado se detiene', async () => {
        const correr = programas.correr(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { limiteMs: 200 });
        await expect(correr).rejects.toThrow(/tardó demasiado/);
    });
});

describe('Al cerrar el día (ADR-004)', () => {
    const cerrar = async () => {
        const cajero = await comoRol('CAJERO');
        return cajero.post('/jornadas/actual/cerrar').send({ ...USUARIOS.CAJERO, monto_contado: 0 });
    };
    const esperarRespaldo = async (listo) => {
        for (let i = 0; i < 100 && !listo(); i++) await new Promise((r) => setTimeout(r, 100));
        expect(listo()).toBe(true);
    };
    const reabrirEnLaBase = () =>
        sequelize.query('UPDATE jornada SET cerrada_por = NULL, cerrada_en = NULL, resumen = NULL');

    test('se respalda solo, con el cierre adentro', async () => {
        await cerrar().then((res) => expect(res.status).toBe(200));
        await esperarRespaldo(() => respaldoService.estado().ultimo?.copia_externa?.estado === 'SIN_CONFIGURAR');
        expect(respaldoService.estado().ultimo.origen).toBe('CIERRE');
        await crearVacia();
        await restaurar(rutaDelUltimo(), BASE_RESTAURADA, URL_PRUEBAS);
        const { rows } = await conCliente(BASE_RESTAURADA, (c) => c.query('SELECT cerrada_en FROM jornada'));
        expect(rows[0].cerrada_en).not.toBeNull();
        await reabrirEnLaBase();
    });

    test('si el respaldo falla, el día se cierra igual', async () => {
        const buena = process.env.PG_BIN_DIR;
        process.env.PG_BIN_DIR = path.join(carpeta, 'no-existe');
        await cerrar().then((res) => expect(res.status).toBe(200));
        await esperarRespaldo(() => respaldoService.estado().ultimo_error !== null);
        if (buena === undefined) delete process.env.PG_BIN_DIR;
        await reabrirEnLaBase();
    });
});

describe('Copia fuera del servidor', () => {
    const real = programas.correr;
    // gpg "cifra" copiando y el programa de subida guarda lo que recibió
    function simular({ falla } = {}) {
        const subidos = [];
        espiar(programas, 'correr').mockImplementation(async (programa, argumentos, opciones) => {
            if (programa === 'gpg') {
                const salida = argumentos[argumentos.indexOf('--output') + 1];
                fs.copyFileSync(argumentos.at(-1), salida);
            } else if (programa === process.env.RESPALDO_SUBIR) {
                if (falla === true || (falla === 'foto' && argumentos[0].endsWith('.webp.gpg')))
                    throw new Error('subir.sh falló: sin red');
                subidos.push(path.basename(argumentos[0]));
            } else {
                await real(programa, argumentos, opciones);
            }
        });
        return subidos;
    }

    beforeEach(() => {
        process.env.RESPALDO_SUBIR = path.join(carpeta, 'subir.sh');
        process.env.RESPALDO_LLAVE_GPG = 'drg-respaldos';
    });

    test('reintenta solo fotos pendientes y cifra con prefijo (#463)', async () => {
        prepararFoto();
        simular({ falla: 'foto' });
        expect((await respaldoService.crear('MANUAL')).ultimo.copia_externa.estado).toBe('FALLO');
        dejarDeEspiar();
        const subidos = simular();
        await respaldoService.crear('MANUAL');
        await respaldoService.crear('MANUAL');
        expect(subidos.filter((n) => n.startsWith('foto-'))).toEqual(['foto-' + foto + '.gpg']);
    });
    test('sube solo el archivo cifrado y no lo deja en el servidor', async () => {
        const subidos = simular();
        const { body } = await admin.post('/respaldos').expect(201);
        expect(subidos).toEqual([`${body.ultimo.archivo}.gpg`]);
        expect(body.ultimo.copia_externa).toEqual({ estado: 'SUBIDA' });
        expect(body.ultima_copia_externa).toBe(body.ultimo.fecha);
        expect(archivos().filter((a) => a.endsWith('.gpg'))).toEqual([]);
    });

    test('si no se puede subir, el respaldo local queda y se avisa', async () => {
        simular();
        const primero = (await admin.post('/respaldos').expect(201)).body.ultimo.fecha;
        dejarDeEspiar();
        simular({ falla: true });
        const { body } = await admin.post('/respaldos').expect(201);
        expect(body).toMatchObject({
            guardados: 2,
            ultimo: { copia_externa: { estado: 'FALLO', error: 'subir.sh falló: sin red' } },
            // La fecha de la última que sí salió
            ultima_copia_externa: primero
        });
        expect(archivos().filter((a) => a.endsWith('.gpg'))).toEqual([]);
    });
});

describe('Cuáles se conservan (⚠ 14 días y 12 meses, valores de prueba)', () => {
    const UN_DIA = 24 * 60 * 60 * 1000;
    const nombre = (instante, hora = '041500') =>
        `drg-${new Date(instante).toISOString().slice(0, 10).replace(/-/g, '')}-${hora}.dump`;
    const quedan = (nombres) => {
        const borrados = new Set(respaldoService.elegirParaBorrar(nombres));
        return nombres.filter((n) => !borrados.has(n));
    };

    test('dos años de respaldos diarios: 14 días y el primero de 12 meses', () => {
        const nombres = Array.from({ length: 730 }, (_, i) => nombre(Date.UTC(2025, 0, 1) + i * UN_DIA));
        const resultado = quedan(nombres);
        expect(resultado.slice(-14)).toEqual(nombres.slice(-14));
        expect(resultado.slice(0, -14)).toEqual(Array.from({ length: 12 }, (_, m) => nombre(Date.UTC(2026, m, 1))));
    });

    test('borrar cada día da lo mismo que borrar una vez al final', () => {
        const nombres = Array.from({ length: 500 }, (_, i) => nombre(Date.UTC(2025, 0, 10) + i * UN_DIA));
        expect(nombres.reduce((lista, n) => quedan([...lista, n]), [])).toEqual(quedan(nombres));
    });

    test('los de un mismo día quedan todos, y un hueco largo no borra los anteriores', () => {
        const viejos = Array.from({ length: 13 }, (_, i) => nombre(Date.UTC(2026, 0, 2) + i * UN_DIA));
        const nuevos = ['041500', '120000', '230500'].map((hora) => nombre(Date.UTC(2026, 10, 3), hora));
        expect(quedan([...viejos, ...nuevos])).toEqual([...viejos, ...nuevos]);
    });

    test('al respaldar se borran los viejos con su .json, y no se toca otro archivo', async () => {
        for (let i = 0; i < 20; i++) {
            const viejo = nombre(Date.UTC(2026, 0, 5) + i * UN_DIA);
            fs.writeFileSync(path.join(carpeta, viejo), '');
            fs.writeFileSync(path.join(carpeta, viejo.replace('.dump', '.json')), '{}');
        }
        fs.writeFileSync(path.join(carpeta, 'notas.txt'), 'no es un respaldo');
        fs.writeFileSync(path.join(carpeta, 'drg-20260101-041500.dump.parcial'), 'quedó a medias');
        await admin.post('/respaldos').expect(201);
        // 13 días de los viejos + hoy + el primero de enero
        expect(archivos().filter((a) => a.endsWith('.dump'))).toHaveLength(15);
        expect(archivos().filter((a) => a.endsWith('.json'))).toHaveLength(15);
        expect(archivos()).toContain('notas.txt');
        expect(archivos()).not.toContain('drg-20260101-041500.dump.parcial');
    });
});

describe('Configuración', () => {
    test('usa los programas de la misma versión que el servidor, si están instalados', () => {
        const existe = espiar(fs, 'existsSync').mockReturnValue(true);
        expect(programas.programaDePostgres('pg_restore', 16)).toMatch(/[\\/]16[\\/]bin[\\/]pg_restore(\.exe)?$/);
        existe.mockReturnValue(false);
        expect(programas.programaDePostgres('pg_restore', 16)).toBe('pg_restore');
    });

    const conEntorno = () => {
        const { DATABASE_URL: url, JWT_SECRET: secreto } = process.env;
        process.env.DATABASE_URL = URL_PRUEBAS;
        process.env.JWT_SECRET = 'x'.repeat(32);
        try {
            validarEntorno();
        } finally {
            if (url === undefined) delete process.env.DATABASE_URL;
            else process.env.DATABASE_URL = url;
            process.env.JWT_SECRET = secreto;
        }
    };

    test('el servidor no arranca con una ruta relativa ni con una copia sin cifrar', () => {
        expect(conEntorno).not.toThrow();
        process.env.RESPALDO_SUBIR = path.join(carpeta, 'subir.sh');
        expect(conEntorno).toThrow(/RESPALDO_LLAVE_GPG/);
        delete process.env.RESPALDO_SUBIR;
        process.env.FOTOS_DIR = 'fotos';
        expect(conEntorno).toThrow(/FOTOS_DIR.*ruta completa/);
        delete process.env.FOTOS_DIR;
        process.env.RESPALDOS_DIR = 'respaldos';
        expect(conEntorno).toThrow(/ruta completa/);
    });
});
