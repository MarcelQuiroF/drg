import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import telefonoServidor from '../../backend/src/utils/telefono.js';
import { armarVista, consultarPuntos, esCelularBoliviano, normalizarTelefono } from '../puntos/logica.js';

test('normaliza y valida los celulares igual que el backend', () => {
    const casos = [
        ['+591 (7123).4567', '71234567', true],
        ['00591 6123-4567', '61234567', true],
        [59171234567, '71234567', true],
        ['+54 71234567', '5471234567', false],
        ['51234567', '51234567', false],
        ['7123456', '7123456', false],
        ['71234a67', '71234a67', false],
        ['712345678', '712345678', false],
        ['  ', null, false],
        [null, null, false]
    ];

    for (const [entrada, esperado, valido] of casos) {
        const telefono = normalizarTelefono(entrada);
        assert.equal(telefono, esperado);
        assert.equal(telefono, telefonoServidor.normalizarTelefono(entrada));
        assert.equal(esCelularBoliviano(telefono), valido);
        assert.equal(esCelularBoliviano(telefono), telefonoServidor.esCelularBoliviano(telefono));
    }
});

test('arma la vista del saldo y de los errores de consulta', () => {
    assert.deepEqual(armarVista({ estado: 200, puntos: 0 }), { puntos: 0 });
    assert.deepEqual(armarVista({ estado: 200, puntos: 25 }), { puntos: 25 });
    assert.deepEqual(armarVista({ estado: 400 }), { mensaje: 'Revisa tu número de celular', invalido: true });
    assert.deepEqual(armarVista({ estado: 429, reintentar: '73' }), {
        mensaje: 'Demasiadas consultas, intenta en un minuto',
        espera: 73
    });
    assert.equal(armarVista({ estado: 429, reintentar: '0' }).espera, 0);
    assert.equal(armarVista({ estado: 429 }).espera, 60);
    assert.deepEqual(armarVista({ sinConexion: true }), { mensaje: 'Para ver tu saldo necesitas internet' });
    assert.deepEqual(armarVista({ estado: 503 }), { mensaje: 'Servicio no disponible' });
    assert.deepEqual(armarVista({ estado: 200, puntos: '25' }), { mensaje: 'Servicio no disponible' });
});

const ubicacion = new URL('../puntos/', import.meta.url);
const alcance = 'https://mesa.example/puntos/';
const codigoWorker = await readFile(new URL('sw.js', ubicacion), 'utf8');

test('la consulta distingue un fallo de fetch de una respuesta inválida o de error', async () => {
    const telefono = '71234567';
    const sinRed = async () => {
        throw new TypeError('Failed to fetch');
    };
    assert.deepEqual(await consultarPuntos(telefono, sinRed), { mensaje: 'Para ver tu saldo necesitas internet' });

    for (const respuesta of [new Response('error', { status: 503 }), new Response('JSON inválido')]) {
        assert.deepEqual(await consultarPuntos(telefono, async () => respuesta), {
            mensaje: 'Servicio no disponible'
        });
    }
    assert.deepEqual(await consultarPuntos(telefono, async () => Response.json({ puntos: 0 })), { puntos: 0 });
});

function cargarWorker(
    solicitarRed = async () => {
        throw new TypeError('Failed to fetch');
    }
) {
    const eventos = new Map();
    const precarga = new Map();
    const eliminadas = [];
    let nombreCache;
    let accesosCache = 0;
    runInNewContext(codigoWorker, {
        URL,
        Request,
        self: {
            registration: { scope: alcance },
            addEventListener: (tipo, manejar) => eventos.set(tipo, manejar)
        },
        caches: {
            async open(nombre) {
                nombreCache = nombre;
                accesosCache++;
                return {
                    addAll: async (recursos) => {
                        for (const recurso of recursos) precarga.set(recurso.url, new Response(recurso.url));
                    },
                    match: async (url) => precarga.get(url)?.clone(),
                    put: async (url, respuesta) => precarga.set(url, respuesta)
                };
            },
            keys: async () => [nombreCache, 'drg-puntos-v0', 'otra-app'],
            delete: async (clave) => eliminadas.push(clave)
        },
        fetch: solicitarRed
    });

    function ejecutar(tipo) {
        return new Promise((resolve) => eventos.get(tipo)({ waitUntil: resolve }));
    }

    function solicitar(url, method = 'GET') {
        let respuesta;
        eventos.get('fetch')({
            request: new Request(url, { method }),
            respondWith: (promesa) => (respuesta = promesa)
        });
        return respuesta;
    }

    return { ejecutar, solicitar, precarga, eliminadas, contarAccesos: () => accesosCache };
}

test('el worker precarga solo archivos locales existentes y sirve la entrada sin conexión', async () => {
    const worker = cargarWorker();
    await worker.ejecutar('install');

    for (const url of worker.precarga.keys()) {
        assert.ok(url.startsWith(alcance));
        await access(new URL(url.slice(alcance.length), ubicacion));
    }

    assert.equal(await (await worker.solicitar(alcance)).text(), alcance + 'index.html');
    assert.equal(await (await worker.solicitar(alcance + '?origen=inicio')).text(), alcance + 'index.html');
    assert.equal(await (await worker.solicitar(alcance + 'puntos.js')).text(), alcance + 'puntos.js');
    await worker.ejecutar('activate');
    assert.deepEqual(worker.eliminadas, ['drg-puntos-v0']);
});

test('el worker sirve la versión nueva desde la red y la conserva para cuando se pierde la conexión', async () => {
    let estadoRed = 200;
    const recurso = alcance + 'estilos.css';
    const worker = cargarWorker(async (peticion, opciones) => {
        assert.equal(peticion.url, recurso);
        assert.equal(opciones.cache, 'no-cache');
        if (estadoRed === 0) throw new TypeError('Failed to fetch');
        return new Response('Estilos nuevos', { status: estadoRed });
    });
    await worker.ejecutar('install');

    assert.equal(await (await worker.solicitar(recurso)).text(), 'Estilos nuevos');
    estadoRed = 503;
    assert.equal((await worker.solicitar(recurso)).status, 503);
    estadoRed = 0;
    assert.equal(await (await worker.solicitar(recurso)).text(), 'Estilos nuevos');
});

test('el worker deja pasar API, POST y recursos fuera de la cáscara', () => {
    const worker = cargarWorker();
    const api = new URL('/api/v1/publico/puntos', alcance);
    assert.equal(worker.solicitar(api), undefined);
    assert.equal(worker.solicitar(api, 'POST'), undefined);
    assert.equal(worker.solicitar(alcance, 'POST'), undefined);
    assert.equal(worker.solicitar(new URL('/puntos-otra/index.html', alcance)), undefined);
    assert.equal(worker.solicitar('https://otra.example/puntos/index.html'), undefined);
    assert.equal(worker.solicitar(alcance + 'otro.html'), undefined);
    assert.equal(worker.contarAccesos(), 0);
});
