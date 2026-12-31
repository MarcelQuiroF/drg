import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularSueldoNeto, lineasDescuento, textoDescuento, textoDescuentoDelDia } from '../js/sueldoNeto.js';

test('aplica solo atrasos y faltas confirmados hasta cambiar las casillas', () => {
    const lineas = lineasDescuento([
        { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 20 },
        { estado: 'FALTA', aprobado: true, descuento_porcentual: 100 },
        { estado: 'PERMISO', aprobado: false, descuento_porcentual: 100 },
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

test('un monto fijo se resta en Bs, junto con los porcentajes (#335)', () => {
    const fijo = { estado: 'PRESENTE', aprobado: true, descuento_porcentual: 0, descuento_monto: 20 };
    assert.equal(calcularSueldoNeto(3000, 20, lineasDescuento([fijo])), 2980);
    const falta = { estado: 'FALTA', aprobado: true, descuento_porcentual: 100, descuento_monto: 0 };
    assert.equal(calcularSueldoNeto(3000, 20, lineasDescuento([fijo, falta])), 2830);
    assert.equal(calcularSueldoNeto(3000, 20, lineasDescuento([{ ...fijo, aprobado: false }])), 3000);
    assert.equal(calcularSueldoNeto(1000, 20, lineasDescuento([{ ...fijo, descuento_monto: 0.1 }])), 999.9);
});

test('los montos fijos no dejan un sueldo negativo (#335)', () => {
    const lineas = [{ porcentaje: 0, monto: 500, aceptado: true }];
    assert.equal(calcularSueldoNeto(300, 20, lineas), 0);
});

test('un permiso confirmado sin descuento no aparece en la lista; con descuento, se aplica (#335)', () => {
    const permiso = { estado: 'PERMISO', aprobado: true, descuento_porcentual: 0, descuento_monto: 0 };
    assert.deepEqual(lineasDescuento([permiso]), []);
    assert.equal(lineasDescuento([{ ...permiso, descuento_porcentual: 50 }])[0].aceptado, true);
});

test('el descuento se escribe en % o en Bs', () => {
    assert.equal(textoDescuento(10, 0), '10 %');
    assert.equal(textoDescuento(null, '12.50'), 'Bs 12.50');
    assert.equal(textoDescuento(0, 0), '');
    assert.equal(textoDescuento(undefined, undefined), '');
});

test('en una lista, el porcentaje se lee «del día» y el monto en Bs (#440)', () => {
    assert.equal(textoDescuentoDelDia(100, 0), '100 % del día');
    assert.equal(textoDescuentoDelDia(0, 12.5), 'Bs 12.50');
    assert.equal(textoDescuentoDelDia(0, 0), '');
});
