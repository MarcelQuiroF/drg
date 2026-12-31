import { test } from 'node:test';
import assert from 'node:assert/strict';

import { textoDeImportacionFallida } from '../js/importacionTextos.js';

test('si el error es de una fila, pide corregirla y elegir el archivo otra vez', () => {
    assert.equal(
        textoDeImportacionFallida(400, 'La categoría con ID 9 no existe (Fila 3).'),
        'La categoría con ID 9 no existe (Fila 3). Corrige esa fila y elige el archivo otra vez.'
    );
});

test('si el error no es de una fila, solo pide elegir el archivo otra vez', () => {
    assert.equal(textoDeImportacionFallida(400, 'Archivo no válido'), 'Archivo no válido. Elige el archivo otra vez.');
    assert.equal(textoDeImportacionFallida(500, ''), 'Elige el archivo otra vez.');
});
