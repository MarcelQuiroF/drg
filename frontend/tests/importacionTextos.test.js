import { test } from 'node:test';
import assert from 'node:assert/strict';

import { textoDeImportacionFallida, textoDeJuegosImportados } from '../js/importacionTextos.js';

test('si el error es de una fila, pide corregirla y elegir el archivo otra vez', () => {
    assert.equal(
        textoDeImportacionFallida(400, 'La categoría con ID 9 no existe (Fila 3).'),
        'La categoría con ID 9 no existe (Fila 3). Corrige esa fila y elige el archivo otra vez.'
    );
});

test('si el error no es de una fila, solo pide elegir el archivo otra vez', () => {
    assert.equal(textoDeImportacionFallida(400, 'Archivo no válido'), 'Archivo no válido. Elige el archivo otra vez.');
    assert.equal(textoDeImportacionFallida(500, ''), 'Elige el archivo otra vez.');
    assert.equal(
        textoDeImportacionFallida(400, 'La planilla está vacía: no tiene datos debajo de los encabezados.'),
        'La planilla está vacía: no tiene datos debajo de los encabezados. Elige el archivo otra vez.'
    );
});

test('resume la importación de juegos y muestra nombres como texto literal', () => {
    assert.equal(textoDeJuegosImportados({ importados: 2, omitidos: [] }), 'Juegos nuevos: 2.');
    assert.equal(
        textoDeJuegosImportados({ importados: 0, omitidos: [{ nombre: '<b>1984</b>', fila: 3 }] }),
        'Juegos nuevos: 0. Ya estaban y no se tocaron (1): <b>1984</b> (fila 3).'
    );
});

test('acorta nombres y listas largas sin perder el total', () => {
    const omitidos = Array.from({ length: 200 }, (_, i) => ({ nombre: 'a'.repeat(100), fila: i + 2 }));
    const texto = textoDeJuegosImportados({ importados: 1, omitidos });
    assert.match(texto, /no se tocaron \(200\)/);
    assert.ok(texto.endsWith('… (fila 6) y 195 más.'));
    assert.ok(texto.length < 250);
});
