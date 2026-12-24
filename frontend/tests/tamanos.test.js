// Etiqueta de color del tamaño de un juego (#37): validación del color, contraste del texto y textos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    colorSeguro,
    colorDeTexto,
    textoOpcionTamano,
    textoPrecio,
    textoPrecioCarta,
    textoPrecioCatalogo
} from '../js/tamanos.js';

test('colorSeguro acepta solo #RRGGBB y lo devuelve en mayúsculas', () => {
    assert.equal(colorSeguro('#1e88e5'), '#1E88E5');
    assert.equal(colorSeguro('#9E9E9E'), '#9E9E9E');
});

test('colorSeguro rechaza cualquier otra cosa (un color mal guardado no inyecta CSS)', () => {
    for (const malo of [
        '1E88E5',
        '#FFF',
        '#GGGGGG',
        'red',
        'red;background:url(x)',
        '#1E88E5;x',
        '',
        null,
        undefined,
        123
    ]) {
        assert.equal(colorSeguro(malo), null, String(malo));
    }
});

test('colorDeTexto: texto claro sobre un fondo oscuro y oscuro sobre uno claro', () => {
    assert.equal(colorDeTexto('#000000'), '#FFFFFF');
    assert.equal(colorDeTexto('#C62828'), '#FFFFFF');
    assert.equal(colorDeTexto('#FFFFFF'), '#212121');
    assert.equal(colorDeTexto('#FFEB3B'), '#212121');
    assert.equal(colorDeTexto('no es un color'), '#212121');
});

test('textos de la opción del selector y del precio', () => {
    assert.equal(textoOpcionTamano({ nombre: 'Mediano', precio: '15.00' }), 'Mediano · Bs 15.00');
    assert.equal(textoOpcionTamano({ nombre: 'Chico', precio: 7.5 }), 'Chico · Bs 7.50');
    assert.equal(textoPrecio(null), 'Bs 0.00');
});

test('en la carta de la caja, un juego sin tamaño dice "Sin tamaño" y no "Bs null" (#414)', () => {
    assert.equal(textoPrecioCarta({ precio: null }, true), 'Sin tamaño');
    assert.equal(textoPrecioCarta({ precio: '15.00' }, true), 'Bs 15.00');
    assert.equal(textoPrecioCarta({ precio: '35.00' }, false), 'Bs 35.00');
});

test('en el catálogo del admin, un juego sin tamaño dice "Sin tamaño" y no "Bs 0.00" (#419)', () => {
    assert.equal(textoPrecioCatalogo({ type: 'juego', precio: null }), 'Sin tamaño');
    assert.equal(textoPrecioCatalogo({ type: 'juego', precio: '15.00' }), 'Bs 15.00');
    assert.equal(textoPrecioCatalogo({ type: 'producto', precio: '35' }), 'Bs 35.00');
});
