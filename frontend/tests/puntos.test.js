import { test } from 'node:test';
import assert from 'node:assert/strict';
import telefonoServidor from '../../backend/src/utils/telefono.js';
import { armarAsignacion, esCelularBoliviano, generarClave, normalizarTelefono, validarFilas } from '../js/puntos.js';

test('normaliza y valida celulares con las mismas reglas que el servidor', () => {
    const casos = [
        ['7 000-0001', '70000001', true],
        ['+591 (6000).0002', '60000002', true],
        ['00591 70000003', '70000003', true],
        [59170000003, '70000003', true],
        ['+54 70000003', '5470000003', false],
        ['20000001', '20000001', false],
        ['7000000', '7000000', false],
        ['700000010', '700000010', false],
        ['7000a001', '7000a001', false],
        [' ', null, false],
        [null, null, false]
    ];
    for (const [entrada, esperado, valido] of casos) {
        const telefono = normalizarTelefono(entrada);
        assert.equal(telefono, esperado);
        assert.equal(telefono, telefonoServidor.normalizarTelefono(entrada));
        assert.equal(esCelularBoliviano(telefono), valido);
        assert.equal(esCelularBoliviano(telefono), telefonoServidor.esCelularBoliviano(telefono));
    }
});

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
});

test('rechaza puntos vacíos, no numéricos, no positivos, fraccionarios o imprecisos', () => {
    for (const puntos of ['', '0', '-1', '3.5', 'abc', 'Infinity', '9007199254740993']) {
        assert.throws(() => validarFilas([{ telefono: '70000001', puntos }]), /entero de puntos mayor que 0/);
    }
});

test('arma el cuerpo para el cobro y conserva la clave que recibe en cada reintento', () => {
    const clave = '01234567-89ab-4def-8123-456789abcdef';
    const filas = [
        { telefono: '+591 7000-0001', puntos: '1234567' },
        { telefono: '60000002', puntos: '2' }
    ];
    const cuerpo = armarAsignacion(clave, 47, filas);
    assert.deepEqual(cuerpo, {
        clave,
        cobro_id: 47,
        lineas: [
            { telefono: '70000001', puntos: 1234567 },
            { telefono: '60000002', puntos: 2 }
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
