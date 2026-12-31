// Asistencias del mes (#440): el resumen con palabras y el orden en que se ven las personas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumen, ordenar, quePaso } from '../js/modules/adminAsistencias.js';

const falta = { estado: 'FALTA', minutos: 0, aprobado: true, descuento_original: 100 };
const atraso = { estado: 'PRESENTE', minutos: 12, aprobado: true, descuento_original: 10 };
const aTiempo = { estado: 'PRESENTE', minutos: 0, aprobado: true, descuento_original: 0 };
const persona = (nombre, asistencias, porcentaje = 0, monto = 0) => ({
    nombre,
    asistencias,
    porcentaje_acumulado: porcentaje,
    monto_acumulado: monto
});

test('con seis faltas y ningún atraso dice «6 faltas» y no «0 %»', () => {
    assert.equal(resumen(persona('Ana', Array(6).fill(falta))), '6 faltas');
});

test('faltas y atrasos se cuentan aparte; lo acumulado es de los atrasos', () => {
    assert.equal(
        resumen(persona('Ana', [falta, atraso, atraso], 30)),
        '1 falta · 2 atrasos · Atrasos acumulados: 30 % de un día'
    );
    assert.equal(
        resumen(persona('Ana', [atraso], 10, 12.5)),
        '1 atraso · Atrasos acumulados: 10 % de un día y Bs 12.50'
    );
});

test('sin nada que contar lo dice, salvo que quede algo sin confirmar', () => {
    assert.equal(resumen(persona('Ana', [aTiempo])), 'Sin faltas, atrasos ni permisos');
    assert.equal(resumen(persona('Ana', [{ ...aTiempo, aprobado: false }])), '1 llegada sin confirmar');
});

test('va primero quien tiene más para revisar y, si empatan, por nombre', () => {
    const lista = [
        persona('Zoe', [aTiempo]),
        persona('Beto', [falta]),
        persona('Ana', []),
        persona('Luz', [falta, falta])
    ];
    assert.deepEqual(
        ordenar(lista).map((e) => e.nombre),
        ['Luz', 'Beto', 'Ana', 'Zoe']
    );
});

test('lo que pasó se escribe con palabras', () => {
    assert.equal(quePaso(falta), 'Falta');
    assert.equal(quePaso(atraso), 'Llegó 12 min tarde');
    assert.equal(quePaso(aTiempo), 'A tiempo');
    assert.equal(quePaso({ estado: 'PERMISO' }), 'Permiso');
});
