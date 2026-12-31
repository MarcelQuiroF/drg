import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    armarDesmarcado,
    armarImpresion,
    lineasDeZona,
    mensajeDeError,
    pasoDeLinea,
    pendienteDe,
    textoAyuda,
    textoSalidas,
    textoTipo
} from '../js/comanda.js';

const CLAVE = '5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22';
const lineas = [
    { id: 31, nombre: 'Cappuccino', zona: 'CAFETERIA', cantidad: 3, cantidad_impresa: 2, pendiente: 1 },
    { id: 32, nombre: 'Té', zona: 'CAFETERIA', cantidad: 2, cantidad_impresa: 0, pendiente: 2 },
    { id: 33, nombre: 'Sandwich', zona: 'COCINA', cantidad: 1, cantidad_impresa: 0, pendiente: 1 }
];

test('lineasDeZona separa la comanda de cocina de la de cafetería', () => {
    assert.deepEqual(
        lineasDeZona(lineas, 'CAFETERIA').map((l) => l.id),
        [31, 32]
    );
    assert.deepEqual(
        lineasDeZona(lineas, 'COCINA').map((l) => l.id),
        [33]
    );
});

test('armarImpresion manda solo lo elegido de la zona, con la clave', () => {
    const cuerpo = armarImpresion({ clave: CLAVE, zona: 'CAFETERIA', lineas, seleccion: { 31: '1', 32: '0', 33: 1 } });
    assert.deepEqual(cuerpo, { clave: CLAVE, zona: 'CAFETERIA', lineas: [{ linea: 31, cantidad: 1 }] });
});

test('armarImpresion no deja imprimir sin elegir nada (RF-15)', () => {
    assert.throws(
        () => armarImpresion({ clave: CLAVE, zona: 'CAFETERIA', lineas, seleccion: { 31: '0', 32: '' } }),
        /al menos un producto/
    );
    assert.throws(() => armarImpresion({ clave: CLAVE, zona: 'COCINA', lineas: [], seleccion: {} }), /al menos/);
});

test('armarImpresion no deja imprimir más de lo pendiente ni cantidades raras', () => {
    assert.throws(
        () => armarImpresion({ clave: CLAVE, zona: 'CAFETERIA', lineas, seleccion: { 31: '2' } }),
        /solo quedan 1/
    );
    for (const valor of ['1.5', '-1', 'dos']) {
        assert.throws(
            () => armarImpresion({ clave: CLAVE, zona: 'CAFETERIA', lineas, seleccion: { 32: valor } }),
            /número entero/
        );
    }
});

test('armarDesmarcado desmarca todo lo impreso de la línea, en su zona', () => {
    assert.deepEqual(armarDesmarcado({ clave: CLAVE, linea: lineas[0] }), {
        clave: CLAVE,
        zona: 'CAFETERIA',
        lineas: [{ linea: 31, cantidad: 2 }]
    });
    assert.throws(() => armarDesmarcado({ clave: CLAVE, linea: lineas[1] }), /nada impreso/);
});

test('mensajeDeError explica los códigos de la API y si no, usa su mensaje', () => {
    assert.match(mensajeDeError({ codigo: 'SUPERA_PENDIENTE' }), /ya se imprimió/);
    assert.match(mensajeDeError({ codigo: 'LINEA_DE_OTRA_ORDEN' }), /ya no está/);
    assert.equal(mensajeDeError({ message: 'La orden no existe.' }), 'La orden no existe.');
    assert.equal(mensajeDeError(), 'No se pudo registrar la impresión.');
});

test('textoTipo', () => {
    assert.equal(textoTipo('IMPRESION'), 'Impreso');
    assert.equal(textoTipo('DESMARCADO'), 'Desmarcado');
});

test('con 2 de un producto y 1 ya impreso, se puede elegir hasta 1 (#435)', () => {
    const linea = { cantidad: 2, cantidad_impresa: 1, pendiente: 1 };
    assert.deepEqual(pasoDeLinea(linea, 1), { texto: '1 de 1', menos: true, mas: false });
    assert.deepEqual(pasoDeLinea(linea, 0), { texto: '0 de 1', menos: false, mas: true });
});

test('pendienteDe suma lo que falta imprimir: en 0, el botón se apaga (#435)', () => {
    assert.equal(pendienteDe(lineas), 4);
    assert.equal(pendienteDe(lineasDeZona(lineas, 'COCINA')), 1);
    assert.equal(pendienteDe([]), 0);
});

test('textoAyuda dice por qué los botones están apagados (#435)', () => {
    assert.match(textoAyuda(lineas), /^Se imprime lo que todavía no salió/);
    assert.match(textoAyuda([{ pendiente: 0 }]), /^No queda nada por imprimir.*Desmarcar/);
    assert.equal(textoAyuda([]), 'La orden no tiene productos para imprimir.');
});

test('textoSalidas', () => {
    assert.equal(textoSalidas(1), 'Ya salió 1');
    assert.equal(textoSalidas(3), 'Ya salieron 3');
});
