import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { cerrarSesion } from '../js/api.js';

// "Salir" (#191): avisa al servidor, borra la sesión del navegador y vuelve al login pase lo que pase.
let datos;

beforeEach(() => {
    datos = new Map([
        ['token_drg', 'token-de-la-caja'],
        ['usuario_rol', 'CAJERO'],
        ['drg_pedidos_token', 'pedidos']
    ]);
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: (clave) => datos.get(clave) ?? null,
            removeItem: (clave) => datos.delete(clave)
        },
        configurable: true
    });
    globalThis.window = { location: { href: '/html/index.html' } };
});

afterEach(() => {
    delete globalThis.localStorage;
    delete globalThis.window;
});

const comprobarSalida = () => {
    // La sesión de la PWA del mismo navegador no se toca
    assert.deepEqual([...datos.keys()], ['drg_pedidos_token']);
    assert.equal(globalThis.window.location.href, '/html/login.html');
};

test('Salir cierra la sesión en el servidor con su token', async ({ mock }) => {
    const fetch = mock.method(globalThis, 'fetch', async () => Response.json({ message: 'Sesión cerrada.' }));
    await cerrarSesion();
    assert.equal(fetch.mock.callCount(), 1);
    const [ruta, opciones] = fetch.mock.calls[0].arguments;
    assert.equal(ruta, '/api/v1/auth/logout');
    assert.equal(opciones.method, 'POST');
    assert.equal(opciones.headers.Authorization, 'Bearer token-de-la-caja');
    comprobarSalida();
});

test('sin conexión, o si el servidor dice que ya estaba cerrada, sale igual', async ({ mock }) => {
    const fetch = mock.method(globalThis, 'fetch', async () => {
        throw new TypeError('Failed to fetch');
    });
    await cerrarSesion();
    comprobarSalida();

    datos.set('token_drg', 'viejo');
    fetch.mock.mockImplementation(async () => Response.json({}, { status: 401 }));
    await cerrarSesion();
    comprobarSalida();
});

test('sin sesión guardada no llama al servidor', async ({ mock }) => {
    datos.delete('token_drg');
    const fetch = mock.method(globalThis, 'fetch', async () => Response.json({}));
    await cerrarSesion();
    assert.equal(fetch.mock.callCount(), 0);
    comprobarSalida();
});
