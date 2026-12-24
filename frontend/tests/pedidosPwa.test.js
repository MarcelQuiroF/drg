import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
    accionesDe,
    agruparComandas,
    crearAviso,
    esperaConsulta,
    minutosEspera,
    pantallas,
    pasoDeshacer
} from '../pedidos/logica.js';
import { crearConsulta } from '../pedidos/consulta.js';
import { pedirApi, guardarToken, leerToken } from '../pedidos/api.js';
import { permisosDe } from '../../backend/src/config/permisos.js';
import { PASOS_DE_PREPARACION } from '../../backend/src/config/estadosComanda.js';

test('Pedidos decide qué pantallas abrir con permisos y usa el perfil para la zona asignada', () => {
    for (const [rol, zonas] of [
        ['COCINA', ['COCINA']],
        ['CAFETERIA', ['CAFETERIA']],
        ['ADMIN', ['COCINA', 'CAFETERIA']],
        ['MESERO', []],
        ['CAJERO', []]
    ]) {
        assert.deepEqual(pantallas(permisosDe(rol, 'pedidos'), rol), zonas);
    }
    assert.deepEqual(pantallas(['comandas.ver'], 'COCINA'), []);
    assert.deepEqual(pantallas(['comandas.preparar'], 'ADMIN'), []);
});

test('agrupa por mesa, orden y hora exacta del pedido, conservando pagadas y despachando primero lo más antiguo', () => {
    const temprano = '2026-12-11T15:00:00.000Z';
    const tarde = '2026-12-11T15:00:30.000Z';
    const linea = { mesa: { id: 1, nombre: 'Mesa 1' }, orden_id: 1, pedido_en: temprano, orden_pagada: true };
    const comandas = [
        { ...linea, id: 6, pedido_en: tarde },
        { ...linea, id: 3 },
        { ...linea, id: 5, mesa: { id: 2, nombre: 'Mesa 2' }, orden_id: 2 },
        { ...linea, id: 1 },
        { ...linea, id: 4, orden_id: 3, mesa: null }
    ];
    const tarjetas = agruparComandas(comandas);
    assert.deepEqual(
        tarjetas.map(({ lineas }) => lineas.map(({ id }) => id)),
        [[1, 3], [4], [5], [6]]
    );
    assert.deepEqual(
        tarjetas.map(({ pagada }) => pagada),
        [true, true, true, true]
    );
    assert.equal(comandas[0].id, 6);
    assert.equal(minutosEspera(tarjetas[0].hora, Date.parse(temprano) + 119_999), 1);
    assert.equal(minutosEspera(tarjetas[0].hora, Date.parse(temprano) - 1), 0);
});

test('las acciones usan los contadores y solo los pasos de preparación definidos en la API', () => {
    const linea = { pendiente: 3, preparando: 2, listo: 4, entregado: 1 };
    const acciones = accionesDe(linea);
    assert.deepEqual(
        acciones.map(({ texto, desde, cantidad }) => [texto, desde, cantidad]),
        [
            ['Empezar', 'PENDIENTE', 3],
            ['Listo', 'PREPARANDO', 2],
            ['Listo', 'PENDIENTE', 3]
        ]
    );
    assert.deepEqual(accionesDe({ pendiente: 0, preparando: 0, listo: 1 }), []);
    for (const accion of acciones) {
        const paso = pasoDeshacer(accion, 5000);
        for (const { desde, hacia } of [accion, paso]) {
            assert.ok(PASOS_DE_PREPARACION.some(([origen, destino]) => origen === desde && destino === hacia));
        }
        assert.equal(paso.hacia, accion.hacia === 'LISTO' ? 'PREPARANDO' : 'PENDIENTE');
        const actual = { ...linea, [paso.desde.toLowerCase()]: paso.cantidad };
        assert.equal(accionesDe(actual, paso, 4999).at(-1).texto, 'Deshacer');
        assert.ok(accionesDe(actual, paso, 5000).every(({ texto }) => texto !== 'Deshacer'));
        actual[paso.desde.toLowerCase()]--;
        assert.ok(accionesDe(actual, paso, 4999).every(({ texto }) => texto !== 'Deshacer'));
    }
});

test('el polling espera 4 s en jornada abierta, 15 s cerrada y hasta 30 s sin red', () => {
    assert.equal(esperaConsulta(false, 0), 4000);
    assert.equal(esperaConsulta(true, 0), 15_000);
    for (const cerrado of [true, false]) {
        assert.deepEqual(
            [1, 2, 3, 4, 5].map((fallos) => esperaConsulta(cerrado, fallos)),
            [5000, 10_000, 20_000, 30_000, 30_000]
        );
    }
});

test('reanudar tras cancelar espera la consulta anterior y pausar limpia el temporizador', async ({ mock }) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const solicitudes = [];
    const consulta = crearConsulta(
        (signal) => new Promise((terminar) => solicitudes.push({ signal, terminar })),
        () => 4000
    );
    consulta.reanudar();
    mock.timers.tick(1);
    assert.equal(solicitudes.length, 1);
    consulta.pausar();
    assert.ok(solicitudes[0].signal.aborted);
    consulta.reanudar();
    consulta.reanudar();
    mock.timers.tick(100);
    assert.equal(solicitudes.length, 1);

    solicitudes[0].terminar();
    await Promise.resolve();
    mock.timers.tick(1);
    assert.equal(solicitudes.length, 2);
    assert.equal(solicitudes[1].signal.aborted, false);
    solicitudes[1].terminar();
    await Promise.resolve();
    mock.timers.tick(3999);
    assert.equal(solicitudes.length, 2);
    consulta.pausar();
    mock.timers.tick(15_000);
    assert.equal(solicitudes.length, 2);
});

test('el cliente de Pedidos usa su propio token, revalida las consultas y conserva el motivo del 401', async ({
    mock
}) => {
    const datos = new Map([
        ['token_drg', 'caja'],
        ['usuario_rol', 'CAJERO']
    ]);
    const almacenamiento = {
        getItem: (clave) => datos.get(clave),
        setItem: (clave, valor) => datos.set(clave, valor),
        removeItem: (clave) => datos.delete(clave)
    };
    Object.defineProperty(globalThis, 'localStorage', { value: almacenamiento, configurable: true });
    try {
        guardarToken('pedidos');
        assert.equal(leerToken(), 'pedidos');
        const peticion = mock.method(globalThis, 'fetch', async () =>
            Response.json({ message: 'La sesión venció.' }, { status: 401 })
        );
        await assert.rejects(pedirApi('/comandas?zona=COCINA', { token: leerToken() }), {
            estado: 401,
            message: 'La sesión venció.'
        });
        const [[ruta, opciones]] = peticion.mock.calls.map(({ arguments: args }) => args);
        assert.equal(ruta, '/api/v1/comandas?zona=COCINA');
        assert.equal(opciones.cache, 'no-cache');
        assert.equal(opciones.headers.Authorization, 'Bearer pedidos');
        guardarToken(null);
        assert.deepEqual(
            [...datos],
            [
                ['token_drg', 'caja'],
                ['usuario_rol', 'CAJERO']
            ]
        );
    } finally {
        delete globalThis.localStorage;
    }
});

test('un error de la API trae los contadores de la comanda y la línea rechazada', async ({ mock }) => {
    const comanda = { cantidad: 2, pendiente: 0, preparando: 0, listo: 0, entregado: 2 };
    mock.method(globalThis, 'fetch', async () =>
        Response.json({ message: 'Cambió', codigo: 'COMANDA_CAMBIO', comanda, linea: 1 }, { status: 409 })
    );
    await assert.rejects(pedirApi('/comandas/1/entregar', { datos: { cantidad: 1 } }), {
        estado: 409,
        codigo: 'COMANDA_CAMBIO',
        comanda,
        linea: 1
    });
});

test('un POST colgado vence a los 10 s como fallo de red y se envía una sola vez', async ({ mock }) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const fetch = mock.method(
        globalThis,
        'fetch',
        (_ruta, { signal }) =>
            new Promise((_resolver, rechazar) => {
                signal.addEventListener('abort', () => rechazar(new DOMException('Cancelada', 'AbortError')));
            })
    );
    const solicitud = pedirApi('/comandas/1/preparar', {
        datos: { desde: 'PENDIENTE', hacia: 'LISTO', cantidad: 1 }
    });
    const rechazo = assert.rejects(solicitud, { message: 'Sin conexión', sinConexion: true });
    const [, opciones] = fetch.mock.calls[0].arguments;
    mock.timers.tick(9999);
    assert.equal(opciones.signal.aborted, false);
    mock.timers.tick(1);
    await rechazo;
    assert.equal(opciones.signal.aborted, true);
    assert.equal(opciones.method, 'POST');
    mock.timers.tick(30_000);
    assert.equal(fetch.mock.callCount(), 1);
});

test('el límite cubre la lectura del cuerpo y conserva la cancelación de quien llamó', async ({ mock }) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const fetch = mock.method(globalThis, 'fetch', async (_ruta, { signal }) => ({
        json: () =>
            new Promise((_resolver, rechazar) => {
                if (signal.aborted) rechazar(new DOMException('Cancelada', 'AbortError'));
                else signal.addEventListener('abort', () => rechazar(new DOMException('Cancelada', 'AbortError')));
            })
    }));
    const rechazo = assert.rejects(pedirApi('/jornadas/estado'), { sinConexion: true });
    await Promise.resolve();
    mock.timers.tick(10_000);
    await rechazo;

    const controlador = new AbortController();
    const cancelada = assert.rejects(pedirApi('/jornadas/estado', { signal: controlador.signal }), (error) => {
        assert.equal(error.name, 'AbortError');
        assert.equal(error.sinConexion, undefined);
        return true;
    });
    await Promise.resolve();
    controlador.abort();
    await cancelada;
    assert.equal(fetch.mock.calls[1].arguments[1].signal.aborted, true);
});

test('el aviso temporal vence y su temporizador no borra un aviso posterior', ({ mock }) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    let aviso;
    const mostrar = crearAviso((mensaje) => (aviso = mensaje));
    mostrar('La comanda cambió o ya no existe.', 5000);
    mock.timers.tick(4999);
    assert.equal(aviso, 'La comanda cambió o ya no existe.');
    mock.timers.tick(1);
    assert.equal(aviso, '');

    mostrar('La comanda cambió o ya no existe.', 5000);
    mock.timers.tick(3000);
    mostrar('La comanda cambió o ya no existe.', 5000);
    mock.timers.tick(2000);
    assert.equal(aviso, 'La comanda cambió o ya no existe.');
    mostrar('La sesión venció.');
    mock.timers.tick(5000);
    assert.equal(aviso, 'La sesión venció.');
});

test('el worker actualiza la cáscara desde la red, la recupera sin conexión y deja pasar toda la API', async () => {
    const alcance = 'https://mesa.example/pedidos/';
    const codigo = await readFile(new URL('../pedidos/sw.js', import.meta.url), 'utf8');
    const eventos = new Map();
    const recursos = new Map();
    const eliminadas = [];
    let accesos = 0;
    let activado = false;
    let estadoRed = 0;
    let peticionesRed = 0;
    runInNewContext(codigo, {
        URL,
        Request,
        fetch: async (_peticion, opciones) => {
            peticionesRed++;
            assert.equal(opciones.cache, 'no-cache');
            if (!estadoRed) throw new TypeError('Sin red');
            return new Response(estadoRed === 200 ? 'Versión nueva' : 'Servicio no disponible', { status: estadoRed });
        },
        self: {
            registration: { scope: alcance },
            clients: { claim: async () => {} },
            skipWaiting: async () => (activado = true),
            addEventListener: (tipo, manejar) => eventos.set(tipo, manejar)
        },
        caches: {
            open: async (nombre) => {
                assert.match(nombre, /^drg-pedidos-/);
                accesos++;
                return {
                    addAll: async (peticiones) => peticiones.forEach(({ url }) => recursos.set(url, new Response(url))),
                    match: async (url) => recursos.get(url)?.clone(),
                    put: async (url, respuesta) => recursos.set(url, respuesta)
                };
            },
            keys: async () => ['drg-pedidos-v3', 'drg-pedidos-v1', 'drg-puntos-v1'],
            delete: async (nombre) => eliminadas.push(nombre)
        }
    });
    const ejecutar = (tipo, data) => new Promise((waitUntil) => eventos.get(tipo)({ waitUntil, data }));
    function solicitar(ruta, method = 'GET') {
        let respuesta;
        eventos.get('fetch')({
            request: new Request(new URL(ruta, alcance), { method }),
            respondWith: (promesa) => (respuesta = promesa)
        });
        return respuesta;
    }
    await ejecutar('install');
    const base = new URL('../', import.meta.url);
    const html = await readFile(new URL('pedidos/index.html', base), 'utf8');
    assert.match(html, /<link rel="icon" href="\/puntos\/img\/icono-192\.png">/);
    const manifest = JSON.parse(await readFile(new URL('pedidos/manifest.webmanifest', base), 'utf8'));
    assert.equal(manifest.name, 'Pedidos · Mesa Dragón');
    assert.equal(new URL(manifest.scope, alcance).href, alcance);
    for (const ruta of [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)]
        .map(([, url]) => url)
        .concat(
            manifest.icons.map(({ src }) => src),
            [
                'api.js',
                'consulta.js',
                'logica.js',
                'mesero.js',
                'meseroLogica.js',
                'carrito.js',
                'sonidoListos.js',
                'avisos.js',
                '/js/reservaMesa.js'
            ]
        )) {
        assert.ok(recursos.has(new URL(ruta, alcance).href), ruta);
    }
    for (const url of recursos.keys()) {
        assert.match(url, /^https:\/\/mesa\.example\/(pedidos\/|css\/|js\/(?:utils|reservaMesa)\.js$|puntos\/img\/)/);
        await access(new URL(new URL(url).pathname.slice(1), base));
    }
    const antes = accesos;
    for (const ruta of [
        '/api/v1/comandas?zona=COCINA',
        '/api/v1/jornadas/estado',
        '/api/v1/auth/login',
        '/pedidos/otro.html',
        '/puntos/',
        'https://otro.example/pedidos/'
    ]) {
        assert.equal(solicitar(ruta), undefined);
        assert.equal(solicitar(ruta, 'POST'), undefined);
    }
    assert.equal(solicitar('/pedidos/', 'POST'), undefined);
    assert.equal(accesos, antes);
    assert.equal(peticionesRed, 0);
    assert.equal(await (await solicitar('/pedidos/?origen=inicio')).text(), alcance + 'index.html');
    for (const ruta of ['/pedidos/pedidos.js', '/css/base/variables.css', '/js/utils.js']) {
        estadoRed = 200;
        assert.equal(await (await solicitar(ruta)).text(), 'Versión nueva');
        estadoRed = 503;
        assert.equal((await solicitar(ruta)).status, 503);
        estadoRed = 0;
        assert.equal(await (await solicitar(ruta)).text(), 'Versión nueva');
    }
    assert.equal(activado, false);
    await ejecutar('message', 'ACTUALIZAR');
    assert.equal(activado, true);
    await ejecutar('activate');
    assert.deepEqual(eliminadas, ['drg-pedidos-v1']);
});
