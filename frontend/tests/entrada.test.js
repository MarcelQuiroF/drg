// Entrada por persona en el POS (#233): textos, botones y contador, sin DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    esLineaEntrada,
    modoDelLocal,
    textoModo,
    personasCargadas,
    textoLineaEntrada,
    opcionCambioModo,
    ajustarPersonas,
    mensajeDeError
} from '../js/entrada.js';

test('modoDelLocal lee el modo y el precio de GET /configuracion', () => {
    const filas = [
        { clave: 'modo_cobro_juegos', valor: 'ENTRADA' },
        { clave: 'precio_entrada', valor: '10.00' }
    ];
    assert.deepEqual(modoDelLocal(filas), { modo_juegos: 'ENTRADA', precio_entrada: '10.00' });
});

test('modoDelLocal: por tamaño no tiene precio de entrada, y sin datos cae en por tamaño', () => {
    const porTamano = [
        { clave: 'modo_cobro_juegos', valor: 'TAMANO' },
        { clave: 'precio_entrada', valor: '10.00' }
    ];
    assert.deepEqual(modoDelLocal(porTamano), { modo_juegos: 'TAMANO', precio_entrada: null });
    assert.deepEqual(modoDelLocal(undefined), { modo_juegos: 'TAMANO', precio_entrada: null });
});

test('textoModo muestra el modo de la orden con el precio que manda la API', () => {
    assert.equal(textoModo({ modo_juegos: 'ENTRADA', precio_entrada: '10.00' }), 'Entrada por persona · 10.00 Bs');
    assert.equal(textoModo({ modo_juegos: 'TAMANO', precio_entrada: null }), 'Por juego');
    assert.equal(textoModo({ modo_juegos: 'TAMANO', precio_entrada: '10.00' }), 'Por juego');
});

test('esLineaEntrada y personasCargadas distinguen la entrada de un préstamo', () => {
    const lineas = [
        { id: 1, tipo: 'PRESTAMO', cantidad: 2 },
        { id: 2, tipo: 'ENTRADA', cantidad: 4 }
    ];
    assert.equal(esLineaEntrada(lineas[0]), false);
    assert.equal(esLineaEntrada(lineas[1]), true);
    assert.equal(personasCargadas(lineas), 4);
    assert.equal(personasCargadas([]), 0);
    assert.equal(personasCargadas(undefined), 0);
});

test('textoLineaEntrada: "Entrada × 4 — 40.00 Bs"', () => {
    assert.equal(textoLineaEntrada({ cantidad: 4, precio_unitario: '10.00' }), 'Entrada × 4 — 40.00 Bs');
    assert.equal(textoLineaEntrada({ cantidad: 1, precio_unitario: 12.5 }), 'Entrada × 1 — 12.50 Bs');
});

test('opcionCambioModo: pasar a cobro por juego solo si no hay juegos ni entradas cargadas', () => {
    const enEntrada = { modo_juegos: 'ENTRADA', precio_entrada: '10.00' };
    assert.deepEqual(opcionCambioModo(enEntrada, []), { modo: 'TAMANO', texto: 'Cobrar esta orden por juego' });
    assert.equal(opcionCambioModo(enEntrada, [{ tipo: 'ENTRADA', cantidad: 2 }]), null);
});

test('opcionCambioModo: volver a entrada solo si la orden empezó en entrada', () => {
    const empezoEnEntrada = { modo_juegos: 'TAMANO', precio_entrada: '10.00' };
    assert.deepEqual(opcionCambioModo(empezoEnEntrada, []), {
        modo: 'ENTRADA',
        texto: 'Volver a entrada por persona'
    });
    assert.equal(opcionCambioModo(empezoEnEntrada, [{ tipo: 'PRESTAMO', cantidad: 1 }]), null);
    // empezó por tamaño: no tiene precio de entrada, el servidor respondería 409
    assert.equal(opcionCambioModo({ modo_juegos: 'TAMANO', precio_entrada: null }, []), null);
    assert.equal(opcionCambioModo(null, []), null);
});

test('ajustarPersonas no baja de 0 ni pasa de 999', () => {
    assert.equal(ajustarPersonas(3, 1), 4);
    assert.equal(ajustarPersonas(0, -1), 0);
    assert.equal(ajustarPersonas(999, 1), 999);
    assert.equal(ajustarPersonas(undefined, 1), 1);
});

test('mensajeDeError usa el mensaje de la API y, si no hay, el de respaldo', () => {
    assert.equal(mensajeDeError({ message: 'El día está cerrado.' }, 'x'), 'El día está cerrado.');
    assert.equal(mensajeDeError({}, 'No se pudo guardar.'), 'No se pudo guardar.');
    assert.equal(mensajeDeError(null, 'No se pudo guardar.'), 'No se pudo guardar.');
    assert.equal(mensajeDeError({ message: '  ' }, 'No se pudo guardar.'), 'No se pudo guardar.');
});
