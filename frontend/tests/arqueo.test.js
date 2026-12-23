// Arqueo de la caja en la pantalla del día (#65): el resultado que se muestra y qué avisos se aceptan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearAvisos, filasDelCierre, textoConteoAnterior, textoDiferencia } from '../js/arqueo.js';
import { montoDesdeCeroEnCentavos, montoEnCentavos } from '../js/compartido/dinero.js';

const RESUMEN = {
    ordenes: 9,
    ingresos: 750.5,
    efectivo: 340.5,
    qr: 410,
    descuentos: { cantidad: 1, monto: 11 },
    redondeo: 0
};

test('el día cerrado muestra el arqueo completo', () => {
    const caja = { esperado: 540.5, contado: 535.5, diferencia: -5, nota: 'Se compró hielo' };
    assert.deepEqual(filasDelCierre({ monto_inicial: '200.00', resumen: { ...RESUMEN, caja } }), [
        ['Órdenes cobradas', 9],
        ['Total cobrado', 'Bs 750.50'],
        ['Descuentos (1)', 'Bs 11.00'],
        ['Monto inicial', 'Bs 200.00'],
        ['Cobrado en efectivo', 'Bs 340.50'],
        ['Debería haber en caja', 'Bs 540.50'],
        ['Contado', 'Bs 535.50'],
        ['Diferencia', 'Faltan Bs 5.00'],
        ['Nota del arqueo', 'Se compró hielo'],
        ['Dinero entrante a la cuenta (QR)', 'Bs 410.00']
    ]);
});

test('un cierre de antes de #65 no inventa un arqueo', () => {
    const nombres = filasDelCierre({ monto_inicial: null, resumen: RESUMEN }).map(([nombre]) => nombre);
    assert.deepEqual(nombres.slice(3), ['Cobrado en efectivo', 'Dinero entrante a la cuenta (QR)']);
});

test('sin monto inicial dice que no se anotó, no 0', () => {
    const caja = { esperado: null, contado: 100, diferencia: null, nota: null };
    const filas = Object.fromEntries(filasDelCierre({ monto_inicial: null, resumen: { ...RESUMEN, caja } }));
    assert.equal(filas['Monto inicial'], 'No se anotó');
    assert.equal(filas['Diferencia'], 'No se puede calcular');
    assert.equal('Debería haber en caja' in filas, false);
});

test('la diferencia se dice con palabras, sin signos', () => {
    assert.equal(textoDiferencia(0), 'Sin diferencia');
    assert.equal(textoDiferencia(10), 'Sobran Bs 10.00');
});

test('un día reabierto recuerda lo contado en el último cierre', () => {
    const reapertura = (contado) => ({ resumen_anterior: { caja: { contado } } });
    assert.match(textoConteoAnterior([reapertura(100), reapertura(535.5)]), /se contaron Bs 535\.50/);
    assert.match(textoConteoAnterior([reapertura(0)]), /se contaron Bs 0\.00/);
    assert.equal(textoConteoAnterior([{ resumen_anterior: { efectivo: 10 } }]), '');
    assert.equal(textoConteoAnterior([]), '');
});

test('con dos avisos seguidos, aceptar el segundo no olvida el primero', () => {
    const avisos = crearAvisos();
    assert.deepEqual(avisos.cuerpo(), {});
    avisos.aceptarSinConfirmar();
    assert.deepEqual(avisos.cuerpo(), { cerrar_sin_confirmar: true });
    avisos.aceptarDiferencia();
    assert.deepEqual(avisos.cuerpo(' Hielo '), {
        cerrar_sin_confirmar: true,
        aceptar_diferencia: true,
        nota_arqueo: 'Hielo'
    });
});

test('cambiar el monto olvida la diferencia aceptada, pero no las llegadas', () => {
    const avisos = crearAvisos();
    avisos.aceptarSinConfirmar();
    avisos.aceptarDiferencia();
    avisos.olvidarDiferencia();
    assert.deepEqual(avisos.cuerpo('Hielo'), { cerrar_sin_confirmar: true });
});

test('el dinero de la caja acepta 0 y un cobro no; vacío no es 0 en ninguno', () => {
    for (const cero of [0, '0', '0.00']) {
        assert.equal(montoDesdeCeroEnCentavos(cero), 0);
        assert.equal(montoEnCentavos(cero), null);
    }
    for (const malo of ['', '  ', null, undefined, false, [], -1, '1.234', 'x']) {
        assert.equal(montoDesdeCeroEnCentavos(malo), null);
    }
    assert.equal(montoDesdeCeroEnCentavos('540.50'), 54050);
});
