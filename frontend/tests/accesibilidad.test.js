// Accesibilidad básica (RNF-09, #74): idioma, etiquetas y botones en el HTML, y el teclado en las ventanas.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iniciarAccesibilidad } from '../js/accesibilidad.js';

const HTML = join(dirname(fileURLToPath(import.meta.url)), '..', 'html');
const paginas = readdirSync(HTML)
    .filter((n) => n.endsWith('.html'))
    .map((nombre) => ({ nombre, texto: readFileSync(join(HTML, nombre), 'utf8') }));

test('cada página completa declara el idioma español', () => {
    for (const { nombre, texto } of paginas) {
        if (texto.includes('<html')) assert.match(texto, /<html lang="es/, nombre);
    }
});

test('cada campo tiene una etiqueta: un <label> que lo envuelve, un for= o un aria-label', () => {
    for (const { nombre, texto } of paginas) {
        const conFor = new Set([...texto.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
        const envueltos = [...texto.matchAll(/<label\b[\s\S]*?<\/label>/g)].map((m) => [m.index, m[0].length]);
        for (const m of texto.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
            if (/type="hidden"|aria-label/.test(m[0])) continue;
            const id = m[0].match(/\bid="([^"]+)"/)?.[1];
            const envuelto = envueltos.some(([desde, largo]) => m.index > desde && m.index < desde + largo);
            assert.ok(conFor.has(id) || envuelto, `${nombre}: ${m[0]}`);
        }
    }
});

test('la × de cerrar y los demás controles del HTML son botones', () => {
    for (const { nombre, texto } of paginas) {
        assert.doesNotMatch(
            texto,
            /<(?:span|div|i)\b[^>]*class=["'][^"']*\b(close-btn|filter-opt|btn-edit-float|btn-restar|btn-sumar|btn-comentario|agregar-descuento|dark-mode-btn|menu-btn|user-icon)\b/,
            nombre
        );
    }
});

// Lo mínimo del DOM que usa el módulo. Los selectores se resuelven por las clases de cada elemento falso.
let documento, oyentes, cambio, visibles;

function elemento(clases = [], hijos = []) {
    const el = {
        clases: new Set(clases),
        dataset: {},
        isConnected: true,
        clics: 0,
        getClientRects: () => [1],
        matches: (selector) =>
            selector
                .split(',')
                .some((s) => [...el.clases].some((c) => s.trim() === `.${c}` || s.trim() === `[${c}]` || s === c)),
        click: () => el.clics++,
        focus: () => {
            documento.activeElement = el;
            oyentes.focusin?.({ target: el });
        },
        setAttribute: () => {},
        contains: (otro) => otro === el || hijos.includes(otro),
        querySelectorAll: () => hijos,
        querySelector: (selector) => hijos.find((h) => h.matches(selector)) ?? null
    };
    return el;
}

const tecla = (key, extra = {}) => {
    let cancelada = false;
    oyentes.keydown({ key, target: documento.activeElement, preventDefault: () => (cancelada = true), ...extra });
    return cancelada;
};

beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout'] });
    oyentes = {};
    visibles = [];
    documento = {
        activeElement: null,
        body: {},
        addEventListener: (tipo, fn) => (oyentes[tipo] = fn),
        querySelector: () => null,
        querySelectorAll: () => visibles
    };
    globalThis.MutationObserver = class {
        constructor(fn) {
            cambio = fn;
        }
        observe() {}
    };
    iniciarAccesibilidad(documento);
});

function ventanaConDosBotones() {
    const cerrar = elemento(['close-btn']);
    const aceptar = elemento(['btn-primary']);
    return { cerrar, aceptar, ventana: elemento([], [cerrar, aceptar]) };
}

test('al abrir, el foco entra en la ventana (no en la ×) y al cerrar vuelve a quien la abrió', () => {
    const abridor = elemento();
    abridor.focus();
    const { ventana, aceptar } = ventanaConDosBotones();

    visibles = [ventana];
    cambio();
    assert.equal(documento.activeElement, aceptar);

    visibles = [];
    cambio();
    assert.equal(documento.activeElement, abridor);
});

test('Escape pulsa el botón de cerrar de la ventana de arriba', () => {
    const primera = ventanaConDosBotones();
    const segunda = ventanaConDosBotones();
    visibles = [primera.ventana];
    cambio();
    visibles = [primera.ventana, segunda.ventana];
    cambio();

    assert.equal(tecla('Escape'), true);
    assert.equal(segunda.cerrar.clics, 1);
    assert.equal(primera.cerrar.clics, 0);
});

test('sin ventanas abiertas, Escape y Tab no se tocan', () => {
    assert.equal(tecla('Escape'), false);
    assert.equal(tecla('Tab'), false);
});

test('Tab da la vuelta dentro de la ventana, en los dos sentidos', () => {
    const { ventana, cerrar, aceptar } = ventanaConDosBotones();
    visibles = [ventana];
    cambio();

    tecla('Tab');
    assert.equal(documento.activeElement, cerrar);
    tecla('Tab', { shiftKey: true });
    assert.equal(documento.activeElement, aceptar);
});

test('Enter y Espacio activan un elemento con role="button"', () => {
    const icono = elemento(['[role="button"]:not(button)']);
    icono.focus();
    tecla('Enter');
    tecla(' ');
    assert.equal(icono.clics, 2);
});
