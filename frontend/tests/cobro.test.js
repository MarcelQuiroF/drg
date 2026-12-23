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
    sugerirPago,
    textoBs,
    textoConfirmar
} from '../js/cobro.js';
import { crearCamposDePago } from '../js/camposPago.js';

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

// #327 (RF-71): el campo que la caja no tocó (null) se llena con el resto
const sugerir = (efectivo, qr, { aCobrar = 61, tolerancia = 0.5 } = {}) =>
    sugerirPago({ aCobrar, tolerancia, efectivo, qr });

test('sin tocar nada, el efectivo trae lo que corresponde y el QR queda vacío', () => {
    assert.deepEqual(sugerir(null, null), { efectivo: '61.00', qr: '' });
    assert.deepEqual(sugerir(null, null, { aCobrar: 0 }), { efectivo: '', qr: '' });
});

test('con el efectivo escrito, el resto pasa a QR; vacío, todo va por QR', () => {
    assert.deepEqual(sugerir('', null), { efectivo: '', qr: '61.00' });
    assert.deepEqual(sugerir('50', null), { efectivo: '50', qr: '11.00' });
    assert.deepEqual(sugerir('50,30', null), { efectivo: '50,30', qr: '10.70' });
    assert.deepEqual(sugerir('0.10', null, { aCobrar: 0.3, tolerancia: 0 }), { efectivo: '0.10', qr: '0.20' });
    assert.deepEqual(sugerir('100', null), { efectivo: '100', qr: '' });
});

test('con el QR escrito primero, el efectivo sugerido es el resto', () => {
    assert.deepEqual(sugerir(null, '30'), { efectivo: '31.00', qr: '30' });
    assert.deepEqual(sugerir(null, '70'), { efectivo: '', qr: '70' }); // RN-14: lo avisa calcularPago
});

test('con los dos escritos no se cambia ninguno', () => {
    assert.deepEqual(sugerir('40', '30'), { efectivo: '40', qr: '30' });
    assert.deepEqual(sugerir('20', ''), { efectivo: '20', qr: '' });
});

test('un resto dentro de la tolerancia es redondeo (RN-07): no se anota como QR ni como efectivo', () => {
    assert.deepEqual(sugerir('60.50', null), { efectivo: '60.50', qr: '' }); // falta 0.50
    assert.deepEqual(sugerir('60.49', null), { efectivo: '60.49', qr: '0.51' });
    assert.deepEqual(sugerir(null, '60.60'), { efectivo: '', qr: '60.60' });
    // Un monto escrito se paga entero (tolerancia 0), y una cuenta de 0.30 sí se puede pagar por QR
    assert.deepEqual(sugerir('60.60', null, { tolerancia: 0 }), { efectivo: '60.60', qr: '0.40' });
    assert.deepEqual(sugerir('', null, { aCobrar: 0.3 }), { efectivo: '', qr: '0.30' });
});

test('un monto mal escrito o negativo no pasa todo a QR', () => {
    for (const malo of ['5O', '1.000,50', '-5', 'inválido']) {
        assert.deepEqual(sugerir(malo, null), { efectivo: malo, qr: '' });
        assert.deepEqual(sugerir(null, malo), { efectivo: '', qr: malo });
    }
});

test('el botón dice cómo se registra el cobro', () => {
    assert.equal(textoConfirmar(pago(61, '', '100')), 'Cobrar Bs 61.00 en efectivo');
    assert.equal(textoConfirmar(pago(61, 11, 50)), 'Cobrar Bs 50.00 en efectivo + Bs 11.00 por QR');
    assert.equal(textoConfirmar(pago(61, 61, '')), 'Cobrar Bs 61.00 por QR');
    assert.equal(textoConfirmar(pago(61, 30, 20)), 'Confirmar pago'); // no alcanza
});

// Los campos como los usa la caja, con objetos en lugar de <input>
function abrirCampos(inicial = { aCobrar: 61, tolerancia: 0.5 }) {
    const campo = () => ({ value: '', validity: { badInput: false }, select() {} });
    const p = { efectivo: campo(), qr: campo(), cuenta: inicial, pago: null };
    const calcular = () => (p.pago = campos.calcular(p.cuenta));
    const campos = crearCamposDePago({ efectivo: p.efectivo, qr: p.qr, alCambiar: calcular });
    p.escribir = (nombre, valor) => {
        p[nombre].value = valor;
        p[nombre].oninput();
    };
    p.cambiarCuenta = (cuenta) => {
        p.cuenta = cuenta;
        calcular();
    };
    p.siguientePersona = () => {
        campos.reiniciar();
        calcular();
    };
    p.ve = () => [p.efectivo.value, p.qr.value];
    calcular();
    return p;
}

test('cobrar con un toque: al abrir ya se puede confirmar el total en efectivo', () => {
    const p = abrirCampos();
    assert.deepEqual(p.ve(), ['61.00', '']);
    assert.equal(p.pago.puedeConfirmar, true);
    assert.deepEqual(p.pago.pagos, [{ tipo: 'EFECTIVO', monto: '61.00' }]);
});

test('tocar el efectivo borra la sugerencia una sola vez; lo escrito no se borra', () => {
    const p = abrirCampos();
    p.efectivo.onclick();
    assert.deepEqual(p.ve(), ['', '61.00']);
    assert.deepEqual(p.pago.pagos, [{ tipo: 'QR', monto: '61.00' }]);
    p.escribir('efectivo', '50');
    assert.deepEqual(p.ve(), ['50', '11.00']);
    p.efectivo.onclick();
    assert.deepEqual(p.ve(), ['50', '11.00']);
});

test('la sugerencia sigue a lo que corresponde pagar, y lo escrito por la caja se queda', () => {
    const p = abrirCampos();
    p.cambiarCuenta({ aCobrar: 54.9, tolerancia: 0.5 });
    assert.deepEqual(p.ve(), ['54.90', '']);
    p.escribir('efectivo', '20');
    p.cambiarCuenta({ aCobrar: 16.2, tolerancia: 0.5 });
    assert.deepEqual(p.ve(), ['20', '']);
    assert.equal(p.pago.vuelto, 380);
    p.siguientePersona();
    assert.deepEqual(p.ve(), ['16.20', '']);
});

test('con QR 30 escrito y después 40 en efectivo: el QR no cambia y el vuelto es 9.00', () => {
    const p = abrirCampos();
    p.escribir('qr', '30');
    assert.deepEqual(p.ve(), ['31.00', '30']);
    p.efectivo.onclick();
    p.escribir('efectivo', '40');
    assert.deepEqual(p.ve(), ['40', '30']);
    assert.equal(p.pago.vuelto, 900);
});

test('un número a medio escribir (badInput) no pasa todo a QR ni deja confirmar', () => {
    const p = abrirCampos();
    p.efectivo.validity.badInput = true; // el navegador devuelve value = '' con "5e"
    p.escribir('efectivo', '');
    assert.deepEqual(p.ve(), ['', '']);
    assert.equal(p.pago.puedeConfirmar, false);
});
