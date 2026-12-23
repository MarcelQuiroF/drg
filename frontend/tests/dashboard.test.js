import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularRango } from '../js/modules/adminDashboard.js';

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
