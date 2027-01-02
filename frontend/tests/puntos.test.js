import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    armarAsignacion,
    generarClave,
    textoNombreQuitar,
    textoNuevoSaldo,
    textoSaldo,
    validarFilas
} from '../js/puntos.js';

test('rechaza filas vacías, celulares inválidos y duplicados tras normalizar', () => {
    assert.throws(() => validarFilas([]), /Agrega un número/);
    assert.throws(() => validarFilas([{ telefono: '', puntos: '1' }]), /Fila 1.*celular boliviano/);
    assert.throws(
        () =>
            validarFilas([
                { telefono: '70000001', puntos: '1' },
                { telefono: '+591 7000-0001', puntos: '2' }
            ]),
        /Fila 2.*repetido/
    );
    assert.throws(
        () =>
            validarFilas([
                { telefono: '+5491123456789', puntos: '1' },
                { telefono: '+54 9 11 2345-6789', puntos: '2' }
            ]),
        /Fila 2.*repetido/
    );
    // Sin el +, un número que no es boliviano puede ser uno boliviano mal escrito
    assert.throws(() => validarFilas([{ telefono: '5491123456789', puntos: '1' }]), /Fila 1.*extranjero con \+/);
});

test('rechaza puntos vacíos, no numéricos, no positivos, fraccionarios o imprecisos', () => {
    for (const puntos of ['', '0', '-1', '3.5', 'abc', 'Infinity', '9007199254740993']) {
        assert.throws(() => validarFilas([{ telefono: '70000001', puntos }]), /entero de Dragomonedas mayor que 0/);
    }
});

test('arma el cuerpo para el cobro y conserva la clave que recibe en cada reintento', () => {
    const clave = '01234567-89ab-4def-8123-456789abcdef';
    const filas = [
        { telefono: '+591 7000-0001', puntos: '1234567' },
        { telefono: '60000002', puntos: '2' },
        { telefono: '+54 9 11 2345-6789', puntos: '3' }
    ];
    const cuerpo = armarAsignacion(clave, 47, filas);
    assert.deepEqual(cuerpo, {
        clave,
        cobro_id: 47,
        lineas: [
            { telefono: '70000001', puntos: 1234567 },
            { telefono: '60000002', puntos: 2 },
            { telefono: '+5491123456789', puntos: 3 }
        ]
    });
    assert.deepEqual(armarAsignacion(clave, 47, filas), cuerpo);
});

test('usa randomUUID cuando está disponible', () => {
    const criptografia = {
        randomUUID() {
            assert.equal(this, criptografia);
            return '01234567-89ab-4def-8123-456789abcdef';
        }
    };
    assert.equal(generarClave(criptografia), '01234567-89ab-4def-8123-456789abcdef');
});

test('sin randomUUID genera un UUID v4 con la variante correcta y un relleno hexadecimal fijo', () => {
    const criptografia = {
        getRandomValues(bytes) {
            assert.equal(bytes.length, 16);
            return bytes.fill(0xff).fill(0, 0, 4);
        }
    };
    assert.equal(generarClave(criptografia), '00000000-ffff-4fff-bfff-ffffffffffff');
});

test('debajo de cada número dice cuántas Dragomonedas tiene, o que es nuevo (#438)', () => {
    assert.equal(textoSaldo({ puntos: 12, nuevo: false }), 'Tiene 12 Dragomonedas.');
    assert.equal(textoSaldo({ puntos: 1, nuevo: false }), 'Tiene 1 Dragomoneda.');
    assert.equal(textoSaldo({ puntos: 0, nuevo: false }), 'Tiene 0 Dragomonedas.');
    assert.equal(textoSaldo({ puntos: 0, nuevo: true }), 'Número nuevo.');
});

test('cada «Quitar» dice cuál quita para el lector de pantalla (#438)', () => {
    assert.equal(textoNombreQuitar(' 70000111 '), 'Quitar el número 70000111');
    assert.equal(textoNombreQuitar(''), 'Quitar este número');
});

test('con una sola moneda el saldo se escribe en singular (#553)', () => {
    assert.equal(textoNuevoSaldo({ telefono: '70000001', saldo: 1 }), '70000001 · Nuevo saldo: 1 Dragomoneda');
    assert.equal(textoNuevoSaldo({ telefono: '70000001', saldo: 0 }), '70000001 · Nuevo saldo: 0 Dragomonedas');
});
