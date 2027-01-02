// El contador de entrada por persona de la orden (js/modules/productos.js, #468): después de cada cambio muestra las
// personas que quedaron guardadas. Con un documento de mentira: solo lo que la pantalla toca.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const { cargarProductosPage } = await import('../js/modules/productos.js');

// El servidor: una mesa con su orden en modo entrada y las personas que se le guardaron
let personas;
const orden = { id: 1, modo_juegos: 'ENTRADA', precio_entrada: '10.00' };
const lineas = () =>
    personas ? [{ id: 5, tipo: 'ENTRADA', cantidad: personas, precio_unitario: '10.00', comentario: '' }] : [];
globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
    const camino = ruta.replace('/api/v1', '');
    const responder = (cuerpo) => new Response(JSON.stringify(cuerpo));
    if (method === 'PUT' && camino === '/ordenes/1/entrada') {
        personas = JSON.parse(body).personas;
        return responder({});
    }
    if (method === 'DELETE' && camino === '/ordenes-juegos/5') {
        personas = 0;
        return responder({});
    }
    if (camino.startsWith('/ordenes?')) return responder([orden]);
    if (camino.startsWith('/ordenes-juegos')) return responder(lineas());
    if (camino === '/ordenes/1/cuenta') return responder({ total: personas * 10, pagado: 0, lista_descuentos: [] });
    return responder([]);
};

// La tarjeta del contador y sus partes
const contador = () => {
    const [tarjeta] = porId('productos-container').hijos;
    const [, , fila, guardar] = tarjeta.hijos;
    const [menos, numero, mas] = fila.hijos;
    return { menos, numero, mas, guardar };
};

// La mesa abierta, con la pestaña Juegos
beforeEach(async () => {
    limpiarPantalla();
    personas = 0;
    await cargarProductosPage(1);
    porId('btn-cat-juego').onclick();
    await asentar();
});

test('al guardar, el contador muestra las personas guardadas', async () => {
    contador().mas.onclick();
    contador().mas.onclick();
    await contador().guardar.onclick();
    await asentar();

    assert.equal(contador().numero.textContent, '2');
    assert.equal(contador().guardar.disabled, true);
});

test('al quitar la línea de la entrada, el contador vuelve a 0', async () => {
    contador().mas.onclick();
    await contador().guardar.onclick();
    await asentar();

    // El "−" de la línea con una sola persona pide confirmar antes de quitarla
    const [linea] = porId('mesa-productos').hijos;
    await linea.querySelector('.btn-restar').onclick();
    await porId('btn-confirm-delete').onclick();
    await asentar();

    assert.equal(contador().numero.textContent, '0');
    assert.equal(contador().guardar.disabled, true);
});
