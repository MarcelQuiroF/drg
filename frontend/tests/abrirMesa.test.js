// Abrir una mesa con lo primero que se pide (js/modules/productos.js, #549): si se rechaza, la caja dice por qué y no
// queda una orden vacía. El servidor de mentira guarda la orden y su primer ítem, o nada, como el de verdad.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const { cargarProductosPage } = await import('../js/modules/productos.js');

const SIN_TAMANO = '"Azul" todavía no tiene tamaño, así que no tiene precio y no se puede agregar.';
const JUEGOS = [
    { id: 1, nombre: 'Azul', precio: null, tamano: null, activado: true },
    { id: 2, nombre: 'Catan', precio: '15.00', tamano: { nombre: 'Grande', precio: '15.00' }, activado: true }
];

let orden; // la orden de la mesa, o null
let agregados; // los juegos que quedaron en la orden
let pedidos; // los POST que mandó la caja
let perderRespuesta; // el servidor guarda, pero la respuesta no llega

const responder = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });
const rechazo = (codigo, message) => responder({ codigo, message }, 409);

function abrirEnElServidor({ clave, primer_item: item }) {
    if (orden?.clave === clave) {
        return orden.primero === item.juego_id
            ? responder({ orden, repetido: true })
            : rechazo('CLAVE_USADA', 'Esa clave ya se usó.');
    }
    if (orden) return rechazo(undefined, 'La mesa ya está ocupada.');
    if (item.juego_id === 1) return rechazo('JUEGO_SIN_TAMANO', SIN_TAMANO);
    orden = { id: 7, modo_juegos: 'TAMANO', clave, primero: item.juego_id };
    agregados.push(item.juego_id);
    return responder({ orden, repetido: false }, 201);
}

globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
    const camino = ruta.replace('/api/v1', '');
    if (method === 'POST') {
        const datos = JSON.parse(body);
        pedidos.push({ camino, ...datos });
        let respuesta;
        if (camino === '/ordenes') respuesta = abrirEnElServidor(datos);
        else if (datos.juego_id === 1) respuesta = rechazo('JUEGO_SIN_TAMANO', SIN_TAMANO);
        else {
            agregados.push(datos.juego_id);
            respuesta = responder({}, 201);
        }
        if (perderRespuesta) {
            perderRespuesta = false;
            throw new TypeError('Failed to fetch');
        }
        return respuesta;
    }
    if (camino.startsWith('/ordenes?')) return responder(orden ? [orden] : []);
    if (camino === '/juegos') return responder(JUEGOS);
    if (camino.startsWith('/ordenes/')) return responder({ total: 0, pagado: 0, lista_descuentos: [] });
    return responder([]);
};

const tarjeta = (id) => porId('productos-container').hijos[id - 1].querySelector('.producto-card');
const tocar = (id) => tarjeta(id).onclick();
const aviso = () => porId('notification-message').textContent;

// Una mesa libre, con la pestaña Juegos
beforeEach(async () => {
    limpiarPantalla();
    orden = null;
    agregados = [];
    pedidos = [];
    perderRespuesta = false;
    await cargarProductosPage(1);
    porId('btn-cat-juego').onclick();
    await asentar();
});

test('un juego sin tamaño en una mesa libre: se dice por qué y la mesa no se abre', async () => {
    await tocar(1);
    await asentar();

    assert.equal(aviso(), SIN_TAMANO);
    assert.equal(orden, null);
    assert.deepEqual(
        pedidos.map((p) => p.camino),
        ['/ordenes']
    );
});

test('un juego sin tamaño en una mesa con orden: también se dice por qué', async () => {
    await tocar(2);
    await asentar();
    await tocar(1);
    await asentar();

    assert.equal(aviso(), SIN_TAMANO);
    assert.deepEqual(agregados, [2]);
});

test('abrir con un juego lo agrega una sola vez', async () => {
    await tocar(2);
    await asentar();
    assert.deepEqual(agregados, [2]);
    assert.equal(porId('sin-orden').hidden, true);
});

test('dos toques seguidos: si el primero se rechaza, el segundo abre la mesa', async () => {
    await Promise.all([tocar(1), tocar(2)]);
    await asentar();
    assert.deepEqual(agregados, [2]);
    assert.equal(aviso(), SIN_TAMANO);
});

test('tres toques seguidos abren una sola orden con los tres juegos', async () => {
    await Promise.all([tocar(2), tocar(2), tocar(2)]);
    await asentar();
    assert.deepEqual(agregados, [2, 2, 2]);
    assert.equal(pedidos.filter((p) => p.camino === '/ordenes').length, 1);
});

test('si se pierde la respuesta, tocar lo mismo otra vez no lo agrega dos veces', async () => {
    perderRespuesta = true;
    await tocar(2);
    await tocar(2);
    await asentar();
    assert.deepEqual(agregados, [2]);
});

test('si se pierde la respuesta y se toca otra cosa, se agrega a la orden que sí se abrió', async () => {
    JUEGOS.push({ ...JUEGOS[1], id: 3, nombre: 'Dixit' });
    porId('btn-cat-juego').onclick();
    await asentar();
    perderRespuesta = true;
    await tocar(2);
    await tocar(3);
    await asentar();
    JUEGOS.pop();
    assert.deepEqual(agregados, [2, 3]);
});
