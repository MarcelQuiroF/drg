import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularSueldoNeto, lineasDescuento } from '../js/sueldoNeto.js';

test('aplica solo atrasos y faltas confirmados hasta cambiar las casillas', () => {
    const lineas = lineasDescuento([
        { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 20 },
        { estado: 'FALTA', aprobado: true },
        { estado: 'PERMISO', aprobado: true },
        { estado: 'PRESENTE', aprobado: false, descuento_porcentual: 10 },
        { estado: 'PRESENTE', aprobado: false, descuento_porcentual: 0 },
        { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 0 },
        { estado: 'FALTA', aprobado: false }
    ]);
    assert.deepEqual(
        lineas.map((l) => l.aceptado),
        [true, true, false, false, false, false]
    );
    assert.equal(calcularSueldoNeto(3000, 20, lineas), 2820);
    lineas[1].aceptado = false;
    lineas[2].aceptado = true;
    lineas[3].aceptado = true;
    assert.equal(calcularSueldoNeto(3000, 20, lineas), 2805);
});

test('redondea al final y evita dividir entre cero', () => {
    assert.equal(calcularSueldoNeto(1000, 3, [{ porcentaje: 200, aceptado: true }]), 333.33);
    assert.equal(calcularSueldoNeto(1234.56, 20, []), 1234.56);
    assert.equal(calcularSueldoNeto(1000, 0, []), null);
});
