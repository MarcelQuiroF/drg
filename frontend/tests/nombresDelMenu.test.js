// El menú y el título de cada pantalla se llaman igual (#430), para que no se separen otra vez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');
const principal = leer('js/main.js');
const reservas = leer('js/modules/reservas.js');

// Cada opción del menú, en orden: { id, nombre, pagina }. `pagina`: la que abre un enlace común, sin código
const opciones = (pagina) =>
    [
        ...leer(`html/${pagina}`).matchAll(/<(a|button) [^>]*class="menu-link[^"]*"([^>]*)>.*?<span>([^<]+)<\/span>/gs)
    ].map(([opcion, , atributos, nombre]) => ({
        id: atributos.match(/id="([^"]+)"/)?.[1] ?? '',
        nombre,
        pagina: opcion.match(/href="([\w-]+\.html)"/)?.[1]
    }));

// Qué pantalla abre cada opción, según el código que la conecta
function pantallaDe(id) {
    if (id === 'menu-reservar') return reservas.match(/cargarHTML\('\.\.\/html\/([\w-]+\.html)'/)[1];
    const desde = principal.indexOf(id === 'menu-puntos' ? 'async function habilitarMenuPuntos' : `'${id}'`);
    assert.ok(desde >= 0, `main.js no conecta ${id}`);
    return principal.slice(desde).match(/cargarHTML\('\.\.\/html\/([\w-]+\.html)'/)[1];
}

const titulo = (pantalla) =>
    leer(`html/${pantalla}`).match(/<h1 class="[^"]*titulo-pagina[^"]*"[^>]*>([^<]+)<\/h1>/)?.[1];

// Sin título propio todavía. La issue que se lo pone quita la opción de esta lista.
const SIN_TITULO = {};

for (const [pagina, cuantas] of [
    ['index.html', 5],
    ['indexAdmin.html', 13]
]) {
    test(`en ${pagina}, cada opción del menú se llama como el título de su pantalla`, () => {
        const lista = opciones(pagina);
        assert.equal(lista.length, cuantas);
        for (const { id, nombre, pagina: destino } of lista) {
            if (nombre in SIN_TITULO) continue;
            assert.equal(titulo(destino ?? pantallaDe(id)), nombre, id || destino);
        }
    });
}

test('el menú de administración va en cuatro grupos, en este orden', () => {
    const grupos = [...leer('html/indexAdmin.html').matchAll(/<li class="menu-grupo">([^<]+)<\/li>/g)].map(
        ([, g]) => g
    );
    assert.deepEqual(grupos, ['Dinero', 'Personal', 'Local y menú', 'Clientes y sistema']);
});

test('el modo oscuro es un botón flotante, fuera del menú (#524)', () => {
    for (const pagina of ['index.html', 'indexAdmin.html']) {
        const html = leer(`html/${pagina}`);
        const boton = html.match(/<button[^>]*id="dark-mode-btn"[^>]*>/)?.[0] ?? '';
        assert.match(boton, /class="dark-mode-btn /, pagina);
        assert.match(boton, /aria-label="Cambiar entre modo claro y oscuro"/, pagina);
        assert.ok(html.indexOf(boton) < html.indexOf('id="sidebar"'), pagina);
        assert.ok(!opciones(pagina).some((o) => o.id === 'dark-mode-btn'), pagina);
    }
});
