import assert from 'node:assert/strict';
import { test } from 'node:test';
import { destinosParaMover, textoNoSePuedeQuitar, textoQuitar } from '../js/ventanasOrden.js';

test('el aviso dice qué área empezó y cuántos', () => {
    const cappuccino = { nombre: 'Cappuccino', zona: 'CAFETERIA', cantidad: 2 };
    assert.deepEqual(textoNoSePuedeQuitar(cappuccino, 2), {
        titulo: 'No se puede quitar Cappuccino',
        hecho: 'Cafetería ya empezó los 2.',
        salida: 'Si no se van a cobrar, usa Descuento y escribe el motivo.'
    });
    assert.equal(textoNoSePuedeQuitar({ ...cappuccino, cantidad: 1 }, 1).hecho, 'Cafetería ya lo empezó.');
    assert.equal(textoNoSePuedeQuitar(cappuccino, 1).hecho, 'Cafetería ya empezó 1 de 2.');
    assert.match(textoNoSePuedeQuitar(cappuccino, 1).salida, /^Si no se va a cobrar,/);
    assert.equal(textoNoSePuedeQuitar({ ...cappuccino, zona: 'COCINA' }, 2).hecho, 'Cocina ya empezó los 2.');
});

test('la pregunta antes de quitar dice qué se quita', () => {
    assert.deepEqual(textoQuitar({ tipo: 'producto', nombre: 'Papas fritas' }), {
        titulo: 'Quitar Papas fritas',
        texto: 'Sale de la orden.',
        boton: 'Quitar'
    });
    assert.equal(textoQuitar({ tipo: 'entrada' }).titulo, 'Quitar la entrada');
    assert.equal(textoQuitar({ tipo: 'descuento', nombre: 'Cumpleaños' }).boton, 'Quitar descuento');
    assert.equal(textoQuitar({ tipo: 'descuento', monedas: 2 }).texto, 'Las 2 Dragomonedas vuelven al cliente.');
    assert.equal(textoQuitar({ tipo: 'descuento', monedas: 1 }).texto, 'La Dragomoneda vuelve al cliente.');
});

// Las 17:30 del 30/12 en Bolivia
const ahora = new Date('2026-12-30T21:30:00Z');
const mesa = (id, extra = {}) => ({
    id,
    nombre: `Mesa ${id}`,
    estado: 0,
    piso_id: 1,
    Piso: { nombre: 'Planta baja' },
    cantidadMinima: 2,
    cantidadMaxima: 4,
    Reservas: [],
    orden_abierta: null,
    ...extra
});
const reserva = (hora) => ({ Reservas: [{ hora }] });
const destinos = (mesas, separacion = 120) =>
    destinosParaMover([mesa(1, { estado: 1 }), ...mesas], '1', separacion, ahora);

test('solo salen las mesas sin orden, y la reservada también', () => {
    const lista = destinos([mesa(2), mesa(3, { estado: 1 }), mesa(4, { estado: 3 }), mesa(5, { orden_abierta: {} })]);
    assert.deepEqual(
        lista.map((d) => d.id),
        [2, 4]
    );
});

test('una mesa con reserva dentro de la separación sale apagada; justo en el límite también', () => {
    const [una, limite, despues] = destinos([
        mesa(2, reserva('2026-12-30T22:30:00Z')),
        mesa(3, reserva('2026-12-30T23:30:00Z')),
        mesa(4, reserva('2026-12-30T23:31:00Z'))
    ]);
    assert.equal(una.bloqueo, 'Reserva a las 18:30: no se puede mover aquí');
    assert.equal(una.proxima, '');
    assert.notEqual(limite.bloqueo, '');
    assert.equal(despues.bloqueo, '');
    assert.equal(despues.proxima, 'Reserva a las 19:31');
});

test('la reserva atrasada dentro de la tolerancia apaga la mesa y la de mañana no', () => {
    const [atrasada, manana] = destinos([
        mesa(2, reserva('2026-12-30T21:20:00Z')),
        mesa(3, reserva('2026-12-31T21:47:00Z'))
    ]);
    assert.notEqual(atrasada.bloqueo, '');
    assert.equal(manana.bloqueo, '');
    assert.equal(manana.proxima, 'Reserva mañana a las 17:47');
});

test('sin la separación configurada no se apaga ninguna: decide el servidor', () => {
    const [fila] = destinos([mesa(2, reserva('2026-12-30T21:40:00Z'))], null);
    assert.equal(fila.bloqueo, '');
});

test('el piso sale solo si es distinto al de la mesa actual', () => {
    const [mismo, otro] = destinos([mesa(2), mesa(3, { piso_id: 2, Piso: { nombre: 'Primer Piso' } })]);
    assert.equal(mismo.capacidad, '2 a 4 personas');
    assert.equal(otro.capacidad, 'Primer Piso · 2 a 4 personas');
});
