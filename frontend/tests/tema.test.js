import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const codigo = await readFile(new URL('../js/tema.js', import.meta.url), 'utf8');

// Carga tema.js como lo haría el navegador; `guardado` es el localStorage, que sobrevive entre cargas
function cargarPagina(guardado, equipoOscuro = false) {
    const clases = new Set();
    const body = {
        classList: {
            toggle(clase, activar = !clases.has(clase)) {
                if (activar) clases.add(clase);
                else clases.delete(clase);
                return activar;
            }
        }
    };
    // El script corre en el <head>: al cargarse todavía no hay <body>
    const documento = {
        body: null,
        documentElement: {},
        addEventListener: (_evento, funcion) => (escuchas.clic = funcion)
    };
    const escuchas = {};
    const delEquipo = {
        matches: equipoOscuro,
        addEventListener: (_evento, funcion) => (escuchas.equipo = funcion)
    };
    runInNewContext(codigo, {
        window: { matchMedia: () => delEquipo },
        localStorage: {
            getItem: (clave) => guardado.get(clave) ?? null,
            setItem: (clave, valor) => guardado.set(clave, valor)
        },
        MutationObserver: class {
            constructor(funcion) {
                escuchas.body = () => funcion([], this);
            }
            observe() {}
            disconnect() {}
        },
        document: documento
    });
    documento.body = body;
    escuchas.body();
    return {
        oscuro: () => clases.has('dark-mode'),
        pulsar: (id) => escuchas.clic({ target: { closest: (selector) => (selector === `#${id}` ? {} : null) } }),
        cambiarEquipo(matches) {
            delEquipo.matches = matches;
            escuchas.equipo();
        }
    };
}

test('sin elección, la web sigue el modo del equipo, también si cambia con la página abierta', () => {
    const guardado = new Map();
    assert.equal(cargarPagina(guardado).oscuro(), false);

    const pagina = cargarPagina(guardado, true);
    assert.equal(pagina.oscuro(), true);
    pagina.cambiarEquipo(false);
    assert.equal(pagina.oscuro(), false);
    assert.equal(guardado.size, 0);
});

test('el modo elegido con el botón se conserva al recargar y manda sobre el del equipo (#404)', () => {
    const guardado = new Map();
    const pagina = cargarPagina(guardado);
    pagina.pulsar('logout-btn');
    assert.equal(pagina.oscuro(), false);

    pagina.pulsar('dark-mode-btn');
    assert.equal(pagina.oscuro(), true);
    assert.equal(cargarPagina(guardado).oscuro(), true);

    pagina.pulsar('dark-mode-btn');
    const recargada = cargarPagina(guardado, true);
    assert.equal(recargada.oscuro(), false);
    recargada.cambiarEquipo(true);
    assert.equal(recargada.oscuro(), false);
});

test('cada página de la web carga el modo en el <head> y sin ser módulo, para que no haya destello', async () => {
    for (const pagina of ['index', 'indexAdmin', 'login', 'cerrado']) {
        const html = await readFile(new URL(`../html/${pagina}.html`, import.meta.url), 'utf8');
        const cabeza = html.split('</head>')[0];
        assert.match(cabeza, /<script src="\.\.\/js\/tema\.js"><\/script>/, pagina);
    }
});
