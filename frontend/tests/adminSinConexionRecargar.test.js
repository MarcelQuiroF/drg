import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initAdminSinConexion } from '../js/modules/adminSinConexion.js';

const elemento = (extra = {}) => {
    const oyentes = {};
    const atributos = {};
    return {
        oyentes,
        atributos,
        hidden: false,
        textContent: '',
        innerHTML: '',
        addEventListener: (tipo, fn) => (oyentes[tipo] = fn),
        setAttribute: (nombre, valor) => (atributos[nombre] = valor),
        removeAttribute: (nombre) => delete atributos[nombre],
        querySelectorAll: () => [],
        replaceChildren: () => {},
        scrollIntoView: () => {},
        ...extra
    };
};

test('#526: «Recargar» está junto a «Mostrar»', () => {
    const html = readFileSync(new URL('../html/admin-sin-conexion.html', import.meta.url), 'utf8');
    assert.match(html, /<\/select>\s*<\/label>\s*<button [^>]*id="sin-conexion-recargar">Recargar<\/button>/);
});

test('#526: «Recargar» vuelve a pedir la lista y queda ocupado mientras llega', async (t) => {
    const ids = {
        'sin-conexion-estado': elemento({ value: 'resueltas' }),
        'sin-conexion-recargar': elemento()
    };
    const pedidas = [];
    let responder;
    globalThis.document = {
        getElementById: (id) => (ids[id] ??= elemento()),
        addEventListener: () => {}
    };
    globalThis.window = { addEventListener: () => {}, dispatchEvent: () => {}, location: {} };
    globalThis.localStorage = { getItem: () => 'token' };
    t.mock.method(globalThis, 'fetch', (url) => {
        pedidas.push(url);
        return new Promise((resolve) => (responder = resolve));
    });
    t.after(() => {
        delete globalThis.document;
        delete globalThis.window;
        delete globalThis.localStorage;
    });
    const lista = () => new Response(JSON.stringify({ estado: 'resueltas', ordenes: [] }), { status: 200 });
    const esperar = () => new Promise((resolve) => setImmediate(resolve));

    initAdminSinConexion();
    responder(lista());
    await esperar();

    const boton = ids['sin-conexion-recargar'];
    const clic = boton.oyentes.click();
    assert.equal(pedidas.length, 2);
    assert.match(pedidas[1], /\/sin-conexion\/revision\?estado=resueltas$/);
    assert.equal(boton.atributos['aria-busy'], 'true');

    responder(lista());
    await clic;
    assert.equal(boton.atributos['aria-busy'], undefined);
});
