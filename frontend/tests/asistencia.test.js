// Pantalla de asistencia (#29): el navegador ya no calcula el atraso ni el descuento, solo
// muestra lo que devuelve el servidor en POST /asistencias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textoAtraso, textoConfirmadas, cargarDatosHoy, botonAnularHTML } from '../js/modules/asistencia.js';

const cargarCon = (respuestas) =>
    cargarDatosHoy(async (ruta) => {
        const respuesta = respuestas[ruta];
        if (respuesta instanceof Error) throw respuesta;
        return respuesta instanceof Response ? respuesta : Response.json(respuesta ?? []);
    });

test('anular depende del permiso efectivo de la sesión, incluso con excepciones por empleado (#63)', async () => {
    const conPermiso = await cargarCon({
        '/empleados/perfil': { rol: 'MESERO', permisos: ['asistencia.aprobar'] }
    });
    assert.match(botonAnularHTML(conPermiso.permisos, 7), /class="btn-eliminar" data-id="7"/);
    for (const perfil of [
        { rol: 'CAJERO', permisos: ['asistencia.registrar'] },
        new Response(null, { status: 403 }),
        new Error('Sin conexión')
    ]) {
        const datos = await cargarCon({ '/empleados/perfil': perfil });
        assert.equal(botonAnularHTML(datos.permisos, 7), '');
    }
});

test('una respuesta vacía válida deja ambas tablas sin error (#63)', async () => {
    const datos = await cargarCon({});
    assert.equal(datos.errorTurnos, '');
    assert.equal(datos.errorRegistros, '');
});

for (const [fallo, mensaje] of [
    [new Response(null, { status: 403 }), /sin permiso/i],
    [new Response(null, { status: 500 }), /no se pudo cargar/i],
    [new Error('Sin conexión'), /no se pudo cargar/i]
]) {
    test(`si fallan los empleados se conservan los registros del día (${fallo.status ?? 'red'}, #63)`, async () => {
        const datos = await cargarCon({ '/empleados': fallo, '/asistencias/hoy': [{ id: 7 }] });
        assert.match(datos.errorTurnos, mensaje);
        assert.deepEqual(datos.empleadosHoy, []);
        assert.equal(datos.errorRegistros, '');
        assert.deepEqual(datos.asistenciasHoy, [{ id: 7 }]);
    });

    test(`si fallan las asistencias no se muestran pendientes ni registros anteriores (${fallo.status ?? 'red'}, #63)`, async () => {
        await cargarCon({ '/asistencias/hoy': [{ id: 7 }] });
        const datos = await cargarCon({
            '/empleados': [{ id: 1, activo: true, Horarios: [{ dia: 'LUNES' }] }],
            '/asistencias/hoy': fallo
        });
        assert.match(datos.errorTurnos, mensaje);
        assert.match(datos.errorRegistros, mensaje);
        assert.deepEqual(datos.empleadosHoy, []);
        assert.deepEqual(datos.asistenciasHoy, []);
    });
}

test('una llegada sin atraso se informa a tiempo', () => {
    assert.equal(textoAtraso({ minutos: 0, segundos: 0, descuento_porcentual: 0 }), 'Llegada registrada a tiempo.');
});

test('un atraso sin descuento muestra los minutos', () => {
    assert.equal(
        textoAtraso({ minutos: 9, segundos: 599, descuento_porcentual: 0 }),
        'Llegada registrada con 9 min de atraso, sin descuento.'
    );
});

test('un atraso con descuento muestra el porcentaje que calculó el servidor', () => {
    assert.equal(
        textoAtraso({ minutos: 25, segundos: 1501, descuento_porcentual: 100 }),
        'Llegada registrada con 25 min de atraso: descuento de 100 % del pago del día.'
    );
});

test('un descuento de monto fijo se muestra en Bs, sin "del pago del día" (#335)', () => {
    assert.equal(
        textoAtraso({ minutos: 5, segundos: 300, descuento_porcentual: 0, descuento_monto: 12.5 }),
        'Llegada registrada con 5 min de atraso: descuento de Bs 12.50.'
    );
});

test('sin datos del servidor no inventa un atraso', () => {
    assert.equal(textoAtraso(undefined), 'Llegada registrada a tiempo.');
});

test('un permiso no se informa como una llegada a tiempo (#331)', () => {
    assert.equal(textoAtraso({ minutos: 0, segundos: 0 }, 'PERMISO'), 'Permiso registrado.');
});

test('al confirmar se nombra a cada empleado confirmado (#331)', () => {
    assert.equal(
        textoConfirmadas([{ empleado: { nombre: 'Ana' } }, { empleado: { nombre: 'Luis' } }]),
        'Llegadas confirmadas: Ana, Luis.'
    );
    assert.equal(textoConfirmadas([]), 'No había llegadas sin confirmar.');
});
