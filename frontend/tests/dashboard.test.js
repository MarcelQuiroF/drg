import test from 'node:test';
import assert from 'node:assert/strict';
import {
    calcularRango,
    textoMesas,
    listaAtrasosHTML,
    etiquetasDeFechas,
    textoDescuentoAtrasos,
    textoVeces,
    textoPersonas,
    textoReparto,
    mostrarEntradas,
    revisarFechas
} from '../js/modules/adminDashboard.js';

test('el panel muestra la ocupación y los descuentos por empleado con nombres seguros', () => {
    assert.equal(textoMesas({ ocupadas: 2, total: 7 }), '2 de 7');
    assert.match(listaAtrasosHTML([]), /Nadie llegó tarde en estas fechas/);
    const html = listaAtrasosHTML([
        { nombre: '<Ana>', cantidad: 3, porcentaje_acumulado: 10, monto_acumulado: 0.3, quitados: 1 }
    ]);
    for (const texto of ['&lt;Ana&gt;', '3 atrasos', '10 % de un día', 'Bs 0.30', '1 descuento quitado'])
        assert.ok(html.includes(texto));
});

for (const [modo, hoy, inicio, fin] of [
    ['hoy', '2026-01-01', '2026-01-01', '2026-01-01'],
    ['ayer', '2026-01-01', '2025-12-31', '2025-12-31'],
    ['estaSemana', '2026-01-01', '2025-12-29', '2026-01-01'],
    ['estaSemana', '2026-01-05', '2026-01-05', '2026-01-05'],
    ['estaSemana', '2026-01-04', '2025-12-29', '2026-01-04'],
    ['semanaAnterior', '2026-01-04', '2025-12-22', '2025-12-28'],
    ['semanaAnterior', '2026-01-05', '2025-12-29', '2026-01-04'],
    ['esteMes', '2026-02-01', '2026-02-01', '2026-02-01'],
    ['esteMes', '2026-01-15', '2026-01-01', '2026-01-15'],
    ['semana', '2026-01-01', '2025-12-26', '2026-01-01'],
    ['mes', '2026-01-01', '2025-12-03', '2026-01-01'],
    ['todos', '2026-01-01', '', '']
]) {
    test(`${modo} el ${hoy} en Bolivia (#332)`, () => {
        // En UTC ya es el día siguiente.
        assert.deepEqual(calcularRango(modo, new Date(hoy + 'T23:30:00-04:00')), { inicio, fin });
    });
}

test('las fechas de las gráficas se abrevian y llevan el año solo si el rango abarca varios', () => {
    assert.deepEqual(etiquetasDeFechas(['2026-12-08', '2026-12-18']), ['8 dic', '18 dic']);
    assert.deepEqual(etiquetasDeFechas(['2026-12-31', '2027-01-01']), ['31 dic 2026', '1 ene 2027']);
});

test('el descuento por atrasos se dice en %, en Bs o los dos, sin sumarlos (#446)', () => {
    assert.equal(textoDescuentoAtrasos(100, 0), 'Se descuenta el 100 % de un día');
    assert.equal(textoDescuentoAtrasos(0, 12.5), 'Se descuentan Bs 12.50');
    assert.equal(textoDescuentoAtrasos(20, 12.5), 'Se descuenta el 20 % de un día y Bs 12.50');
    assert.equal(textoDescuentoAtrasos(0, 0), 'No se descuenta nada');
    const html = listaAtrasosHTML([
        { nombre: 'Ana', cantidad: 1, porcentaje_acumulado: 0, monto_acumulado: 0, quitados: 2 }
    ]);
    assert.match(html, /1 atraso<br>No se descuenta nada · 2 descuentos quitados/);
});

test('singular y plural de veces y personas (#446)', () => {
    assert.equal(textoVeces(1), '1 vez');
    assert.equal(textoVeces(2), '2 veces');
    assert.equal(textoPersonas(1), '1 persona');
    assert.equal(textoPersonas(8), '8 personas');
});

test('el reparto entre efectivo y QR no sale si no hubo ventas (#446)', () => {
    assert.equal(textoReparto({ ingresos: 200, efectivo: 155, qr: 45 }), '77.5 % en efectivo · 22.5 % por QR');
    assert.equal(textoReparto({ ingresos: 0, efectivo: 0, qr: 0 }), '');
});

test('«Entradas» sale si se cobra entrada por persona o si en el período se cobró alguna (#446)', () => {
    const nada = { personas: 0, monto: 0 };
    assert.equal(mostrarEntradas('ENTRADA', nada), true);
    assert.equal(mostrarEntradas('TAMANO', nada), false);
    assert.equal(mostrarEntradas('TAMANO', undefined), false);
    assert.equal(mostrarEntradas('TAMANO', { personas: 3, monto: 30 }), true);
});

test('«Elegir fechas» empieza con el período que se veía, y vacía viniendo de «Todo» (#446)', () => {
    const hoy = new Date('2026-12-30T12:00:00-04:00');
    assert.deepEqual(calcularRango('semana', hoy), { inicio: '2026-12-24', fin: '2026-12-30' });
    assert.deepEqual(calcularRango('todos', hoy), { inicio: '', fin: '' });
});

test('las fechas a mano: a medias se espera y al revés se avisa (#446)', () => {
    assert.deepEqual(revisarFechas('2026-12-01', '2026-12-01').rango, { inicio: '2026-12-01', fin: '2026-12-01' });
    assert.deepEqual(revisarFechas('2026-12-01', ''), { rango: null, error: '' });
    assert.deepEqual(revisarFechas('2026-12-01', '0002-12-30'), { rango: null, error: '' });
    assert.match(revisarFechas('2026-12-30', '2026-12-01').error, /antes que/);
});
