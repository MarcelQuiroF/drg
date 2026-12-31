import test from 'node:test';
import assert from 'node:assert/strict';
import {
    armarCorreccion,
    etiquetaMovimiento,
    faltaEnCorreccion,
    puedeRevertir,
    textoAjuste,
    textoPagina,
    textoReversion
} from '../js/modules/adminPuntos.js';

test('un canje solo se deshace quitando el descuento', () => {
    assert.equal(etiquetaMovimiento({ tipo: 'CANJE', orden_id: 42 }), 'Canje · Orden #42');
    assert.equal(etiquetaMovimiento({ tipo: 'CANJE', orden_id: null }), 'Canje');
    assert.equal(puedeRevertir({ tipo: 'CANJE', revertido: false }), false);
});

test('un ajuste conserva la clave recibida y normaliza número, cantidad y motivo', () => {
    const campos = { telefono: '+591 7001-7501', puntos: '15', motivo: '  Corregir saldo  ' };
    const ajuste = armarCorreccion('clave-del-dialogo', null, campos, -1);
    assert.deepEqual(ajuste, {
        clave: 'clave-del-dialogo',
        telefono: '70017501',
        puntos: -15,
        motivo: 'Corregir saldo'
    });
    assert.deepEqual(armarCorreccion('clave-del-dialogo', null, campos, -1), ajuste);
});

test('el signo se elige aparte: quitar 2 manda -2 y sumar 2 manda 2', () => {
    const campos = { telefono: '70017501', puntos: '2', motivo: 'Ajuste' };
    assert.equal(armarCorreccion('clave', null, campos, -1).puntos, -2);
    assert.equal(armarCorreccion('clave', null, campos, 1).puntos, 2);
});

test('un ajuste exige motivo, celular, signo y un entero mayor que cero', () => {
    const campos = { telefono: '70017501', puntos: '2', motivo: 'Ajuste' };
    assert.throws(() => armarCorreccion('clave', null, { ...campos, motivo: ' ' }, 1), /motivo/);
    assert.throws(() => armarCorreccion('clave', null, { ...campos, telefono: '123' }, 1), /celular boliviano/);
    assert.throws(() => armarCorreccion('clave', null, campos, 0), /sumar o quitar/);
    assert.equal(
        armarCorreccion('clave', null, { ...campos, telefono: '+1 202 555 0123' }, 1).telefono,
        '+12025550123'
    );
    for (const puntos of ['0', '', '1.2', '-2']) {
        assert.throws(() => armarCorreccion('clave', null, { ...campos, puntos }, 1), /entero/);
    }
});

test('el botón del ajuste dice lo que va a pasar', () => {
    assert.equal(textoAjuste(1, '1'), 'Sumar 1 Dragomoneda');
    assert.equal(textoAjuste(-1, '2'), 'Quitar 2 Dragomonedas');
    assert.equal(textoAjuste(-1, ''), 'Quitar Dragomonedas');
    assert.equal(textoAjuste(0, '2'), 'Ajustar saldo');
});

test('mientras falta algo se dice qué, y sin cantidad no se puede confirmar', () => {
    const campos = { telefono: '70017501', puntos: '2', motivo: 'Ajuste' };
    assert.equal(faltaEnCorreccion(null, campos, 1), '');
    assert.equal(faltaEnCorreccion(null, { ...campos, puntos: '' }, 1), 'Falta: cuántas Dragomonedas.');
    assert.equal(faltaEnCorreccion(null, { ...campos, motivo: ' ' }, 0), 'Falta: si sumas o quitas y el motivo.');
    assert.equal(faltaEnCorreccion(12, { motivo: '' }, 0), 'Falta: el motivo.');
});

test('la reversión dice qué le pasa al saldo', () => {
    assert.equal(
        textoReversion('70000111', 12),
        'Se le quitan 12 Dragomonedas a 70000111. Queda guardado como otro movimiento.'
    );
    assert.match(textoReversion('70000111', -1), /^Se le devuelve 1 Dragomoneda a 70000111\./);
});

test('con una sola página no se muestra la paginación', () => {
    assert.equal(textoPagina({ pagina: 1, total: 0 }, 'clientes'), '');
    assert.equal(textoPagina({ pagina: 1, total: 20 }, 'clientes'), '');
    assert.equal(textoPagina({ pagina: 2, total: 45 }, 'clientes'), 'Página 2 de 3 · 45 clientes');
});

test('una reversión envía la clave y el motivo, y solo se ofrece para movimientos sin revertir', () => {
    assert.deepEqual(armarCorreccion('clave', 12, { motivo: ' Deshacer ' }), { clave: 'clave', motivo: 'Deshacer' });
    assert.throws(() => armarCorreccion('clave', 12, { motivo: ' ' }), /motivo/);
    assert.equal(puedeRevertir({ tipo: 'AJUSTE', revertido: false }), true);
    assert.equal(puedeRevertir({ tipo: 'AJUSTE', revertido: true }), false);
    assert.equal(puedeRevertir({ tipo: 'REVERSION', revertido: false }), false);
});
