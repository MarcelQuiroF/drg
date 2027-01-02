// Cortes de red en la pantalla de la orden (js/modules/productos.js, #572): si no se sabe si el servidor guardó un
// cambio, la caja lo dice y vuelve a leer la orden, para que nadie lo repita y se cobre dos veces.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const { cargarProductosPage } = await import('../js/modules/productos.js');

const CAFE = { id: 1, nombre: 'Café', precio: '10.00', zona: 'COCINA', estado: true, activado: true };
const PRODUCTOS = [{ ...CAFE, Categoria: { nombre: 'Comida', zona: 'COCINA' } }];
const MESAS = [1, 2].map((numero) => ({ id: numero, numero, nombre: `Mesa ${numero}` }));

let orden; // la orden de la mesa 1, o null: { id, modo_juegos, cafes, personas }
let claves; // las que llegaron al abrir la mesa
let cortes; // los pedidos que fallan: 'antes' de llegar al servidor o 'despues', cuando ya guardó

const responder = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });

function atender({ method, camino, datos }) {
    if (method === 'POST' && camino === '/ordenes') {
        if (orden) return responder({ message: 'La mesa ya está ocupada.' }, 409);
        claves.push(datos.clave);
        orden = { id: 7, modo_juegos: 'TAMANO', cafes: 1, personas: 0 };
        return responder({ orden }, 201);
    }
    if (method === 'POST') {
        if (orden.cobrada) return responder({ message: 'La orden ya se cobró.' }, 409);
        orden.cafes += 1;
        return responder({}, 201);
    }
    if (method === 'PUT') {
        if (camino.endsWith('/modo-juegos')) orden.modo_juegos = datos.modo;
        else if (camino.endsWith('/entrada')) orden.personas = datos.personas;
        else orden.cafes = datos.cantidad;
        return responder({});
    }
    if (method === 'DELETE') {
        if (camino === '/ordenes/7') orden = null;
        else orden.cafes = 0;
        return responder({});
    }
    if (camino.startsWith('/ordenes?')) return responder(orden && camino.includes('mesa_id=1&') ? [orden] : []);
    if (camino.startsWith('/ordenes-productos?')) {
        return responder(
            orden.cafes ? [{ id: 5, cantidad: orden.cafes, precio_unitario: '10.00', Producto: CAFE }] : []
        );
    }
    if (camino.startsWith('/ordenes-juegos?')) {
        return responder(
            orden.personas ? [{ id: 9, tipo: 'ENTRADA', cantidad: orden.personas, precio_unitario: '10.00' }] : []
        );
    }
    if (camino.startsWith('/ordenes/')) return responder({ total: 0, pagado: 0, lista_descuentos: [] });
    if (camino === '/mesas') return responder(MESAS);
    if (camino === '/productos') return responder(PRODUCTOS);
    return responder([]);
}

globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
    const pedido = { method, camino: ruta.replace('/api/v1', ''), datos: body && JSON.parse(body) };
    const corte = cortes.find((c) => c.es(pedido));
    if (corte?.cuando === 'antes') throw new TypeError('Failed to fetch');
    const respuesta = atender(pedido);
    await corte?.espera;
    if (corte) throw new TypeError('Failed to fetch');
    return respuesta;
};

const cambios = ({ method }) => method !== 'GET';
const lecturas = ({ method, camino }) => method === 'GET' && camino.startsWith('/ordenes');
const cortar = (es, cuando) => cortes.push({ es, cuando });

const entrar = async (mesa) => {
    await cargarProductosPage(mesa);
    await asentar();
};
const conOrden = async (datos) => {
    orden = { id: 7, modo_juegos: 'TAMANO', cafes: 1, personas: 0, ...datos };
    await entrar(1);
};
const tocar = async (elemento) => {
    await elemento.onclick();
    await asentar();
};
const tocarCafe = () => tocar(porId('productos-container').hijos[0].querySelector('.producto-card'));
const lineas = () => porId('mesa-productos').hijos.map((linea) => linea.querySelector('.item-texto').textContent);
const aviso = () => porId('notification-message').textContent;
const REVISAR = 'Revisa la orden antes de volver a intentarlo.';
const SIN_LEER =
    'La orden en pantalla puede no estar al día. Cuando vuelva la conexión, entra de nuevo a la mesa y revísala.';

beforeEach(() => {
    limpiarPantalla();
    orden = null;
    claves = [];
    cortes = [];
});

test('se pierde la respuesta al agregar: se avisa y se ve que el producto sí quedó', async () => {
    await conOrden();
    assert.deepEqual(lineas(), ['1 × Café']);
    cortar(cambios, 'despues');
    await tocarCafe();

    assert.equal(aviso(), `No se pudo confirmar si se agregó «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), ['2 × Café']);
});

test('la red se corta antes de llegar al servidor: el mismo aviso, y la orden sigue igual', async () => {
    await conOrden();
    cortar(cambios, 'antes');
    await tocarCafe();
    assert.equal(aviso(), `No se pudo confirmar si se agregó «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), ['1 × Café']);
});

test('se pierde la respuesta al abrir la mesa: se ve la orden que sí se abrió', async () => {
    await entrar(1);
    cortar(cambios, 'despues');
    await tocarCafe();
    assert.equal(aviso(), `No se pudo confirmar si se agregó «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), ['1 × Café']);
});

test('después de ver esa orden, la siguiente apertura de la mesa lleva otra clave', async () => {
    await entrar(1);
    cortar(cambios, 'despues');
    await tocarCafe();
    // Otro equipo libera la mesa, y la caja se entera al quitar el café
    cortes = [];
    await tocar(porId('mesa-productos').hijos[0].querySelector('.btn-restar'));
    orden = null;
    cortar(cambios, 'antes');
    await tocar(porId('btn-confirm-delete'));
    cortes = [];
    await tocarCafe();

    assert.equal(claves.length, 2);
    assert.notEqual(claves[0], claves[1]);
});

test('sin red tampoco se puede leer la orden: el aviso dice que la pantalla puede no estar al día', async () => {
    await conOrden();
    cortar(() => true, 'antes');
    await tocarCafe();
    assert.equal(aviso(), `No se pudo confirmar si se agregó «Café». ${SIN_LEER}`);
});

test('el producto se agregó, pero la orden no se pudo leer: se avisa', async () => {
    await conOrden();
    cortar(lecturas, 'antes');
    await tocarCafe();
    assert.equal(orden.cafes, 2);
    assert.equal(aviso(), SIN_LEER);
});

test('el servidor rechaza el producto y la orden no se pudo leer: el aviso conserva el motivo', async () => {
    await conOrden({ cobrada: true });
    cortar(lecturas, 'antes');
    await tocarCafe();
    assert.equal(aviso(), `La orden ya se cobró. ${SIN_LEER}`);
});

test('al entrar a la mesa no se puede leer su orden: se avisa', async () => {
    cortar(lecturas, 'antes');
    await conOrden();
    assert.equal(aviso(), SIN_LEER);
});

test('se corta la red al cambiar la cantidad', async () => {
    await conOrden({ cafes: 3 });
    cortar(cambios, 'despues');
    await tocar(porId('mesa-productos').hijos[0].querySelector('.btn-restar'));
    assert.equal(aviso(), `No se pudo confirmar si cambió la cantidad de «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), ['2 × Café']);
});

test('se corta la red al quitar un producto', async () => {
    await conOrden();
    await tocar(porId('mesa-productos').hijos[0].querySelector('.btn-restar'));
    cortar(cambios, 'despues');
    await tocar(porId('btn-confirm-delete'));
    assert.equal(aviso(), `No se pudo confirmar si se quitó «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), []);
});

test('se corta la red al guardar la entrada: el contador muestra lo que quedó guardado', async () => {
    await conOrden({ modo_juegos: 'ENTRADA', cafes: 0 });
    await tocar(porId('btn-cat-juego'));
    const contador = () => porId('productos-container').hijos[0].hijos;
    await tocar(contador()[2].hijos[2]);
    cortar(cambios, 'despues');
    await tocar(contador()[3]);

    assert.equal(aviso(), `No se pudo confirmar si se guardó la entrada. ${REVISAR}`);
    assert.equal(contador()[2].hijos[1].textContent, '1');
    assert.equal(contador()[3].disabled, true);
});

test('se corta la red al cambiar la forma de cobrar los juegos', async () => {
    await conOrden();
    const boton = porId('btn-cambiar-modo');
    boton.dataset.modo = 'ENTRADA';
    cortar(cambios, 'despues');
    await tocar(boton);
    assert.equal(aviso(), `No se pudo confirmar si cambió la forma de cobrar los juegos. ${REVISAR}`);
});

test('se corta la red al liberar la mesa: se avisa y se ve que quedó sin orden', async () => {
    await conOrden({ cafes: 0 });
    assert.equal(porId('btn-liberar-mesa').hidden, false);
    cortar(cambios, 'despues');
    await tocar(porId('btn-liberar-mesa'));
    assert.equal(aviso(), `No se pudo confirmar si la mesa quedó libre. ${REVISAR}`);
    assert.equal(porId('btn-liberar-mesa').hidden, true);
});

test('la red de la mesa 1 falla cuando ya se está en la mesa 2: el aviso dice de qué mesa es', async () => {
    await conOrden();
    const { promise, resolve } = Promise.withResolvers();
    cortes.push({ es: cambios, cuando: 'despues', espera: promise });
    porId('productos-container').hijos[0].querySelector('.producto-card').onclick();
    await entrar(2);
    resolve();
    await asentar();

    assert.equal(porId('notification-title').textContent, 'Aviso de Mesa 1');
    assert.equal(aviso(), `No se pudo confirmar si se agregó «Café». ${REVISAR}`);
    assert.deepEqual(lineas(), []);
});
