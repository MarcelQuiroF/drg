import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    armarReservas,
    armarCierre,
    armarCobro,
    armarDescuento,
    mostrarValor,
    filaCambio,
    textoCambio,
    huella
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

test('el historial dice quién y cuándo, y debajo de la pregunta qué cambió (#451)', () => {
    assert.deepEqual(
        filaCambio(
            {
                fecha: '2026-12-16T01:05:00Z',
                empleado: { nombre: 'Admin' },
                etiqueta: 'Entrada por persona',
                valor_anterior: '8.00',
                valor_nuevo: '10.00'
            },
            { unidad: 'Bs' }
        ),
        [
            ['15/12/2026 21:05', 'Admin'],
            ['Entrada por persona', 'De Bs 8.00 a Bs 10.00']
        ]
    );
});

test('cada cambio pone la unidad una vez, y un 1 o 0 se lee como sí o no (#451)', () => {
    assert.equal(textoCambio({ tipo: 'ENTERO', unidad: 'min', minimo: 0, maximo: 1440 }, '45', '60'), 'De 45 a 60 min');
    assert.equal(textoCambio({ tipo: 'ENTERO', minimo: 0, maximo: 1 }, '0', '1'), 'De no a sí');
    const aviso = {
        opciones: [
            { valor: 'SI', etiqueta: 'Sí, avisar' },
            { valor: 'NO', etiqueta: 'No avisar' }
        ]
    };
    assert.equal(textoCambio(aviso, 'SI', 'NO'), 'De «Sí, avisar» a «No avisar»');
    assert.equal(textoCambio(undefined, 'a', 'b'), 'De a a b');
});

test('«Guardar» compara con lo guardado: volver al mismo valor o escribirlo distinto no es un cambio (#451)', () => {
    const guardado = huella({ minutos_tolerancia: '30', precio_entrada: '10.00', modo: 'TAMANO' });
    assert.equal(huella({ minutos_tolerancia: '30', precio_entrada: '10', modo: 'TAMANO' }), guardado);
    assert.notEqual(huella({ minutos_tolerancia: '20', precio_entrada: '10.00', modo: 'TAMANO' }), guardado);
    assert.notEqual(huella({ minutos_tolerancia: '', precio_entrada: '10.00', modo: 'TAMANO' }), guardado);
    // Un tramo de más o de menos también es un cambio
    assert.notEqual(huella({ atrasos: [{ minutos: 10 }] }), huella({ atrasos: [] }));
});
