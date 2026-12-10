// Buscador de clientes de las reservas con clientes sin nombre (#164): la caja los crea solo con su
// número al asignar Dragomonedas. Antes, c.nombre.toLowerCase() rompía el buscador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coincideCliente, nombreVisible } from '../js/cliente.js';

const conNombre = { id: 1, nombre: 'Familia Pérez', telefono: '70000001' };
const sinNombre = { id: 2, nombre: null, telefono: '71234567' };

test('un cliente sin nombre se muestra con su número', () => {
    assert.equal(nombreVisible(sinNombre), '71234567');
    assert.equal(nombreVisible({ nombre: '  ', telefono: '71234567' }), '71234567');
    assert.equal(nombreVisible(conNombre), 'Familia Pérez');
    assert.equal(nombreVisible({ nombre: null, telefono: null }), 'Sin nombre');
});

test('el buscador no se rompe con un cliente sin nombre y lo encuentra por su número', () => {
    const clientes = [conNombre, sinNombre];
    assert.deepEqual(
        clientes.filter((c) => coincideCliente(c, 'pérez')).map((c) => c.id),
        [1]
    );
    assert.deepEqual(
        clientes.filter((c) => coincideCliente(c, '7123')).map((c) => c.id),
        [2]
    );
});

test('el número se encuentra aunque se escriba con espacios o guiones', () => {
    assert.equal(coincideCliente(sinNombre, '7123 4567'), true);
    assert.equal(coincideCliente(sinNombre, '712-345'), true);
    assert.equal(coincideCliente(sinNombre, '6999'), false);
});

test('sin texto no coincide nadie (el buscador se oculta)', () => {
    assert.equal(coincideCliente(conNombre, '   '), false);
    assert.equal(coincideCliente(sinNombre, ''), false);
});

test('un texto sin dígitos no encuentra a todos los clientes por número', () => {
    assert.equal(coincideCliente(sinNombre, 'ana'), false);
});
