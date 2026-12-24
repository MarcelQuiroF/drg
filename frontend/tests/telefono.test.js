// La regla única de los celulares (#392): la usan el servidor, la caja, el panel y la PWA de puntos. El número decide de
// quién son las Dragomonedas, así que lo que más se prueba es que dos personas no terminen en el mismo cliente.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import telefonoServidor from '../../backend/src/utils/telefono.js';
import * as telefono from '../puntos/telefono.js';

const { escribirCelular, esTelefonoValido, leerCelular, normalizarTelefono, telefonoGuardado } = telefono;

test('el servidor usa el mismo módulo, no una copia', () => {
    assert.equal(telefonoServidor.leerCelular, leerCelular);
    assert.equal(telefonoServidor.normalizarTelefono, normalizarTelefono);
});

test('un celular boliviano se lee igual con o sin prefijo, espacios o guiones', () => {
    for (const valor of [
        '71234567',
        '7123 4567',
        '7123-4567',
        '(7123).4567',
        '59171234567',
        '+59171234567',
        '+591 7123-4567',
        '00591 7123 4567',
        71234567,
        59171234567
    ]) {
        assert.equal(leerCelular(valor), '71234567', String(valor));
    }
});

test('uno extranjero se lee con + y el código de cualquier país', () => {
    for (const [valor, esperado] of [
        ['+54 9 11 2345-6789', '+5491123456789'],
        ['+1 (202) 555.0123', '+12025550123'],
        ['+7 912 345 67 89', '+79123456789'],
        ['+65 6123 4567', '+6561234567'],
        ['+54 71234567', '+5471234567'],
        ['+123456789012345', '+123456789012345']
    ]) {
        assert.equal(leerCelular(valor), esperado);
    }
});

test('lo que no es un número claro se rechaza', () => {
    for (const valor of [
        '712345678', // boliviano con un dígito de más: sin el + no pasa por extranjero
        '7123456',
        '22123456', // fijo
        '5491123456789',
        5491123456789,
        '005491123456789',
        '+591 7123 456', // boliviano incompleto: no es un extranjero de código 591
        '+591 7123 45678',
        '+591 2 212 3456',
        '+054 911 2345 6789',
        '+123456',
        '+1234567890123456',
        '++5491123456789',
        '+54 9 11 abcd',
        '+',
        '',
        '  ',
        null,
        undefined,
        true,
        ['71234567'],
        { telefono: '71234567' }
    ]) {
        assert.equal(leerCelular(valor), null, JSON.stringify(valor));
    }
});

test('un extranjero nunca se guarda igual que un boliviano', () => {
    // La base no guarda el +: +682 50123 (Islas Cook) quedaría como el celular boliviano 68250123
    assert.equal(leerCelular('+682 50123'), null);
    assert.equal(leerCelular('+71234567'), null);
    // Con cualquier otro largo o comienzo no se confunden
    for (const valor of ['+6825012', '+682501234', '+58250123']) {
        assert.doesNotMatch(telefonoGuardado(leerCelular(valor)), /^[67]\d{7}$/);
    }
});

test('lo que se guarda y se vuelve a escribir es el mismo número', () => {
    for (const celular of ['71234567', '61234567', '+5491123456789', '+12025550123', '+1234567']) {
        const guardado = telefonoGuardado(leerCelular(celular));
        assert.ok(esTelefonoValido(guardado));
        assert.equal(escribirCelular(guardado), celular);
        assert.equal(leerCelular(escribirCelular(guardado)), celular);
        // Es lo mismo que guarda POST /clientes: quien reservó con ese número es el mismo cliente
        assert.equal(normalizarTelefono(celular), guardado);
    }
});

test('escribirCelular deja como está lo que no sirve para las Dragomonedas', () => {
    assert.equal(escribirCelular('5917123456'), '5917123456');
    assert.equal(escribirCelular(null), null);
    assert.equal(escribirCelular(undefined), null);
});

test('los teléfonos de clientes y reservas se normalizan como antes', () => {
    for (const [entrada, esperado, valido] of [
        ['+591 (7123).4567', '71234567', true],
        ['00591 6123-4567', '61234567', true],
        [59171234567, '71234567', true],
        ['+54 71234567', '5471234567', true],
        ['5491123456789', '5491123456789', true],
        ['2212 3456', '22123456', true],
        ['123456', '123456', false],
        ['71234a67', '71234a67', false],
        ['  ', null, false],
        [null, null, false]
    ]) {
        assert.equal(normalizarTelefono(entrada), esperado);
        assert.equal(esTelefonoValido(normalizarTelefono(entrada)), valido);
    }
});
