// Menú lateral en celular y tablet (#73): abre con el botón y se cierra al elegir, al tocar afuera o con Escape.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { colocarGlobo, iniciarMenuMovil } from '../js/menuMovil.js';

// Lo mínimo del DOM que usa el módulo
function elemento() {
    const clases = new Set();
    const atributos = {};
    const oyentes = {};
    return {
        hidden: true,
        atributos,
        classList: {
            toggle: (c, poner) => (poner ? clases.add(c) : clases.delete(c)),
            contains: (c) => clases.has(c)
        },
        setAttribute: (nombre, valor) => (atributos[nombre] = valor),
        addEventListener: (tipo, fn) => (oyentes[tipo] = fn),
        disparar: (tipo, evento = {}) => oyentes[tipo]?.(evento)
    };
}

let menu, boton, fondo, documento;

beforeEach(() => {
    [menu, boton, fondo] = [elemento(), elemento(), elemento()];
    documento = elemento();
    documento.getElementById = (id) => ({ 'abrir-menu': boton, 'menu-fondo': fondo })[id];
    globalThis.document = documento;
    iniciarMenuMovil(menu);
});

const abierto = () => menu.classList.contains('abierto');
// `clases` son las del elemento tocado; vacío, se tocó el menú fuera de una opción
const tocar = (...clases) => {
    const closest = (selector) =>
        clases.includes('menu-link') && !(selector.includes(':not(.menu-tema)') && clases.includes('menu-tema'))
            ? {}
            : null;
    menu.disparar('click', { target: { closest } });
};

test('el botón abre el menú y muestra el fondo', () => {
    boton.disparar('click');
    assert.equal(abierto(), true);
    assert.equal(fondo.hidden, false);
    assert.equal(boton.atributos['aria-expanded'], 'true');
});

test('se cierra al tocar afuera, con Escape y al elegir una opción', () => {
    for (const cerrar of [
        () => fondo.disparar('click'),
        () => documento.disparar('keydown', { key: 'Escape' }),
        () => tocar('menu-link')
    ]) {
        boton.disparar('click');
        cerrar();
        assert.equal(abierto(), false);
        assert.equal(fondo.hidden, true);
        assert.equal(boton.atributos['aria-expanded'], 'false');
    }
});

test('tocar el menú fuera de una opción no lo cierra', () => {
    boton.disparar('click');
    tocar();
    assert.equal(abierto(), true);
});

test('cambiar el modo oscuro no cierra el menú (#430)', () => {
    boton.disparar('click');
    tocar('menu-link', 'menu-tema');
    assert.equal(abierto(), true);
});

test('el globo del menú encogido sale a la altura de su opción, también con la lista desplazada (#430)', () => {
    const nombre = { style: {} };
    colocarGlobo({ getBoundingClientRect: () => ({ top: 300, height: 40 }), querySelector: () => nombre });
    assert.equal(nombre.style.top, '320px');
});
