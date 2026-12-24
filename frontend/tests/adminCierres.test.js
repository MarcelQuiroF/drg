// Historial de cierres en el panel (#347): qué se muestra de lo guardado en cada cierre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claseDeDiferencia, celdasDelDia, montosDelCierre, textosDeReapertura } from '../js/modules/adminCierres.js';

const jornada = {
    fecha: '2026-12-20',
    abierta_en: '2026-12-20T13:00:00.000Z', // 09:00 en Bolivia
    cerrada_en: '2026-12-21T04:30:00.000Z', // 00:30 del día siguiente
    abridor: { nombre: 'Ana' },
    cerrador: { nombre: 'Beto' },
    monto_inicial: '200.00',
    resumen: {
        efectivo: 38,
        qr: 30,
        caja: { esperado: 238, contado: 233, diferencia: -5, nota: 'Se compró hielo' }
    },
    reaperturas: []
};

test('un día con arqueo muestra lo guardado, y la fecha del cierre si fue otro día', () => {
    assert.deepEqual(celdasDelDia(jornada), [
        '20/12/2026',
        'Ana · 09:00',
        'Beto · 21/12/2026 00:30',
        'Bs 38.00',
        'Bs 30.00',
        'Bs 200.00',
        'Bs 233.00',
        'Faltan Bs 5.00',
        'Se compró hielo'
    ]);
});

test('no recalcula: la diferencia es la guardada aunque las otras cifras no den', () => {
    const resumen = { efectivo: 999, qr: 0, caja: { esperado: 238, contado: 238, diferencia: 0, nota: null } };
    const montos = montosDelCierre(resumen, '200.00');
    assert.equal(montos.diferencia, 'Sin diferencia');
    assert.equal(montos.nota, '—');
});

test('un día anterior al arqueo dice que no se anotó, no 0', () => {
    assert.deepEqual(montosDelCierre({ efectivo: 0, qr: 10 }, null), {
        efectivo: 'Bs 0.00',
        qr: 'Bs 10.00',
        inicial: 'No se anotó',
        contado: 'No se anotó',
        diferencia: 'No se anotó',
        nota: 'No se anotó'
    });
});

test('con arqueo y sin monto inicial no hay diferencia que calcular', () => {
    const resumen = { efectivo: 10, qr: 0, caja: { esperado: null, contado: 50, diferencia: null, nota: null } };
    const montos = montosDelCierre(resumen, null);
    assert.equal(montos.inicial, 'No se anotó');
    assert.equal(montos.contado, 'Bs 50.00');
    assert.equal(montos.diferencia, 'No se puede calcular');
});

test('un día reabierto muestra quién, por qué y el cierre anterior', () => {
    const [texto] = textosDeReapertura({
        ...jornada,
        reaperturas: [
            {
                reabridor: { nombre: 'Carla' },
                reabierta_en: '2026-12-21T00:00:00.000Z',
                motivo: 'Faltó una venta',
                cerradorAnterior: { nombre: 'Beto' },
                cierre_anterior_en: '2026-12-20T23:00:00.000Z',
                resumen_anterior: { efectivo: 20, qr: 0 }
            }
        ]
    });
    assert.equal(texto.reapertura, 'Reabierto por Carla · 20:00. Motivo: Faltó una venta');
    assert.match(
        texto.anterior,
        /^Cierre anterior \(Beto · 19:00\): efectivo Bs 20\.00 · QR Bs 0\.00 · contado No se anotó/
    );
});

test('la columna Diferencia se pinta según si cuadra; sin arqueo, sin color', () => {
    assert.equal(claseDeDiferencia({ caja: { diferencia: 0 } }), 'cuadra');
    assert.equal(claseDeDiferencia({ caja: { diferencia: -10 } }), 'no-cuadra');
    assert.equal(claseDeDiferencia({ caja: { diferencia: null } }), '');
    assert.equal(claseDeDiferencia({ efectivo: 5 }), '');
});
