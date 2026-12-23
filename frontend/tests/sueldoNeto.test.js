import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularSueldoNeto, lineasDescuento } from '../js/sueldoNeto.js';

test('aplica solo atrasos y faltas confirmados hasta cambiar las casillas', () => {
    const lineas = lineasDescuento([
        { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 20 },
        { estado: 'FALTA', aprobado: true, descuento_porcentual: 100 },
        { estado: 'PERMISO', aprobado: true, descuento_porcentual: 100 },
        { estado: 'PRESENTE', aprobado: false, descuento_porcentual: 10 },
        { estado: 'PRESENTE', aprobado: false, descuento_porcentual: 0 },
        { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 0 },
        { estado: 'FALTA', aprobado: false, descuento_porcentual: 100 }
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

test('un descuento que el administrador quitó no resta del sueldo (#331)', () => {
    const quitado = { descuento_quitado: true, descuento_porcentual: 0 };
    const lineas = lineasDescuento([
        { estado: 'FALTA', aprobado: true, ...quitado },
        { estado: 'PRESENTE', aprobado: true, ...quitado },
        { estado: 'FALTA', aprobado: false, ...quitado }
    ]);
    // Solo queda la que está sin confirmar, para aceptarla o no, y vale 0 %
    assert.equal(lineas.length, 1);
    lineas[0].aceptado = true;
    assert.equal(calcularSueldoNeto(3000, 20, lineas), 3000);
});
