// El panel de la orden (#433): la cuenta como una resta y la mesa sin orden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resumenDeCuenta } from '../js/cuentaOrden.js';

const cuenta = (datos = {}) => ({
    subtotal: 116,
    total: 116,
    pagado: 0,
    falta: 116,
    lista_descuentos: [],
    productos: [{ id: 31, nombre: 'Cappuccino' }],
    juegos: [],
    ...datos
});
const descuento = (datos = {}) => ({
    id: 5,
    tipo: 'PORCENTAJE',
    valor: 10,
    motivo: 'Cliente frecuente',
    item: null,
    descontado: 11.6,
    canje: null,
    ...datos
});

test('sin descuentos solo se ve el total', () => {
    assert.deepEqual(resumenDeCuenta(cuenta()), {
        subtotal: null,
        descuentos: [],
        total: 'Bs 116.00',
        pagado: null
    });
});

test('con descuento se lee como una resta, con los montos que manda el servidor', () => {
    const resumen = resumenDeCuenta(cuenta({ total: 104.4, lista_descuentos: [descuento()] }));
    assert.equal(resumen.subtotal, 'Bs 116.00');
    assert.equal(resumen.descuentos[0].texto, 'Descuento 10 % · Cliente frecuente');
    assert.equal(resumen.descuentos[0].monto, '− Bs 11.60');
    assert.equal(resumen.total, 'Bs 104.40');
});

test('el descuento de un producto dice de cuál es', () => {
    const item = { tipo: 'producto', id: 31 };
    const resumen = resumenDeCuenta(cuenta({ lista_descuentos: [descuento({ item })] }));
    assert.equal(resumen.descuentos[0].texto, 'Descuento 10 % · Cliente frecuente (Cappuccino)');
});

test('con un cobro parcial dice lo pagado y lo que falta', () => {
    assert.equal(resumenDeCuenta(cuenta({ pagado: 50, falta: 66 })).pagado, 'Pagado Bs 50.00 · Falta Bs 66.00');
});

test('la orden sin abrir tiene los cinco botones apagados y lo dice', () => {
    const html = readFileSync(new URL('../html/productos.html', import.meta.url), 'utf8');
    const acciones = ['agregar-descuento', 'id="btn-notepad"', 'imprimir', 'id="btn-mover-orden"', 'cobrar'];
    for (const marca of acciones) {
        const boton = html.match(new RegExp(`<button[^>]*${marca}[^>]*>`));
        assert.ok(boton?.[0].includes('disabled'), marca);
    }
    assert.ok(html.includes('Sin orden abierta'));
    assert.ok(!html.includes('(ID:'));
});
