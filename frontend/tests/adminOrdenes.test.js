// Órdenes de un día en el panel (#46): quién abrió y quién cobró cada una.
import test from 'node:test';
import assert from 'node:assert/strict';
import { celdasDeLaOrden, textosDeCobros } from '../js/modules/adminOrdenes.js';

const FECHA = '2026-12-20';
const orden = {
    id: 46,
    mesa: { id: 3, nombre: 'Mesa 3', numero: 3 },
    abierta_en: '2026-12-20T23:05:00.000Z', // 19:05 en Bolivia
    abierta_por: { id: 3, nombre: 'Ana' },
    estado: 'COBRADA',
    total: 60,
    cobrada_en: '2026-12-21T04:10:00.000Z',
    cobros: [
        {
            id: 1,
            fecha: '2026-12-21T01:40:00.000Z', // 21:40
            monto: 35,
            pagos: [
                { tipo: 'EFECTIVO', monto: 30 },
                { tipo: 'QR', monto: 5 }
            ],
            registrado_por: { id: 2, nombre: 'Beto' }
        },
        {
            id: 2,
            fecha: '2026-12-21T04:10:00.000Z', // 00:10 del día siguiente
            monto: 25,
            pagos: [{ tipo: 'QR', monto: 25 }],
            registrado_por: { id: 3, nombre: 'Ana' }
        }
    ]
};

test('muestra quién abrió y una línea por cobro, con la fecha si fue otro día', () => {
    assert.deepEqual(celdasDeLaOrden(orden, FECHA), [
        ['#46'],
        ['Mesa 3'],
        ['Ana · 19:05'],
        ['Cobrada'],
        ['Bs 60.00'],
        ['Beto · 21:40 · Bs 30.00 efectivo + Bs 5.00 QR', 'Ana · 21/12/2026 00:10 · Bs 25.00 QR']
    ]);
});

test('una orden de antes del cambio dice que no hay registro: no toma a quien cobró', () => {
    const [, , abrio, , , cobro] = celdasDeLaOrden({ ...orden, abierta_por: null }, FECHA);
    assert.deepEqual(abrio, ['Sin registro · 19:05']);
    assert.match(cobro[0], /^Beto/);
});

test('un cobro sin quién lo registró también lo dice', () => {
    const [texto] = textosDeCobros({ ...orden, cobros: [{ ...orden.cobros[0], registrado_por: null }] }, FECHA);
    assert.match(texto, /^Sin registro · 21:40/);
});

test('sin cobros: una orden abierta no muestra a nadie y una cerrada dice que fue sin pago', () => {
    assert.deepEqual(textosDeCobros({ ...orden, estado: 'ABIERTA', cobros: [] }, FECHA), ['—']);
    assert.deepEqual(textosDeCobros({ ...orden, total: 0, cobros: [] }, FECHA), ['Cerrada sin pago']);
});
