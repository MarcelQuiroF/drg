// Pantalla de empleados (#447): filtros que se suman y textos del formulario y del horario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    cuerpoDelEmpleado,
    filtrarEmpleados,
    lineasDelHorario,
    textoDeLoQueFalta,
    textoDeContraseniaCorta,
    problemaDelHorario
} from '../js/empleadoTextos.js';

const empleados = [
    { nombre: 'Ana Prueba', ci: '111LP', activo: true, Horarios: [{ dia: 'LUNES' }] },
    { nombre: 'Beto Prueba', ci: '222LP', activo: false, Horarios: [{ dia: 'LUNES' }] },
    { nombre: 'Caro Prueba', ci: '333LP', activo: false, Horarios: [] }
];
const nombres = (filtro) =>
    filtrarEmpleados(empleados, { estado: 'all', dia: 'all', busqueda: '', ...filtro }).map((e) => e.nombre);

test('estado, día y búsqueda se suman', () => {
    assert.deepEqual(nombres({ estado: 'inactive', dia: 'LUNES' }), ['Beto Prueba']);
    assert.deepEqual(nombres({ estado: 'inactive', dia: 'LUNES', busqueda: 'ana' }), []);
    assert.deepEqual(nombres({ estado: 'active' }), ['Ana Prueba']);
    assert.deepEqual(nombres({ dia: 'SIN_ASIGNAR' }), ['Caro Prueba']);
    assert.deepEqual(nombres({ busqueda: ' 222lp ' }), ['Beto Prueba']);
});

test('el horario se lee una línea por día, de lunes a domingo y sin segundos en cero', () => {
    const horarios = [
        { dia: 'SABADO', hora_entrada: '10:00:00', hora_salida: null },
        { dia: 'MIERCOLES', hora_entrada: '16:00:30', hora_salida: '23:00:00' },
        { dia: 'LUNES', hora_entrada: '16:00:00', hora_salida: '23:00:00' }
    ];
    assert.deepEqual(lineasDelHorario(horarios), [
        'Lunes, 16:00 a 23:00',
        'Miércoles, 16:00:30 a 23:00',
        'Sábado, 10:00 (sin hora de salida)'
    ]);
});

test('se nombra solo lo que falta', () => {
    const completo = { nombre: 'Ana', ci: '1', telefono: '7', contrasenia: 'x' };
    assert.equal(textoDeLoQueFalta(completo, false), '');
    assert.equal(textoDeLoQueFalta({ ...completo, telefono: '  ' }, false), 'Falta el celular.');
    assert.equal(
        textoDeLoQueFalta({ nombre: '', ci: '', telefono: '7', contrasenia: '' }, false),
        'Faltan el nombre completo, el CI y la contraseña.'
    );
    assert.equal(textoDeLoQueFalta({ ...completo, contrasenia: '' }, true), '');
});

test('la contraseña corta se avisa; la vacía no', () => {
    assert.equal(textoDeContraseniaCorta('1234567'), 'La contraseña necesita al menos 8 caracteres.');
    assert.equal(textoDeContraseniaCorta('12345678'), '');
    assert.equal(textoDeContraseniaCorta(''), '');
});

test('el horario dice qué día está mal y en qué campo', () => {
    const fila = (entrada, salida) => [{ dia: 'LUNES', entrada, salida }];
    assert.equal(problemaDelHorario(fila('16:00', '23:00')), null);
    assert.equal(problemaDelHorario(fila('', '23:00')).mensaje, 'Falta a qué hora entra el lunes.');
    assert.deepEqual(problemaDelHorario(fila('16:00', '')), {
        dia: 'LUNES',
        campo: 'salida',
        mensaje: 'Falta a qué hora sale el lunes.'
    });
    assert.equal(problemaDelHorario(fila('16:00', '09:00')).mensaje, 'El lunes sale antes de entrar.');
    assert.equal(problemaDelHorario(fila('16:00', '16:00:00')).mensaje, 'El lunes entra y sale a la misma hora.');
});

test('el cuerpo del empleado lleva el «Estado»; la agenda y la contraseña, solo si se cambiaron (#520)', () => {
    const escrito = { nombre: 'Ana', ci: '123', telefono: '71234567', correo: ' ', contrasenia: '', rol: 'MESERO' };
    assert.deepEqual(cuerpoDelEmpleado({ ...escrito, autoriza: '', activo: false }), {
        nombre: 'Ana',
        ci: '123',
        telefono: '71234567',
        rol: 'MESERO',
        autoriza_asistencias: null,
        correo: null,
        activo: false
    });
    const completo = cuerpoDelEmpleado({
        ...escrito,
        contrasenia: 'una-clave',
        autoriza: 'true',
        activo: true,
        horarios: []
    });
    assert.equal(completo.activo, true);
    assert.equal(completo.autoriza_asistencias, true);
    assert.equal(completo.contrasenia, 'una-clave');
    assert.deepEqual(completo.horarios, []);
});
