import test from 'node:test';
import assert from 'node:assert/strict';
import {
    armarLote,
    calcularSaldos,
    esRechazoDefinitivo,
    leerLista,
    textoAplicar,
    textoListo,
    textoSinSaldo
} from '../js/modules/cargaMasivaPuntos.js';

const borrador = {
    filas: [{ telefono: '+591 7001-7501', puntos: '-5' }],
    lista: '61234567, +8',
    comunes: '',
    motivo: '  Torneo  '
};

test('lee la lista pegada con números formateados, puntos con signo y líneas vacías', () => {
    assert.deepEqual(leerLista('\r\n +591 7001 7501 \r\n61234567, -10\n72345678 +5\n'), [
        { telefono: '+591 7001 7501', puntos: '' },
        { telefono: '61234567', puntos: '-10' },
        { telefono: '72345678', puntos: '+5' }
    ]);
});

test('en un número extranjero, los puntos se separan con una coma o llevan signo', () => {
    assert.deepEqual(
        leerLista('+54 9 11 2345 6789, 10\n+5491123456789\t-3\n+54 9 11 2345 6789 +5\n+54 9 11 2345 6789'),
        [
            { telefono: '+54 9 11 2345 6789', puntos: '10' },
            { telefono: '+5491123456789', puntos: '-3' },
            { telefono: '+54 9 11 2345 6789', puntos: '+5' },
            { telefono: '+54 9 11 2345 6789', puntos: '' }
        ]
    );
    // Sin coma ni signo no se sabe si el 10 es parte del número: no se adivina, y sin puntos el lote no sale
    const lista = '+54 9 11 2345 6789 10';
    assert.deepEqual(leerLista(lista), [{ telefono: lista, puntos: '' }]);
    assert.throws(() => armarLote('clave', { ...borrador, lista }), /entero distinto de 0/);
});

test('arma el lote con filas manuales, lista pegada y motivo recortado', () => {
    assert.deepEqual(armarLote('clave', borrador), {
        clave: 'clave',
        motivo: 'Torneo',
        lineas: [
            { telefono: '70017501', puntos: -5 },
            { telefono: '61234567', puntos: 8 }
        ]
    });
    assert.deepEqual(
        armarLote('clave', { ...borrador, lista: '61234567', comunes: '12' }).lineas.map(({ puntos }) => puntos),
        [12, 12]
    );
});

test('valida tamaño del lote, celulares, números repetidos, puntos y motivo', () => {
    const armar = (cambios) => armarLote('clave', { ...borrador, ...cambios });
    const filas = Array.from({ length: 50 }, (_, i) => ({ telefono: String(70000000 + i), puntos: '1' }));
    assert.equal(armar({ filas, lista: '' }).lineas.length, 50);
    assert.throws(() => armar({ filas }), /1 a 50/);
    assert.throws(() => armar({ filas: [], lista: '' }), /1 a 50/);
    assert.throws(() => armar({ lista: '123, 10' }), /celular/);
    assert.throws(() => armar({ lista: '70017501, 10' }), /repetido/);
    for (const lista of ['61234567', '61234567, 0', '61234567, 1.5', '61234567, 1000001']) {
        assert.throws(() => armar({ lista }), /entero/);
    }
    for (const motivo of [' ', 'a'.repeat(201)]) assert.throws(() => armar({ motivo }), /motivo/);
});

test('calcula la proyección por número con el saldo devuelto por la API', () => {
    const { lineas } = armarLote('clave', borrador);
    const saldos = [
        { telefono: '61234567', puntos: 0, nuevo: true },
        { telefono: '70017501', puntos: 3 }
    ];
    assert.deepEqual(calcularSaldos(lineas, saldos), [
        { telefono: '70017501', actual: 3, saldo: -2 },
        { telefono: '61234567', actual: 0, saldo: 8 }
    ]);
    assert.throws(() => calcularSaldos(lineas, saldos.slice(0, 1)), /saldos/);
});

test('una respuesta 4xx libera el formulario y un fallo de red o 5xx permite reintentar', () => {
    for (const estado of [400, 403, 409, 499]) assert.equal(esRechazoDefinitivo(estado), true);
    for (const estado of [undefined, 201, 500, 503]) assert.equal(esRechazoDefinitivo(estado), false);
});

test('los botones y el resultado dicen a cuántos números', () => {
    assert.equal(textoAplicar(12), 'Aplicar a 12 números');
    assert.equal(textoAplicar(1), 'Aplicar a 1 número');
    assert.equal(textoAplicar(undefined), 'Aplicar');
    assert.equal(textoListo(12), 'Listo: 12 números cambiados');
    assert.equal(textoListo(1), 'Listo: 1 número cambiado');
});

test('la revisión dice qué número no alcanza, para no dejar aplicar (#551)', () => {
    const lineas = [
        { telefono: '70011223', puntos: -1 },
        { telefono: '61234567', puntos: -2 }
    ];
    const saldos = [
        { telefono: '70011223', puntos: 0 },
        { telefono: '61234567', puntos: 2 }
    ];
    assert.equal(
        textoSinSaldo(calcularSaldos(lineas, saldos)),
        'El número 70011223 tiene 0: no alcanza para restar 1.'
    );
    assert.equal(textoSinSaldo(calcularSaldos(lineas.slice(1), saldos)), '');
});
