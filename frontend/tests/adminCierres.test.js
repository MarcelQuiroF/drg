// Historial de cierres en el panel (#347): qué se muestra de lo guardado en cada cierre.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    claseDeDiferencia,
    celdasDelDia,
    montosDelCierre,
    quienDelDia,
    textoPaginas,
    textosDeReapertura
} from '../js/modules/adminCierres.js';

const jornada = {
    fecha: '2026-12-20',
    abierta_en: '2026-12-20T13:00:00.000Z', // 09:00 en Bolivia
    cerrada_en: '2026-12-21T04:30:00.000Z', // 00:30 del día siguiente
    abridor: { id: 1, nombre: 'Ana' },
    cerrador: { id: 2, nombre: 'Beto' },
    monto_inicial: '200.00',
    resumen: {
        efectivo: 38,
        qr: 30,
        caja: { esperado: 238, contado: 233, diferencia: -5, nota: 'Se compró hielo' }
    },
    reaperturas: []
};

test('un día con arqueo se lee como una cuenta, y dice la fecha del cierre si fue otro día', () => {
    assert.deepEqual(celdasDelDia(jornada), [
        '20/12/2026',
        { nombres: ['Abrió Ana', 'Cerró Beto'], horas: 'De 09:00 a 00:30 del 21/12/2026' },
        'Bs 200.00',
        'Bs 38.00',
        'Bs 238.00',
        'Bs 233.00',
        'Faltan Bs 5.00',
        'Bs 30.00',
        'Se compró hielo'
    ]);
});

test('si abrió y cerró la misma persona, su nombre sale una sola vez', () => {
    const { nombres } = quienDelDia({ ...jornada, cerrador: { id: 1, nombre: 'Ana' } });
    assert.deepEqual(nombres, ['Ana']);
});

test('lo que debería haber es lo guardado, aunque las otras columnas no den', () => {
    const resumen = { efectivo: 999, qr: 0, caja: { esperado: 238, contado: 238, diferencia: 0, nota: null } };
    assert.equal(montosDelCierre(resumen, '200.00').esperado, 'Bs 238.00');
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
        esperado: 'No se anotó',
        contado: 'No se anotó',
        diferencia: 'No se anotó',
        nota: 'No se anotó'
    });
});

test('con arqueo y sin monto inicial no hay diferencia que calcular', () => {
    const resumen = { efectivo: 10, qr: 0, caja: { esperado: null, contado: 50, diferencia: null, nota: null } };
    const montos = montosDelCierre(resumen, null);
    assert.equal(montos.inicial, 'No se anotó');
    assert.equal(montos.esperado, 'No se puede calcular');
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
    assert.equal(texto.reapertura, 'Carla reabrió el día a las 20:00: Faltó una venta');
    assert.equal(texto.anterior, 'Antes de reabrir: efectivo Bs 20.00 · QR Bs 0.00 · contado No se anotó');
});

test('antes de reabrir: con arqueo dice la diferencia y conserva la nota', () => {
    const caja = { esperado: 220, contado: 210, diferencia: -10, nota: 'Faltó cambio' };
    const [texto] = textosDeReapertura({
        ...jornada,
        reaperturas: [{ reabierta_en: '2026-12-21T00:00:00.000Z', resumen_anterior: { efectivo: 20, qr: 0, caja } }]
    });
    assert.equal(
        texto.anterior,
        'Antes de reabrir: efectivo Bs 20.00 · QR Bs 0.00 · contado Bs 210.00 · Faltan Bs 10.00 · nota: Faltó cambio'
    );
});

test('la etiqueta de Diferencia tiene tres casos; sin diferencia anotada, no hay etiqueta', () => {
    assert.equal(claseDeDiferencia({ caja: { diferencia: 0 } }), 'cuadra');
    assert.equal(claseDeDiferencia({ caja: { diferencia: -10 } }), 'faltan');
    assert.equal(claseDeDiferencia({ caja: { diferencia: 2 } }), 'sobran');
    assert.equal(claseDeDiferencia({ caja: { diferencia: null } }), '');
    assert.equal(claseDeDiferencia({ efectivo: 5 }), '');
});

test('con una sola página solo dice cuántos días son; con más, también la página', () => {
    assert.deepEqual(textoPaginas({ pagina: 1, total: 6, por_pagina: 20 }), { paginas: 1, texto: '6 días cerrados' });
    assert.deepEqual(textoPaginas({ pagina: 2, total: 27, por_pagina: 20 }), {
        paginas: 2,
        texto: 'Página 2 de 2 · 27 días cerrados'
    });
    assert.equal(textoPaginas({ pagina: 1, total: 1, por_pagina: 20 }).texto, '1 día cerrado');
});
