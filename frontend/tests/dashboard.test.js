import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularRango, textoMesas, listaAtrasosHTML, etiquetasDeFechas } from '../js/modules/adminDashboard.js';

test('el panel muestra la ocupación y los descuentos por empleado con nombres seguros', () => {
    assert.equal(textoMesas({ ocupadas: 2, total: 7 }), '2 de 7');
    assert.match(listaAtrasosHTML([]), /Sin atrasos/);
    const html = listaAtrasosHTML([
        { nombre: '<Ana>', cantidad: 3, porcentaje_acumulado: 10, monto_acumulado: 0.3, quitados: 1 }
    ]);
    for (const texto of ['&lt;Ana&gt;', '3 atrasos', '10%', 'Bs 0.30', '1 quitado']) assert.ok(html.includes(texto));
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
