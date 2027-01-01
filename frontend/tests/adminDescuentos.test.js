// Control de descuentos del panel (#39, #445): el resumen de arriba y lo que se ve al abrir una fila.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alternarDetalle, initAdminDescuentos, partesDelDetalle, textoResumen } from '../js/modules/adminDescuentos.js';

test('el resumen dice cuántos son, en singular o en plural, y cuánto se descontó', () => {
    assert.deepEqual(textoResumen({ cantidad: 1, descontado: 11.6 }), {
        cantidad: '1 descuento',
        total: 'Bs 11.60 en total'
    });
    assert.deepEqual(textoResumen({ cantidad: 2, descontado: 51.6 }), {
        cantidad: '2 descuentos',
        total: 'Bs 51.60 en total'
    });
});

const descuento = { orden: { hora: '16:47', reserva: null }, hora: '17:10', item: null, canje: null };

test('sin Dragomonedas ni reserva, esas partes del detalle no salen', () => {
    assert.deepEqual(partesDelDetalle(descuento), [
        ['Se aplicó a', 'Toda la cuenta'],
        ['Hora', 'La orden se abrió a las 16:47 y se descontó a las 17:10']
    ]);
});

test('con canje y reserva dice de quién son', () => {
    const partes = partesDelDetalle({
        ...descuento,
        item: { tipo: 'producto', id: 4, nombre: 'Nachos' },
        canje: { monedas: 2, nombre: 'Lucía Ejemplo', telefono: '70000111' },
        orden: { hora: '16:47', reserva: { id: 3, cliente: 'Lucía Ejemplo', hora: '2026-12-30T20:45:00Z' } }
    });
    assert.deepEqual(partes.slice(0, 3), [
        ['Se aplicó a', 'Nachos'],
        ['Dragomonedas', '2 de Lucía Ejemplo (70000111)'],
        ['Reserva', 'Lucía Ejemplo, 30/12/2026 16:45']
    ]);
});

test('la flecha dice si el detalle está abierto', () => {
    const atributos = { 'aria-expanded': 'false' };
    const boton = {
        getAttribute: (nombre) => atributos[nombre],
        setAttribute: (nombre, valor) => (atributos[nombre] = valor),
        firstElementChild: {}
    };
    const fila = { querySelector: () => boton, nextElementSibling: { hidden: true } };
    alternarDetalle(fila);
    assert.equal(atributos['aria-expanded'], 'true');
    assert.equal(fila.nextElementSibling.hidden, false);
    alternarDetalle(fila);
    assert.equal(atributos['aria-expanded'], 'false');
    assert.equal(fila.nextElementSibling.hidden, true);
});

// Los filtros esperan a «Filtrar» (#522): se simula la pantalla con lo justo para ver qué se le pide al servidor
test('cambiar un filtro no pide nada; «Filtrar» los aplica y «Ver todo» los limpia', async (t) => {
    const elementos = {};
    const elemento = (id) => {
        const oyentes = {};
        return (elementos[id] ??= {
            value: '',
            checked: false,
            isConnected: true,
            oyentes,
            addEventListener: (tipo, fn) => (oyentes[tipo] = fn),
            insertAdjacentHTML: () => {}
        });
    };
    const pedidas = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
        pedidas.push(url);
        return Response.json(url.includes('/empleados') ? [] : { descuentos: [], totales: { cantidad: 0 } });
    });
    const antes = { document: globalThis.document, localStorage: globalThis.localStorage };
    globalThis.document = { getElementById: elemento };
    globalThis.localStorage = { getItem: () => 'token-de-prueba' };
    t.after(() => Object.assign(globalThis, antes));

    await initAdminDescuentos();
    const formulario = elemento('filtros-descuentos');
    formulario.reset = () => (elemento('descuentos-desde').value = '');
    pedidas.length = 0;

    elemento('descuentos-desde').value = '2026-12-30';
    formulario.oyentes.change?.();
    assert.deepEqual(pedidas, []);

    formulario.oyentes.submit({ preventDefault: () => {} });
    elemento('descuentos-limpiar').oyentes.click();
    assert.deepEqual(pedidas, ['/api/v1/descuentos?desde=2026-12-30&hasta=2026-12-30', '/api/v1/descuentos?']);
    // Las dos respuestas terminan de pintarse antes de quitar la pantalla simulada
    await new Promise((listo) => setTimeout(listo, 20));
});
