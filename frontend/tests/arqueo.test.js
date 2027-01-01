// Arqueo de la caja en la pantalla del día (#65): el resultado que se muestra y qué avisos se aceptan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    crearAvisos,
    filasDelCierre,
    textoConteoAnterior,
    textoDiferencia,
    textoSinConfirmar,
    textoSinEntregar,
    textosSinEntregar
} from '../js/arqueo.js';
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

test('con tres avisos seguidos, aceptar uno no olvida los anteriores (#346)', () => {
    const avisos = crearAvisos();
    assert.deepEqual(avisos.cuerpo(), {});
    avisos.aceptarSinConfirmar();
    assert.deepEqual(avisos.cuerpo(), { cerrar_sin_confirmar: true });
    avisos.aceptarSinEntregar();
    assert.deepEqual(avisos.cuerpo(), { cerrar_sin_confirmar: true, cerrar_sin_entregar: true });
    avisos.aceptarDiferencia();
    assert.deepEqual(avisos.cuerpo(' Hielo '), {
        cerrar_sin_confirmar: true,
        cerrar_sin_entregar: true,
        aceptar_diferencia: true,
        nota_arqueo: 'Hielo'
    });
    avisos.olvidar();
    assert.deepEqual(avisos.cuerpo(), {});
});

test('la comida sin entregar dice cuántas unidades, qué plato y de qué mesa (#346)', () => {
    const fila = { cantidad: 2, producto: { nombre: 'Nachos' }, mesa: { numero: 1, nombre: 'Ventana' }, orden_id: 51 };
    assert.equal(textoSinEntregar(fila), '2 × Nachos · Mesa 1 · orden 51');
    assert.equal(textoSinEntregar({ ...fila, mesa: null }), '2 × Nachos · Sin mesa · orden 51');
});

test('el aviso de comida cuenta unidades, y con una sola habla en singular (#441)', () => {
    assert.deepEqual(textosSinEntregar([{ cantidad: 2 }, { cantidad: 1 }]), [
        'Quedaron 3 productos sin entregar',
        'Márcalos en la app del personal o cierra así.'
    ]);
    assert.equal(textosSinEntregar([{ cantidad: 1 }])[0], 'Quedó 1 producto sin entregar');
});

test('una llegada sin confirmar dice la hora de Bolivia, y un permiso se dice con palabras (#441)', () => {
    const llegada = { empleado: { nombre: 'Ana' }, fecha_hora_llegada: '2026-12-30T21:05:00.000Z' };
    assert.equal(textoSinConfirmar({ ...llegada, estado: 'PRESENTE' }), 'Ana · 17:05');
    assert.equal(textoSinConfirmar({ ...llegada, estado: 'PERMISO' }), 'Ana · Tiene permiso');
});

test('el redondeo se muestra sin el código de la regla (#441)', () => {
    const filas = Object.fromEntries(filasDelCierre({ resumen: { ...RESUMEN, redondeo: 0.3 } }));
    assert.equal(filas['Redondeo'], 'Bs 0.30');
});

test('la pantalla del día: el aviso de faltas va antes de los botones y Enter no acepta ningún aviso (#441)', () => {
    const html = readFileSync(new URL('../html/cerrado.html', import.meta.url), 'utf8');
    const formulario = html.slice(html.indexOf('id="form-dia"'), html.indexOf('id="reabrir"'));
    const faltas = formulario.indexOf('queda con falta. Revisa Asistencia antes de cerrar.');
    assert.ok(formulario.indexOf('id="dia-contrasenia"') < faltas && faltas < formulario.indexOf('id="btn-volver"'));
    // Enter envía con el primer botón "submit" del formulario: tiene que ser el que no acepta nada
    const envian = [...formulario.matchAll(/<button type="submit"[^>]*id="([^"]+)"/g)].map(([, id]) => id);
    assert.deepEqual(envian, ['btn-dia', 'btn-sin-confirmar', 'btn-sin-entregar', 'btn-con-diferencia']);
});

test('ningún texto de la pantalla del día va en mayúsculas sostenidas (#441)', () => {
    const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');
    const textos = [...leer('html/cerrado.html').matchAll(/>([^<>]+)</g)].map(([, texto]) => texto);
    const gritados = [...textos, ...leer('js/cerrado.js').match(/'[^'\n]*'/g)].filter((t) =>
        /[A-ZÁÉÍÓÚÑ]{3,} /.test(t)
    );
    assert.deepEqual(gritados, []);
    assert.doesNotMatch(leer('css/vistas/cerrado.css'), /text-transform/);
});

test('cambiar el monto olvida la diferencia aceptada, pero no las llegadas ni la comida', () => {
    const avisos = crearAvisos();
    avisos.aceptarSinConfirmar();
    avisos.aceptarSinEntregar();
    avisos.aceptarDiferencia();
    avisos.olvidarDiferencia();
    assert.deepEqual(avisos.cuerpo('Hielo'), { cerrar_sin_confirmar: true, cerrar_sin_entregar: true });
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
