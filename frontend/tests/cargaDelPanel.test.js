// Cargas que fallan o se demoran en Descuentos y Asistencias (#583).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elemento, asentar, limpiarPantalla, porId } from './soporte/pantalla.js';
import { initAdminDescuentos } from '../js/modules/adminDescuentos.js';
import { initAdminAsistencias } from '../js/modules/adminAsistencias.js';

const sinRed = () => Promise.reject(new TypeError('Failed to fetch'));

// Lo que estas pantallas piden de más al documento de mentira
Elemento.prototype.isConnected = true;
Elemento.prototype.insertAdjacentHTML = function () {};
Elemento.prototype.createTHead = () => ({ insertRow: () => new Elemento() });
// tabla() hace createTBody().append(...): el cuerpo queda colgado de la tabla para llegar a sus filas
Elemento.prototype.createTBody = function () {
    const cuerpo = new Elemento();
    this.append(cuerpo);
    return cuerpo;
};

test('si los empleados no cargan, la tabla de descuentos carga igual y se avisa', async (t) => {
    limpiarPantalla();
    t.mock.method(globalThis, 'fetch', async (url) =>
        url.includes('/empleados') ? sinRed() : Response.json({ descuentos: [], totales: { cantidad: 0 } })
    );
    await initAdminDescuentos();
    assert.equal(porId('nota-descuentos').hidden, true);
    assert.equal(porId('error-descuentos').hidden, true);
    assert.match(porId('notification-message').textContent, /empleados/);
});

test('sin red, el error de la tabla de descuentos se dice en español', async (t) => {
    limpiarPantalla();
    t.mock.method(globalThis, 'fetch', sinRed);
    await initAdminDescuentos();
    assert.equal(porId('error-descuentos').hidden, false);
    assert.match(porId('error-descuentos').textContent, /^No se pudieron cargar los descuentos/);
});

const empleado = (nombre) => ({
    nombre,
    dias_de_trabajo_del_mes: 20,
    porcentaje_acumulado: 0,
    monto_acumulado: 0,
    asistencias: [{ id: 7, fecha: '2027-01-02', estado: 'FALTA', aprobado: true, descuento_original: 100 }]
});
const reporte = (nombre) => Response.json({ empleados: [empleado(nombre)] });

// La lista de fichas: como en el navegador, escribirle un texto borra lo que tenía
function pantallaDeAsistencias() {
    limpiarPantalla();
    const lista = porId('lista-asistencias');
    let texto = '';
    Object.defineProperty(lista, 'textContent', {
        get: () => texto,
        set: (valor) => {
            texto = valor;
            lista.hijos = [];
        }
    });
    const selector = porId('mes-asistencias');
    selector.validity = { valid: true };
    let cambiarMes;
    selector.addEventListener = (tipo, fn) => (cambiarMes = fn);
    return { lista, selector, cambiarMes: () => cambiarMes() };
}

const nombres = (lista) => lista.hijos.map((ficha) => ficha.hijos[0].hijos[0].textContent);
// El botón «Quitar descuento» de la primera ficha
const boton = (lista) => lista.hijos[0].hijos[1].hijos[0].hijos[0].hijos[3].hijos[0];

// Cada GET del reporte espera a que la prueba lo responda
function servidor(t) {
    const pendientes = [];
    t.mock.method(globalThis, 'fetch', (url, opciones) =>
        opciones?.method === 'PUT'
            ? Promise.resolve(Response.json({}))
            : new Promise((responder, fallar) => pendientes.push({ responder, fallar }))
    );
    return pendientes;
}

async function abrirAsistencias(t) {
    const pantalla = pantallaDeAsistencias();
    const pendientes = servidor(t);
    initAdminAsistencias();
    await asentar();
    pendientes.shift().responder(reporte('Ana'));
    await asentar();
    return { ...pantalla, pendientes };
}

test('quitar un descuento deja la lista puesta hasta tener la nueva', async (t) => {
    const { lista, pendientes } = await abrirAsistencias(t);
    boton(lista).onclick();
    await asentar();
    assert.equal(pendientes.length, 1);
    assert.deepEqual(nombres(lista), ['Ana']);
    pendientes.shift().responder(reporte('Beto'));
    await asentar();
    assert.deepEqual(nombres(lista), ['Beto']);
});

test('si la recarga falla, la lista se queda, se avisa y el botón vuelve a servir', async (t) => {
    const { lista, pendientes } = await abrirAsistencias(t);
    const quitar = boton(lista);
    quitar.onclick();
    await asentar();
    pendientes.shift().fallar(new TypeError('Failed to fetch'));
    await asentar();
    assert.deepEqual(nombres(lista), ['Ana']);
    assert.match(porId('notification-message').textContent, /desactualizada/);
    assert.equal(quitar.disabled, false);
});

test('una recarga que llega tarde no pisa a una más nueva', async (t) => {
    const { lista, pendientes } = await abrirAsistencias(t);
    boton(lista).onclick();
    await asentar();
    boton(lista).onclick();
    await asentar();
    const [vieja, nueva] = pendientes;
    nueva.responder(reporte('Nueva'));
    await asentar();
    vieja.responder(reporte('Vieja'));
    await asentar();
    assert.deepEqual(nombres(lista), ['Nueva']);
});

test('al cambiar de mes no quedan a la vista las fichas del anterior', async (t) => {
    const { lista, selector, cambiarMes, pendientes } = await abrirAsistencias(t);
    selector.value = '2026-12';
    cambiarMes();
    await asentar();
    assert.deepEqual(nombres(lista), []);
    assert.equal(lista.textContent, 'Cargando asistencias…');
    pendientes.shift().fallar(new TypeError('Failed to fetch'));
    await asentar();
    assert.match(lista.textContent, /^No se pudo cargar el reporte/);
});
