// Cambiar rápido de sección (#580): en #cuerpo queda la última pantalla pedida, y si no se pudo cargar, un aviso. Cada
// petición de HTML queda retenida hasta que la prueba la suelta, para elegir el orden en que llegan.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const { cargarHTML } = await import('../js/utils.js');
const { cargarProductosPage } = await import('../js/modules/productos.js');

let retenidas; // ruta → { responder, cortar }
globalThis.fetch = (ruta) => {
    if (!ruta.endsWith('.html')) return Promise.resolve(new Response('[]'));
    return new Promise((resolve, reject) => {
        retenidas[ruta.split('/').pop()] = {
            responder: async (status = 200) => {
                resolve(new Response(`<p>${ruta}</p>`, { status }));
                await asentar();
            },
            cortar: async () => {
                reject(new TypeError('Failed to fetch'));
                await asentar();
            }
        };
    });
};

let pintado; // lo último que se escribió en #cuerpo
let iniciadas; // las pantallas que llegaron a inicializarse
const abrir = (nombre) => cargarHTML(`../html/${nombre}.html`, () => iniciadas.push(nombre));
const texto = () =>
    porId('cuerpo')
        .hijos.map((hijo) => hijo.textContent)
        .join('');

beforeEach(() => {
    limpiarPantalla();
    retenidas = {};
    iniciadas = [];
    pintado = '';
    Object.defineProperty(porId('cuerpo'), 'innerHTML', {
        set(html) {
            pintado = html;
            this.hijos = [];
        }
    });
});

test('la sección anterior responde tarde: queda la última y solo ella se inicializa', async () => {
    abrir('mesas');
    abrir('ordenes');
    await retenidas['ordenes.html'].responder();
    await retenidas['mesas.html'].responder();

    assert.match(pintado, /ordenes\.html/);
    assert.equal(globalThis.document.body.dataset.vista, 'ordenes');
    assert.deepEqual(iniciadas, ['ordenes']);
});

test('la pantalla de la orden responde tarde: no pisa la sección pedida después', async () => {
    cargarProductosPage(1);
    abrir('ordenes');
    await retenidas['ordenes.html'].responder();
    await retenidas['productos.html'].responder();

    assert.match(pintado, /ordenes\.html/);
    assert.equal(globalThis.document.body.dataset.vista, 'ordenes');
});

test('una sección responde tarde: no pisa la pantalla de la orden pedida después', async () => {
    abrir('asistencia');
    cargarProductosPage(1);
    await retenidas['productos.html'].responder();
    await retenidas['asistencia.html'].responder();

    assert.match(pintado, /productos\.html/);
    assert.deepEqual(iniciadas, []);
});

for (const [caso, fallar] of [
    ['el servidor responde con un error', (peticion) => peticion.responder(500)],
    ['se corta la red', (peticion) => peticion.cortar()]
]) {
    test(`si ${caso}, sale un aviso y no se inicializa nada`, async () => {
        abrir('mesas');
        await fallar(retenidas['mesas.html']);

        assert.equal(pintado, '');
        assert.match(texto(), /No se pudo cargar la pantalla/);
        assert.deepEqual(iniciadas, []);
    });

    test(`si ${caso} al abrir la orden, sale el mismo aviso`, async () => {
        cargarProductosPage(1);
        await fallar(retenidas['productos.html']);

        assert.equal(pintado, '');
        assert.match(texto(), /No se pudo cargar la pantalla/);
    });
}

test('si falla una sección que ya no es la pedida, no tapa la actual', async () => {
    abrir('mesas');
    abrir('ordenes');
    await retenidas['ordenes.html'].responder();
    await retenidas['mesas.html'].cortar();

    assert.match(pintado, /ordenes\.html/);
    assert.equal(texto(), '');
});
