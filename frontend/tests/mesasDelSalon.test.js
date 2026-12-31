// Pantalla de Mesas en tres columnas (#403): qué va en cada tarjeta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    agruparPorEstado,
    buscarMesas,
    datosDeTarjeta,
    descripcionDeTarjeta,
    MINUTOS_MESA_LARGA,
    minutosAbierta,
    textoCapacidad,
    textoCliente,
    textoDuracion,
    textoProximaReserva
} from '../js/mesasDelSalon.js';

// 2026-12-24 a las 20:00 en Bolivia
const AHORA = new Date('2026-12-25T00:00:00.000Z');
const en = (minutos) => new Date(AHORA.getTime() + minutos * 60_000).toISOString();
const mesa = (datos = {}) => ({
    id: 1,
    numero: 3,
    nombre: 'Terraza Dragón',
    estado: 0,
    cantidadMinima: 2,
    cantidadMaxima: 4,
    Reservas: [],
    orden_abierta: null,
    ...datos
});
const reserva = (minutos, datos = {}) => ({ hora: en(minutos), cantidad_personas: 4, cliente: 'Ana', ...datos });
const orden = (minutos, total = 96) => ({ id: 9, total, abierta_en: en(-minutos) });

test('cada mesa va en la columna de su estado y conserva el orden', () => {
    const mesas = [
        mesa({ id: 1, estado: 1 }),
        mesa({ id: 2, estado: 3 }),
        mesa({ id: 3, estado: 0 }),
        mesa({ id: 4, estado: 1 })
    ];
    const ids = Object.fromEntries(Object.entries(agruparPorEstado(mesas)).map(([c, m]) => [c, m.map((x) => x.id)]));
    assert.deepEqual(ids, { ocupadas: [1, 4], reservadas: [2], disponibles: [3] });
});

test('la ocupada muestra el número, el total y el tiempo abierta', () => {
    const datos = datosDeTarjeta(mesa({ estado: 1, orden_abierta: orden(65) }), 'ocupadas', AHORA);
    assert.equal(datos.nombre, 'Terraza Dragón');
    assert.equal(datos.principal, 'Bs 96.00');
    assert.equal(datos.lateral, '1 h 05 min');
    assert.equal(datos.larga, false);
    assert.equal(datos.proxima, '');
});

test('se resalta justo al llegar al límite (⚠ 2 horas, valor de prueba)', () => {
    assert.equal(MINUTOS_MESA_LARGA, 120);
    const larga = (minutos) =>
        datosDeTarjeta(mesa({ estado: 1, orden_abierta: orden(minutos) }), 'ocupadas', AHORA).larga;
    assert.equal(larga(119), false);
    assert.equal(larga(120), true);
});

test('el tiempo abierta se redondea hacia abajo y nunca es negativo', () => {
    assert.equal(textoDuracion(0), '0 min');
    assert.equal(textoDuracion(59), '59 min');
    assert.equal(textoDuracion(60), '1 h 00 min');
    assert.equal(minutosAbierta(en(-1.9), AHORA), 1);
    assert.equal(minutosAbierta(en(5), AHORA), 0);
});

test('una ocupada avisa solo de las reservas de hoy', () => {
    const ocupada = (Reservas) =>
        datosDeTarjeta(mesa({ estado: 1, orden_abierta: orden(10), Reservas }), 'ocupadas', AHORA);
    assert.equal(ocupada([reserva(90), reserva(1500)]).proxima, 'Reserva a las 21:30');
    assert.deepEqual(ocupada([reserva(90), reserva(1500)]).lista, ['21:30 · Ana']);
    assert.equal(ocupada([reserva(1500)]).proxima, '');
});

test('la reservada muestra hora, nombre y personas, también si el cliente llega tarde', () => {
    const datos = datosDeTarjeta(mesa({ estado: 3, Reservas: [reserva(-20)] }), 'reservadas', AHORA);
    assert.equal(datos.principal, '19:40');
    assert.equal(datos.detalle, 'Ana · 4 personas');
    assert.deepEqual(datos.lista, []);
});

test('una reserva atrasada no se marca como de otro día al pasar la medianoche', () => {
    const pasadaLaMedianoche = new Date('2026-12-25T04:10:00.000Z');
    const datos = datosDeTarjeta(
        mesa({ estado: 3, Reservas: [{ ...reserva(0), hora: '2026-12-25T03:50:00.000Z' }] }),
        'reservadas',
        pasadaLaMedianoche
    );
    assert.equal(datos.principal, '23:50');
});

test('sin cantidad de personas o sin nombre, la tarjeta no inventa el dato', () => {
    assert.equal(textoCliente({ cliente: 'Ana', cantidad_personas: null }), 'Ana');
    assert.equal(textoCliente({ cliente: null, cantidad_personas: 1 }), 'Cliente sin nombre · 1 persona');
});

test('la disponible muestra la capacidad y la próxima reserva, con el día si no es hoy', () => {
    const datos = datosDeTarjeta(mesa({ Reservas: [reserva(60), reserva(150)] }), 'disponibles', AHORA);
    assert.equal(datos.lateral, '2 a 4 personas');
    assert.equal(datos.proxima, 'Reserva a las 21:00');
    assert.deepEqual(datos.lista, ['21:00 · Ana', '22:30 · Ana']);
    assert.equal(textoProximaReserva(reserva(24 * 60), AHORA), 'Reserva mañana a las 20:00');
    assert.equal(textoProximaReserva(reserva(4 * 24 * 60), AHORA), 'Reserva el 28/12 a las 20:00');
});

test('la capacidad con un solo valor no se escribe como rango', () => {
    assert.equal(textoCapacidad({ cantidadMinima: 4, cantidadMaxima: 4 }), '4 personas');
    assert.equal(textoCapacidad({ cantidadMinima: 1, cantidadMaxima: 1 }), '1 persona');
});

test('el buscador encuentra por número, con o sin cero, y por nombre sin tildes ni mayúsculas', () => {
    const mesas = [mesa(), mesa({ id: 2, numero: 12, nombre: 'Barra' })];
    const buscar = (texto) => buscarMesas(mesas, texto).map((m) => m.id);
    assert.deepEqual(buscar('  '), [1, 2]);
    assert.deepEqual(buscar('03'), [1]);
    assert.deepEqual(buscar('mesa 3'), [1]);
    assert.deepEqual(buscar('12'), [2]);
    assert.deepEqual(buscar('DRAGON'), [1]);
    assert.deepEqual(buscar('mesa  1'), [2]);
    assert.deepEqual(buscar('99'), []);
});

test('el lector de pantalla recibe todo lo de la tarjeta', () => {
    const describir = (datos, columna) => descripcionDeTarjeta(datosDeTarjeta(mesa(datos), columna, AHORA), columna);
    assert.equal(
        describir({ orden_abierta: orden(125) }, 'ocupadas'),
        'Terraza Dragón, ocupada, abierta hace 2 h 05 min, Bs 96.00'
    );
    assert.equal(
        describir({ Reservas: [reserva(30)] }, 'reservadas'),
        'Terraza Dragón, reservada, 20:30, Ana · 4 personas'
    );
    assert.equal(
        describir({ Reservas: [reserva(60), reserva(150)] }, 'disponibles'),
        'Terraza Dragón, disponible, 2 a 4 personas, Reserva a las 21:00. Próximas reservas: 21:00 · Ana, 22:30 · Ana'
    );
});
