import test from 'node:test';
import assert from 'node:assert/strict';
import { armarCorreccion, etiquetaMovimiento, puedeRevertir } from '../js/modules/adminPuntos.js';

test('un canje solo se deshace quitando el descuento', () => {
    assert.equal(etiquetaMovimiento({ tipo: 'CANJE', orden_id: 42 }), 'Canje · Orden #42');
    assert.equal(etiquetaMovimiento({ tipo: 'CANJE', orden_id: null }), 'Canje');
    assert.equal(puedeRevertir({ tipo: 'CANJE', revertido: false }), false);
});

test('un ajuste conserva la clave recibida y normaliza número, puntos y motivo', () => {
    const campos = { telefono: '+591 7001-7501', puntos: '-15', motivo: '  Corregir saldo  ' };
    const ajuste = armarCorreccion('clave-del-dialogo', null, campos);
    assert.deepEqual(ajuste, {
        clave: 'clave-del-dialogo',
        telefono: '70017501',
        puntos: -15,
        motivo: 'Corregir saldo'
    });
    assert.deepEqual(armarCorreccion('clave-del-dialogo', null, campos), ajuste);
});

test('un ajuste exige motivo, celular boliviano y puntos enteros distintos de cero', () => {
    const campos = { telefono: '70017501', puntos: '2', motivo: 'Ajuste' };
    assert.throws(() => armarCorreccion('clave', null, { ...campos, motivo: ' ' }), /motivo/);
    assert.throws(() => armarCorreccion('clave', null, { ...campos, telefono: '123' }), /celular boliviano/);
    assert.equal(armarCorreccion('clave', null, { ...campos, telefono: '+1 202 555 0123' }).telefono, '+12025550123');
    for (const puntos of ['0', '', '1.2']) {
        assert.throws(() => armarCorreccion('clave', null, { ...campos, puntos }), /entero/);
    }
});

test('una reversión envía la clave y el motivo, y solo se ofrece para movimientos sin revertir', () => {
    assert.deepEqual(armarCorreccion('clave', 12, { motivo: ' Deshacer ' }), { clave: 'clave', motivo: 'Deshacer' });
    assert.throws(() => armarCorreccion('clave', 12, { motivo: ' ' }), /motivo/);
    assert.equal(puedeRevertir({ tipo: 'AJUSTE', revertido: false }), true);
    assert.equal(puedeRevertir({ tipo: 'AJUSTE', revertido: true }), false);
    assert.equal(puedeRevertir({ tipo: 'REVERSION', revertido: false }), false);
});
