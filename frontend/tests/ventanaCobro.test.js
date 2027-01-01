// Lo que dice la ventana de cobro (#436). Los números son los de la issue: orden de 116.00 con 10 % de descuento.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    datosDelCobro,
    textoDescuentoDeLinea,
    textoNadaPorCobrar,
    textoPrecio,
    textoReparto,
    textosDeDescuentos
} from '../js/ventanaCobro.js';

const general = {
    tipo: 'PORCENTAJE',
    valor: 10,
    motivo: 'Cliente frecuente',
    item: null,
    descontado: 11.6,
    canje: null
};
const deUnProducto = {
    tipo: 'MONTO',
    valor: 5,
    motivo: 'Llegó frío',
    item: { tipo: 'producto', id: 31 },
    descontado: 5,
    canje: null
};

test('cada descuento dice cuánto resta, a qué y por qué', () => {
    const cuenta = {
        productos: [{ id: 31, nombre: 'Papas fritas' }],
        juegos: [],
        lista_descuentos: [
            general,
            deUnProducto,
            { ...general, tipo: 'MONTO', motivo: 'Canje', descontado: 20, canje: { telefono: '60000001', puntos: 1 } }
        ]
    };
    assert.deepEqual(textosDeDescuentos(cuenta), [
        'Con descuento de 10 %: − Bs 11.60 · Cliente frecuente',
        'Con descuento en Papas fritas: − Bs 5.00 · Llegó frío',
        'Con descuento: − Bs 20.00 · Canje · 60000001'
    ]);
    assert.equal(textoDescuentoDeLinea(deUnProducto), 'Con descuento: − Bs 5.00 · Llegó frío');
    assert.deepEqual(textosDeDescuentos({ productos: [], juegos: [] }), []);
});

test('avisa que el descuento de toda la cuenta todavía falta restarlo de los precios', () => {
    assert.equal(textoReparto([general]), 'El descuento de 10 % se reparte entre todo lo pedido.');
    assert.equal(
        textoReparto([{ ...general, tipo: 'MONTO', valor: 15, descontado: 15 }]),
        'El descuento de Bs 15.00 se reparte entre todo lo pedido.'
    );
    assert.match(textoReparto([general, general]), /^Los descuentos de toda la cuenta se reparten/);
    assert.equal(textoReparto([deUnProducto]), '');
    assert.equal(textoReparto(undefined), '');
});

test('el precio es por unidad y dice cuántas pagó otra persona', () => {
    assert.equal(textoPrecio({ precio_unitario: 18, pagadas: 0, pendientes: 2 }), 'Bs 18.00 cada uno');
    assert.equal(textoPrecio({ precio_unitario: 18, pagadas: 1, pendientes: 1 }), 'Bs 18.00 cada uno · 1 ya pagado');
    assert.equal(textoPrecio({ precio_unitario: 18, pagadas: 2, pendientes: 1 }), 'Bs 18.00 cada uno · 2 ya pagados');
    assert.equal(textoPrecio({ precio_unitario: 35, pagadas: 1, pendientes: 0 }), 'Bs 35.00 cada uno');
});

test('un cobro hecho dice la hora de Bolivia y cómo se pagó', () => {
    const pagos = [
        { tipo: 'QR', monto: 4.4 },
        { tipo: 'EFECTIVO', monto: 100 }
    ];
    assert.deepEqual(datosDelCobro({ fecha: '2026-12-30T21:05:00Z', pagos }), {
        hora: '17:05',
        pagos: [
            { monto: 'Bs 100.00', forma: 'en efectivo' },
            { monto: 'Bs 4.40', forma: 'por QR' }
        ]
    });
});

test('al cerrar sin cobrar dice cuánto se perdona (RN-07)', () => {
    assert.equal(textoNadaPorCobrar({ falta: 0 }), 'Al cerrar la cuenta, la mesa queda libre.');
    assert.equal(
        textoNadaPorCobrar({ falta: 0.3 }),
        'Se perdonan Bs 0.30 de redondeo. Al cerrar la cuenta, la mesa queda libre.'
    );
});

const ventana = () => {
    const html = readFileSync(new URL('../html/productos.html', import.meta.url), 'utf8');
    const desde = html.slice(html.indexOf('<dialog id="payment-modal"'));
    return desde.slice(0, desde.indexOf('</dialog>'));
};

test('al abrir, el foco empieza en la ×: un Enter no cobra', () => {
    const conFoco = [...ventana().matchAll(/<[^>]*\bautofocus\b[^>]*>/g)];
    assert.equal(conFoco.length, 1);
    assert.match(conFoco[0][0], /id="close-payment-modal"/);
});

test('el orden que pidió Marcelo (#519): Descuento bajo las opciones; lo que falta y lo pagado bajo «A cobrar»', () => {
    const html = ventana();
    const orden = [
        'id="cobro-opciones"',
        'id="btn-cobro-descuento"',
        'class="cobro-como"',
        'id="payment-total-display"',
        'id="cobro-falta"',
        'id="cobro-pagado"',
        'id="input-pago-efectivo"',
        'id="cobro-efectivo-registrar"',
        'id="payment-change-display"',
        'id="btn-cancel-payment"',
        'id="btn-confirm-payment"'
    ];
    const lugares = orden.map((trozo) => html.indexOf(trozo));
    assert.ok(!lugares.includes(-1), `falta ${orden[lugares.indexOf(-1)]}`);
    assert.deepEqual(
        lugares,
        [...lugares].sort((a, b) => a - b)
    );
    assert.match(html, /<button type="button" id="btn-cancel-payment"[^>]* data-cerrar>/);
});
