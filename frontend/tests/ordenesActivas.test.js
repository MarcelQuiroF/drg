// La hora de cada tarjeta de «Órdenes activas» es la de Bolivia, no la del aparato (#594).
import test from 'node:test';
import assert from 'node:assert/strict';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';
import { cargarOrdenesPage } from '../js/modules/ordenes.js';

test('con el equipo en otra zona horaria, la orden muestra la hora de Bolivia', async (t) => {
    process.env.TZ = 'Asia/Tokyo';
    limpiarPantalla();
    const orden = { id: 1, createdAt: '2026-11-26T01:05:00Z', total: '25.00', Mesa: null };
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async (url) =>
        url.endsWith('.html') ? new Response('') : Response.json([orden])
    );

    cargarOrdenesPage();
    await asentar();

    const [tarjeta] = porId('contenido').hijos;
    assert.equal(tarjeta.querySelector('.orden-hora').textContent, '21:05');
});
