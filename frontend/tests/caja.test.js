import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { crearActualizador, desfase, sinServidor } from '../js/fotoCaja.js';

function probarWorker(fetch) {
    const eventos = {};
    const archivos = ['/html/index.html', '/js/caja.js', '/js/fotoCaja.js', '/css/componentes/caja.css'];
    const self = {
        location: { origin: 'https://drg.test' },
        recursosCaja: { archivos, version: 'prueba' },
        addEventListener(tipo, fn) {
            eventos[tipo] = fn;
        }
    };
    const copias = new Map(archivos.map((ruta) => [ruta, new Response('copia')]));
    const cache = { match: (ruta) => copias.get(ruta), put: (ruta, valor) => copias.set(ruta, valor) };
    runInNewContext(readFileSync(new URL('../html/sw.js', import.meta.url), 'utf8'), {
        self,
        URL,
        fetch,
        caches: { open: async () => cache },
        importScripts() {},
        AbortController,
        clearTimeout,
        setTimeout(fn, ms) {
            assert.equal(ms, 3000);
            return setTimeout(fn, 1);
        }
    });
    return (ruta, method = 'GET') => {
        let respuesta;
        eventos.fetch({
            request: { method, url: new URL(ruta, self.location.origin).href },
            respondWith: (promesa) => {
                respuesta = promesa;
            }
        });
        return respuesta;
    };
}

test('el worker deja pasar API, login, otros orígenes y otras aplicaciones', () => {
    const solicitar = probarWorker(assert.fail);
    for (const ruta of [
        '/api/v1/sin-conexion/foto',
        '/api/v1/salud',
        '/pedidos/',
        '/puntos/',
        '/html/login.html',
        'https://otro.test/html/index.html'
    ]) {
        assert.equal(solicitar(ruta), undefined);
    }
    assert.equal(solicitar('/html/index.html', 'POST'), undefined);
});

test('la red tiene prioridad y actualiza la copia para el siguiente corte', async () => {
    let enRed = true;
    const solicitar = probarWorker(async () => {
        if (!enRed) throw new TypeError();
        return new Response('nueva');
    });
    assert.equal(await (await solicitar('/html/index.html')).text(), 'nueva');
    enRed = false;
    assert.equal(await (await solicitar('/html/index.html')).text(), 'nueva');
    assert.equal(await (await solicitar('/js/caja.js')).text(), 'copia');
});

test('una petición colgada usa la copia al vencer el plazo', async () => {
    const solicitar = probarWorker(
        (_, { signal }) =>
            new Promise((resolve, reject) => {
                const espera = setTimeout(() => resolve(new Response('tarde')), 100);
                signal.addEventListener('abort', () => {
                    clearTimeout(espera);
                    reject(signal.reason);
                });
            })
    );
    assert.equal(await (await solicitar('/js/fotoCaja.js')).text(), 'copia');
});

test('solo la caja pide y guarda, también si hay acciones durante la descarga', async () => {
    let marcada = false;
    let solicitudes = 0;
    const fotos = [];
    const actualizar = crearActualizador({
        habilitada: () => marcada,
        pedir: async () => ++solicitudes,
        guardar: async (foto) => fotos.push(foto),
        fallo: assert.fail
    });
    await actualizar();
    assert.equal(solicitudes, 0);
    marcada = true;
    await Promise.all([actualizar(), actualizar()]);
    assert.deepEqual(fotos, [1, 2]);
    const pendiente = actualizar();
    marcada = false;
    await pendiente;
    assert.deepEqual(fotos, [1, 2]);
});

test('un fallo aislado con salud disponible no ofrece el modo', async () => {
    assert.equal(
        await sinServidor(async (ruta, opciones) => {
            assert.equal(ruta, '/api/v1/salud');
            assert.equal(opciones.cache, 'no-store');
            return Response.json({ estado: 'ok' });
        }),
        false
    );
    assert.equal(
        await sinServidor(async () => {
            throw new TypeError();
        }),
        true
    );
    assert.equal(await sinServidor(async () => new Response('', { status: 503 })), true);
});

test('el desfase estima servidor menos reloj local en el punto medio', () => {
    assert.equal(desfase(new Date(5000).toUTCString(), 1000, 1400), 3800);
    assert.equal(desfase(null, 1000, 1400), null);
});
