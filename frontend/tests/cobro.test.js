// Cuentas del modal de cobro (#36): efectivo a registrar, vuelto (RF-20), QR de más (RN-14),
// tolerancia (RN-07) y centavos. Montos del plan: orden de 61.00 y cuenta por ítems de 54.90.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    aCentavos,
    calcularPago,
    cuerpoDelCobro,
    seleccionComoQuery,
    seleccionComoCuerpo,
    textoBs
} from '../js/cobro.js';

const pago = (aCobrar, qr, recibido) => calcularPago({ aCobrar, qr, recibido, tolerancia: 0.5 });

test('61.00 con 100.00 en efectivo: se registran 61.00 y el vuelto es 39.00 (no se registra)', () => {
    const r = pago(61, '', '100');
    assert.equal(r.efectivo, 6100);
    assert.equal(r.vuelto, 3900);
    assert.equal(r.puedeConfirmar, true);
    assert.deepEqual(r.pagos, [{ tipo: 'EFECTIVO', monto: '61.00' }]);
});

test('pago mixto: QR 30.00 y 40.00 recibidos en efectivo → efectivo 31.00, vuelto 9.00', () => {
    const r = pago(61, 30, 40);
    assert.deepEqual(r.pagos, [
        { tipo: 'QR', monto: '30.00' },
        { tipo: 'EFECTIVO', monto: '31.00' }
    ]);
    assert.equal(r.vuelto, 900);
});

test('QR 70.00 con 61.00 a cobrar: no se puede confirmar y hay que devolver 9.00 aparte (RN-14)', () => {
    const r = pago(61, 70, '');
    assert.equal(r.qrSupera, true);
    assert.equal(r.devolverQR, 900);
    assert.equal(r.puedeConfirmar, false);
    assert.deepEqual(r.pagos, []);
});

test('tolerancia: 60.60 de 61.00 se confirma (falta 0.40) y 60.40 no (falta 0.60)', () => {
    const bien = pago(61, 30, '30.60');
    assert.equal(bien.faltante, 40);
    assert.equal(bien.puedeConfirmar, true);
    const corto = pago(61, 30, '30.40');
    assert.equal(corto.faltante, 60);
    assert.equal(corto.puedeConfirmar, false);
});

test('sin pagos no se confirma (para cerrar sin pago está el botón Cerrar cuenta)', () => {
    assert.equal(pago(0.4, '', '').puedeConfirmar, false);
});

test('centavos: 0.10 + 0.20 de QR y efectivo cubren 0.30 exactos, sin centavos fantasma', () => {
    assert.equal(0.1 + 0.2 === 0.3, false); // por qué se cuenta en centavos
    const r = pago(0.3, 0.1, 0.2);
    assert.equal(r.faltante, 0);
    assert.equal(r.vuelto, 0);
    assert.deepEqual(r.pagos, [
        { tipo: 'QR', monto: '0.10' },
        { tipo: 'EFECTIVO', monto: '0.20' }
    ]);
});

test('aCentavos acepta coma decimal y texto vacío; textoBs muestra 2 decimales', () => {
    assert.equal(aCentavos('16,20'), 1620);
    assert.equal(aCentavos(''), 0);
    assert.equal(aCentavos(54.9), 5490);
    assert.equal(textoBs(1620), 'Bs 16.20');
});

test('la selección de ítems va a la URL y al cuerpo sin las líneas en 0', () => {
    const sel = {
        productos: new Map([
            [31, 1],
            [32, 0]
        ]),
        juegos: new Map([[7, 1]])
    };
    assert.equal(seleccionComoQuery(sel), 'productos=31:1&juegos=7:1');
    assert.deepEqual(seleccionComoCuerpo(sel), {
        productos: [{ id: 31, cantidad: 1 }],
        juegos: [{ id: 7, cantidad: 1 }]
    });
    assert.equal(seleccionComoQuery({ productos: new Map(), juegos: new Map() }), '');
});

// #282: la clave del cobro va con los pagos; cerrar sin pago no la lleva (el servidor respondería 400)
test('cuerpo del cobro: con pagos lleva la clave; cerrar sin pago, no; por ítems agrega la selección', () => {
    const clave = '0b9f7c1e-3a2d-4c5b-8e6f-7a8b9c0d1e2f';
    const pagos = [{ tipo: 'EFECTIVO', monto: '61.00' }];
    assert.deepEqual(cuerpoDelCobro({ pagos, clave }), { pagos, clave });
    assert.deepEqual(cuerpoDelCobro({ pagos: [], clave }), { pagos: [] });

    const seleccion = { productos: new Map([[31, 1]]), juegos: new Map([[7, 0]]) };
    assert.deepEqual(cuerpoDelCobro({ pagos, seleccion, porItems: true, clave }), {
        pagos,
        productos: [{ id: 31, cantidad: 1 }],
        juegos: [],
        clave
    });
});
