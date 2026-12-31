// El menú de la caja sigue marcando «Mesas» con la orden de una mesa abierta (#472).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initMesas } from '../js/modules/mesas.js';

// Lo mínimo del DOM que usan las tarjetas de mesas y activarMenu
function elemento(id = '') {
    const clases = new Set();
    const oyentes = {};
    const hijos = [];
    return {
        id,
        hijos,
        value: '',
        dataset: {},
        classList: {
            add: (c) => clases.add(c),
            remove: (c) => clases.delete(c),
            contains: (c) => clases.has(c)
        },
        setAttribute: () => {},
        addEventListener: (tipo, fn) => (oyentes[tipo] = fn),
        disparar: (tipo) => oyentes[tipo]?.(),
        append: (...nuevos) => hijos.push(...nuevos),
        replaceChildren: (...nuevos) => {
            hijos.splice(0, hijos.length, ...nuevos);
        },
        contains: () => false,
        closest: () => null
    };
}

test('al abrir la orden de una mesa, «Mesas» queda marcada en el menú (#472)', async (t) => {
    // Las opciones salen de la página real: una que ya no exista tampoco existe aquí
    const html = readFileSync(new URL('../html/index.html', import.meta.url), 'utf8');
    const opciones = new Map(
        [...html.matchAll(/class="menu-link[^"]*" id="(menu-[\w-]+)"/g)].map(([, id]) => {
            const [opcion, item] = [elemento(id), elemento()];
            opcion.closest = () => item;
            return [id, opcion];
        })
    );
    const lista = elemento();
    lista.dataset.columna = 'disponibles';
    lista.parentElement = { querySelector: () => elemento() };
    const columnas = elemento();
    columnas.querySelectorAll = () => [lista];
    const piso = elemento();
    piso.value = '1';
    const porId = {
        'mesas-columnas': columnas,
        'mesas-aviso': elemento(),
        'buscar-mesa': elemento(),
        ...Object.fromEntries(opciones)
    };

    globalThis.document = {
        getElementById: (id) => porId[id] ?? null,
        querySelector: (selector) => (selector === '.dropDownPiso' ? piso : null),
        querySelectorAll: () => [...opciones.values()],
        createElement: () => elemento(),
        addEventListener: () => {},
        removeEventListener: () => {}
    };
    globalThis.Option = function () {};
    globalThis.window = { dispatchEvent: () => {} };
    globalThis.localStorage = { getItem: () => 'token' };
    globalThis.sessionStorage = { setItem: () => {}, getItem: () => null };
    t.mock.timers.enable({ apis: ['setInterval'] });
    t.mock.method(globalThis, 'fetch', async (url) => {
        if (String(url).includes('/pisos')) return Response.json([{ id: 1, numero: 1, nombre: 'Planta baja' }]);
        if (String(url).includes('/mesas?')) return Response.json([{ id: 7, numero: 3, estado: true }]);
        // Lo que pide la pantalla de la orden no llega nunca: aquí solo importa el menú
        return new Promise(() => {});
    });

    initMesas();
    for (let i = 0; i < 100 && lista.hijos.length === 0; i++) await new Promise((resolve) => setImmediate(resolve));
    lista.hijos[0].disparar('click');

    assert.equal(opciones.get('menu-mesas').classList.contains('active'), true);
});
