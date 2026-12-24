import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrirConfirmandoReserva, MESA_RESERVADA, textoReserva } from '../js/reservaMesa.js';

// 2026-12-25T00:00Z = las 20:00 del 24 en Bolivia
const reserva = { id: 7, hora: '2026-12-25T00:00:00.000Z', cantidad_personas: 4, cliente: 'Ana' };
const reservada = (r) => ({ ok: false, datos: { codigo: MESA_RESERVADA, reserva: r } });
const abierta = { ok: true, datos: { orden: { id: 1 } } };

// Responde en orden y anota con qué reserva se pidió cada vez
function servidor(...respuestas) {
    const pedidos = [];
    return { pedidos, abrir: async (reservaId) => (pedidos.push(reservaId), respuestas.shift()) };
}

test('el aviso dice quién, a qué hora de Bolivia y cuántos son', () => {
    assert.equal(textoReserva(reserva), 'Ana reservó esta mesa para las 20:00 (4 personas).');
    assert.match(textoReserva({ ...reserva, cantidad_personas: 1 }), /\(1 persona\)\.$/);
    assert.equal(
        textoReserva({ ...reserva, cantidad_personas: null, cliente: null }),
        'Un cliente sin nombre registrado reservó esta mesa para las 20:00.'
    );
});

test('una mesa sin reserva se abre sin preguntar', async () => {
    const { abrir, pedidos } = servidor(abierta);
    assert.equal(await abrirConfirmandoReserva(abrir, assert.fail), abierta);
    assert.deepEqual(pedidos, [null]);
});

test('una mesa reservada se abre recién al confirmar, con esa reserva', async () => {
    const { abrir, pedidos } = servidor(reservada(reserva), abierta);
    const preguntas = [];
    const respuesta = await abrirConfirmandoReserva(abrir, async (r) => preguntas.push(r) > 0);
    assert.equal(respuesta, abierta);
    assert.deepEqual(preguntas, [reserva]);
    assert.deepEqual(pedidos, [null, 7]);
});

test('al cancelar no se vuelve a pedir nada', async () => {
    const { abrir, pedidos } = servidor(reservada(reserva));
    assert.equal(await abrirConfirmandoReserva(abrir, async () => false), null);
    assert.deepEqual(pedidos, [null]);
});

test('si mientras tanto la mesa quedó con otra reserva, pregunta por esa', async () => {
    const otra = { ...reserva, id: 9, cliente: 'Beto' };
    const { abrir, pedidos } = servidor(reservada(reserva), reservada(otra), abierta);
    const nombres = [];
    await abrirConfirmandoReserva(abrir, async (r) => nombres.push(r.cliente) > 0);
    assert.deepEqual(nombres, ['Ana', 'Beto']);
    assert.deepEqual(pedidos, [null, 7, 9]);
});

test('otro error (mesa ocupada, reserva cancelada) vuelve tal cual, sin preguntar', async () => {
    const error = { ok: false, datos: { codigo: 'RESERVA_CAMBIO', message: 'x' } };
    const { abrir } = servidor(error);
    assert.equal(await abrirConfirmandoReserva(abrir, assert.fail), error);
});
