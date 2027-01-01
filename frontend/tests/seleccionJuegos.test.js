import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marcarJuegos, resumenSeleccion, accionTamano } from '../js/seleccionJuegos.js';

test('marcar y desmarcar los visibles conserva la selección de otra búsqueda', () => {
    const seleccion = new Set([3]);
    const visibles = [{ id: 1 }, { id: 2 }];
    marcarJuegos(seleccion, visibles.slice(0, 1), true);
    assert.deepEqual(resumenSeleccion(seleccion, visibles), {
        todos: false,
        algunos: true,
        texto: '2 juegos seleccionados · El filtro oculta 1 juego'
    });
    marcarJuegos(seleccion, visibles, true);
    assert.equal(resumenSeleccion(seleccion, visibles).todos, true);
    marcarJuegos(seleccion, visibles, false);
    assert.deepEqual([...seleccion], [3]);
    assert.deepEqual(resumenSeleccion(seleccion, []), {
        todos: false,
        algunos: false,
        texto: '1 juego seleccionado · El filtro oculta 1 juego'
    });
});

test('la confirmación incluye tamaño, precio y cantidad', () => {
    const tamano = { nombre: 'Mediano', precio: '12.5' };
    assert.equal(accionTamano(null, 2), 'Asignar tamaño');
    assert.equal(accionTamano(tamano, 1), 'Asignar Mediano (Bs 12.50) a 1 juego');
    assert.equal(accionTamano(tamano, 12), 'Asignar Mediano (Bs 12.50) a 12 juegos');
});
