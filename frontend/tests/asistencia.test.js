// Pantalla de asistencia (#29): el navegador ya no calcula el atraso ni el descuento, solo
// muestra lo que devuelve el servidor en POST /asistencias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    textoAtraso,
    textoConfirmadas,
    cargarDatosHoy,
    botonAnularHTML,
    textoLlegada,
    textoReloj,
    diaDeLaSemana,
    textoPendientes,
    filaPorLlegarHTML,
    TEXTOS_FIRMA
} from '../js/modules/asistencia.js';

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

test('quien entraba a las 15:00 y marcó a las 16:47 se lee con la hora, los minutos y el descuento (#440)', () => {
    const llegada = {
        estado: 'PRESENTE',
        minutos: 107,
        fecha_hora_llegada: '2026-12-30T20:47:10.000Z',
        DescuentoAtraso: { descuento_porcentual: 100, descuento_monto: null }
    };
    assert.deepEqual(textoLlegada(llegada), {
        hora: '16:47',
        texto: '107 min tarde',
        detalle: 'Se descuenta el 100 % del día'
    });
});

test('a tiempo, permiso, falta, monto fijo y descuento quitado se escriben con palabras (#440)', () => {
    const base = { estado: 'PRESENTE', minutos: 0, fecha_hora_llegada: '2026-12-30T18:58:00.000Z' };
    assert.deepEqual(textoLlegada(base), { hora: '14:58', texto: 'A tiempo', detalle: '' });
    assert.equal(textoLlegada({ ...base, estado: 'PERMISO' }).texto, 'Tiene permiso');
    const falta = { ...base, estado: 'FALTA', DescuentoAtraso: { descuento_porcentual: 100 } };
    assert.deepEqual(textoLlegada(falta), { hora: '', texto: 'Falta', detalle: 'Se descuenta el 100 % del día' });
    const fijo = { ...base, minutos: 12, DescuentoAtraso: { descuento_monto: '12.50' } };
    assert.equal(textoLlegada(fijo).detalle, 'Se descuentan Bs 12.50');
    assert.equal(textoLlegada({ ...fijo, descuento_quitado_en: '2026-12-30T20:00:00Z' }).detalle, 'Descuento quitado');
});

test('el reloj, la fecha y el día de la semana son los de Bolivia (#440)', () => {
    // En UTC ya es jueves 31; en Bolivia sigue siendo miércoles 30
    const instante = new Date('2026-12-31T02:30:05.000Z');
    assert.deepEqual(textoReloj(instante), { hora: '22:30:05', fecha: 'Miércoles, 30 de diciembre de 2026' });
    assert.equal(diaDeLaSemana(instante), 'MIERCOLES');
});

test('la hora de la pantalla se corrige con la del servidor (#440)', async () => {
    const hace = new Date(Date.now() - 3600 * 1000).toUTCString();
    const datos = await cargarCon({ '/asistencias/hoy': new Response('[]', { headers: { Date: hace } }) });
    assert.ok(Math.abs(datos.desfase + 3600 * 1000) < 5000, String(datos.desfase));
});

test('la ventana de confirmar dice cuántas llegadas son y de quién (#440)', () => {
    const pendientes = [
        { estado: 'PRESENTE', fecha_hora_llegada: '2026-12-30T18:58:00Z', Empleado: { nombre: 'Ana Prueba' } },
        { estado: 'PRESENTE', fecha_hora_llegada: '2026-12-30T19:20:00Z', Empleado: { nombre: 'Luis Prueba' } }
    ];
    const ventana = TEXTOS_FIRMA.confirmar({ pendientes });
    assert.equal(ventana.titulo, 'Confirmar 2 llegadas');
    assert.equal(ventana.texto, 'Ana Prueba 14:58 y Luis Prueba 15:20');
    assert.equal(textoPendientes([{ estado: 'PERMISO', Empleado: { nombre: 'Eva' } }]), 'Eva (permiso)');
    // Pasada la medianoche la lista de hoy está vacía, pero se puede confirmar igual
    assert.equal(TEXTOS_FIRMA.confirmar({ pendientes: [] }).titulo, 'Confirmar llegadas');
});

test('anular pide la firma solo si la llegada ya estaba confirmada (#440)', () => {
    const asistencia = { id: 7, aprobado: false, Empleado: { nombre: 'Ana Prueba' } };
    assert.equal(TEXTOS_FIRMA.anular({ asistencia }).titulo, 'Anular la llegada de Ana Prueba');
    assert.equal(TEXTOS_FIRMA.anular({ asistencia }).firma, false);
    assert.equal(TEXTOS_FIRMA.anular({ asistencia: { ...asistencia, aprobado: true } }).firma, true);
});

test('cada persona por llegar dice «Pendiente» en su columna (#525)', () => {
    const fila = filaPorLlegarHTML({ nombre: '<Ana>', rol: 'MESERO' }, { hora_entrada: '15:00:00' });
    assert.match(fila, /data-label="Estado actual"><span[^>]*>Pendiente</);
    assert.match(fila, /&lt;Ana&gt;/);
});

test('«Confirmar llegadas» va al pie de la caja «Ya marcaron», después de la tabla (#525)', () => {
    const html = readFileSync(new URL('../html/asistencia.html', import.meta.url), 'utf8');
    const caja = html.slice(html.indexOf('Ya marcaron'), html.indexOf('</section>', html.indexOf('Ya marcaron')));
    assert.ok(caja.indexOf('id="btn-confirmar-llegadas"') > caja.indexOf('</table>'));
});
