import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    armarReservas,
    armarCierre,
    armarCobro,
    armarDescuento,
    mostrarValor,
    filaCambio
} from '../js/modules/adminConfiguracion.js';

test('reservas envía solo los tiempos como números y conserva el cero', () => {
    const datos = { minutos_tolerancia: '0', ventana_llegada: '15', ventana_bloqueo: '30', precio_entrada: '7' };
    const claves = ['minutos_tolerancia', 'ventana_llegada', 'ventana_bloqueo'];
    assert.deepEqual(armarReservas(claves, datos), {
        configuraciones: [
            { clave: 'minutos_tolerancia', valor: 0 },
            { clave: 'ventana_llegada', valor: 15 },
            { clave: 'ventana_bloqueo', valor: 30 }
        ]
    });
    assert.throws(() => armarReservas(claves, { ...datos, ventana_llegada: '' }));
});

test('un descuento de asistencia manda los números como número (#335)', () => {
    assert.deepEqual(armarDescuento({ condicion: 'MAS_DE', minutos: '25', tipo: 'MONTO', valor: '12.50' }), {
        condicion: 'MAS_DE',
        minutos: 25,
        tipo: 'MONTO',
        valor: 12.5
    });
    assert.deepEqual(armarDescuento({ tipo: 'PORCENTAJE', valor: '0' }), { tipo: 'PORCENTAJE', valor: 0 });
});

test('cobro conserva los decimales y no incluye claves de reservas', () => {
    for (const modo of ['TAMANO', 'ENTRADA']) {
        assert.deepEqual(armarCobro({ modo_cobro_juegos: modo, precio_entrada: '7.50', ventana_llegada: '1' }), {
            modo_cobro_juegos: modo,
            precio_entrada: '7.50'
        });
    }
});

test('el cierre manda solo su interruptor (#346)', () => {
    assert.deepEqual(armarCierre({ avisar_comida_sin_entregar: 'NO', ventana_llegada: '1' }), {
        avisar_comida_sin_entregar: 'NO'
    });
});

test('el historial muestra opciones y unidades del catálogo y conserva valores desconocidos', () => {
    const modo = { opciones: [{ valor: 'TAMANO', etiqueta: 'Por tamaño de juego' }] };
    assert.equal(mostrarValor(modo, 'TAMANO'), 'Por tamaño de juego');
    assert.equal(mostrarValor(modo, 'ANTIGUO'), 'ANTIGUO');
    assert.equal(mostrarValor({ unidad: 'min' }, 0), '0 min');
    assert.equal(mostrarValor(undefined, null), '—');
});

test('el historial muestra la fecha boliviana, el empleado y ambos importes', () => {
    assert.deepEqual(
        filaCambio(
            {
                fecha: '2026-12-16T01:05:00Z',
                empleado: { nombre: 'Admin' },
                etiqueta: 'Entrada',
                valor_anterior: '0.00',
                valor_nuevo: '7.50'
            },
            { unidad: 'Bs' }
        ),
        ['2026-12-15 21:05', 'Admin', 'Entrada', '0.00 Bs', '7.50 Bs']
    );
});
