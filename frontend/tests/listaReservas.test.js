// Lo que dice la pantalla de Reservas (#439). Las horas son de Bolivia (UTC-4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    avisoDeHora,
    datosDeCliente,
    filasDeReservas,
    leerTiempos,
    opcionesDeMesa,
    textoCancelar,
    textoDeClienteElegido
} from '../js/listaReservas.js';

const TIEMPOS = { minutos_tolerancia: 30, ventana_llegada: 60, ventana_bloqueo: 120 };
const hoy = (hora) => `2026-12-30T${hora}:00-04:00`;
const reserva = { id: 1, estado: 'PENDIENTE', hora: hoy('17:32') };

test('el aviso de la hora cambia al acercarse, al apartarse la mesa y al atrasarse el cliente', () => {
    const texto = (ahora) => avisoDeHora(reserva, TIEMPOS, hoy(ahora))?.texto ?? '';
    assert.equal(texto('16:30'), '');
    assert.equal(texto('16:40'), 'Mesa ya apartada');
    assert.equal(texto('17:32'), 'Mesa ya apartada');
    assert.equal(texto('17:40'), 'Se espera hasta las 18:02');
    assert.equal(texto('18:02'), 'Se espera hasta las 18:02');
    assert.equal(texto('18:03'), '');
});

test('sin los tiempos no se avisa nada: con valores supuestos la hora podría ser falsa', () => {
    assert.equal(avisoDeHora(reserva, null, hoy('17:40')), null);
    assert.equal(leerTiempos([{ clave: 'minutos_tolerancia', valor: '30' }]), null);
    assert.equal(leerTiempos(undefined), null);
    const completos = Object.entries(TIEMPOS).map(([clave, valor]) => ({ clave, valor: String(valor) }));
    assert.deepEqual(leerTiempos(completos), TIEMPOS);
});

test('un cliente sin nombre se ve con su número una sola vez y uno sin número no muestra paréntesis', () => {
    assert.deepEqual(datosDeCliente({ nombre: null, telefono: '70000444' }), { nombre: '70000444', telefono: '' });
    assert.equal(textoDeClienteElegido({ nombre: null, telefono: '70000444' }), '70000444');
    assert.equal(textoDeClienteElegido({ nombre: 'Andrés Demo', telefono: null }), 'Andrés Demo');
    assert.equal(textoDeClienteElegido({ nombre: 'Andrés Demo', telefono: '70000444' }), 'Andrés Demo (70000444)');
});

test('cada fila dice cuándo, la mesa por su nombre, dónde cambia el día y si el grupo no entra', () => {
    const mesa = { nombre: 'Mesa 4 (Terraza)', cantidadMaxima: 4 };
    const filas = filasDeReservas(
        [
            { ...reserva, Mesa: mesa, cantidad_personas: 7 },
            { ...reserva, id: 2, hora: hoy('20:07'), Mesa: mesa, cantidad_personas: 4 },
            { ...reserva, id: 3, hora: '2026-12-31T17:47:00-04:00', cantidad_personas: null }
        ],
        TIEMPOS,
        hoy('12:00')
    );
    assert.deepEqual(
        filas.map((f) => [f.cuando, f.diaNuevo, f.mesa, f.capacidad]),
        [
            ['Hoy 17:32', false, 'Mesa 4 (Terraza)', 'La mesa es para 4'],
            ['Hoy 20:07', false, 'Mesa 4 (Terraza)', ''],
            ['Mañana 17:47', true, 'Sin mesa', '']
        ]
    );
});

test('el formulario no ofrece mesas desactivadas, salvo la que la reserva ya tiene, y nombra el piso si no es la planta baja', () => {
    const pisos = [
        { id: 10, numero: 0, nombre: 'Planta Baja', activo: true },
        { id: 11, numero: 1, nombre: 'Primer Piso', activo: true },
        { id: 12, numero: 2, nombre: 'Azotea', activo: false }
    ];
    const mesa = (id, piso_id, activo = true) => ({
        id,
        numero: id,
        nombre: `Mesa ${id}`,
        piso_id,
        activo,
        cantidadMinima: 2,
        cantidadMaxima: 4
    });
    const mesas = [mesa(3, 11), mesa(1, 10), mesa(2, 10, false), mesa(4, 12)];
    assert.deepEqual(
        opcionesDeMesa(mesas, pisos).map((o) => o.texto),
        ['Mesa 1 · 2 a 4 personas', 'Mesa 3 · Primer Piso · 2 a 4 personas']
    );
    assert.deepEqual(
        opcionesDeMesa(mesas, pisos, 2).map((o) => o.id),
        [1, 2, 3]
    );
});

test('antes de cancelar se dice de quién, cuándo y en qué mesa', () => {
    const datos = { ...reserva, Cliente: { nombre: 'Andrés Demo' }, Mesa: { nombre: 'Mesa 2 (Barra)' } };
    assert.deepEqual(textoCancelar(datos, hoy('12:00')), {
        titulo: 'Cancelar la reserva de Andrés Demo',
        texto: 'Hoy 17:32 · Mesa 2 (Barra). La mesa queda libre para otra persona.'
    });
});
