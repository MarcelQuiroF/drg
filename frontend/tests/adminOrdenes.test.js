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

test('muestra quién abrió y un dato por cobro, con el nombre y la hora por separado', () => {
    assert.deepEqual(celdasDeLaOrden(orden, FECHA), [
        [{ texto: '#46' }],
        [{ texto: 'Mesa 3' }],
        [{ texto: 'Ana', detalle: '19:05' }],
        [{ texto: 'Cobrada' }],
        [{ texto: 'Bs 60.00' }],
        [
            { texto: 'Beto', detalle: '21:40 · Bs 30.00 efectivo + Bs 5.00 QR' },
            { texto: 'Ana', detalle: '00:10 del 21/12/2026 · Bs 25.00 QR' }
        ]
    ]);
});

test('una orden de antes del cambio dice que no hay registro: no toma a quien cobró', () => {
    const [, , abrio, , , cobro] = celdasDeLaOrden({ ...orden, abierta_por: null }, FECHA);
    assert.deepEqual(abrio, [{ texto: 'Sin registro', detalle: '19:05' }]);
    assert.equal(cobro[0].texto, 'Beto');
});

test('un cobro sin quién lo registró también lo dice', () => {
    const [dato] = textosDeCobros({ ...orden, cobros: [{ ...orden.cobros[0], registrado_por: null }] }, FECHA);
    assert.equal(dato.texto, 'Sin registro');
});

test('sin cobros: una orden abierta todavía no se cobró y una cerrada se cerró sin pago', () => {
    assert.deepEqual(textosDeCobros({ ...orden, estado: 'ABIERTA', cobros: [] }, FECHA), [{ texto: 'Todavía no' }]);
    assert.deepEqual(textosDeCobros({ ...orden, total: 0, cobros: [] }, FECHA), [{ texto: 'Se cerró sin pago' }]);
});
