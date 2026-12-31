// Control de descuentos del panel (#39, #445): el resumen de arriba y lo que se ve al abrir una fila.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alternarDetalle, partesDelDetalle, textoResumen } from '../js/modules/adminDescuentos.js';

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
