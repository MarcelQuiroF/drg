// Pasar a otra mesa con la red lenta (js/modules/productos.js, #564): lo que responde tarde es de la mesa anterior, y
// no puede cambiar la orden ni la pantalla de la nueva. El servidor de mentira guarda una orden por mesa, y cada
// prueba elige qué respuesta se demora.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const { cargarProductosPage } = await import('../js/modules/productos.js');

const MESAS = [1, 2].map((numero) => ({ id: numero, numero, nombre: `Mesa ${numero}` }));
const PRODUCTOS = [1, 2].map((id) => ({
    id,
    nombre: `Plato ${id}`,
    precio: '10.00',
    zona: 'COCINA',
    estado: true,
    activado: true,
    Categoria: { nombre: 'Comida', zona: 'COCINA' }
}));
const AGOTADO = 'El producto está agotado.';

let ordenes; // por mesa: { id, mesa, productos }
let rechazar; // los productos que el servidor no deja agregar
let reserva; // la reserva que aparta la mesa 1, o null
let demoras; // { es: (pedido) => boolean, suelta: Promise }

const responder = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });
const rechazo = (datos) => responder(datos, 409);

function atender({ method, camino, datos }) {
    if (method === 'POST' && camino === '/ordenes') {
        if (ordenes[datos.mesa_id]) return rechazo({ message: 'La mesa ya está ocupada.' });
        if (reserva && datos.mesa_id === 1) return rechazo({ codigo: 'MESA_RESERVADA', reserva });
        if (rechazar.includes(datos.primer_item.producto_id)) return rechazo({ message: AGOTADO });
        const orden = { id: datos.mesa_id * 10, modo_juegos: 'TAMANO', productos: [datos.primer_item.producto_id] };
        ordenes[datos.mesa_id] = orden;
        return responder({ orden }, 201);
    }
    if (method === 'POST') {
        if (rechazar.includes(datos.producto_id)) return rechazo({ message: AGOTADO });
        Object.values(ordenes)
            .find((o) => o.id === datos.orden_id)
            .productos.push(datos.producto_id);
        return responder({}, 201);
    }
    const buscada = new URLSearchParams(camino.split('?')[1]);
    if (camino.startsWith('/ordenes?')) {
        const orden = ordenes[buscada.get('mesa_id')];
        return responder(orden ? [orden] : []);
    }
    if (camino.startsWith('/ordenes-productos?')) {
        const orden = Object.values(ordenes).find((o) => o.id === Number(buscada.get('orden_id')));
        return responder(
            orden.productos.map((id, i) => ({
                id: orden.id * 100 + i,
                cantidad: 1,
                precio_unitario: '10.00',
                Producto: PRODUCTOS[id - 1]
            }))
        );
    }
    if (camino.startsWith('/ordenes/')) return responder({ total: 0, pagado: 0, lista_descuentos: [] });
    if (camino === '/mesas') return responder(MESAS);
    if (camino === '/productos') return responder(PRODUCTOS);
    return responder([]);
}

globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
    const pedido = { method, camino: ruta.replace('/api/v1', ''), datos: body && JSON.parse(body) };
    const respuesta = atender(pedido);
    const demora = demoras.find((d) => d.es(pedido));
    if (demora) {
        demoras.splice(demoras.indexOf(demora), 1);
        await demora.suelta;
    }
    return respuesta;
};

// El servidor atiende enseguida el próximo pedido que cumpla, pero la respuesta espera hasta llamar a lo que devuelve
const demorar = (es) => {
    const { promise, resolve } = Promise.withResolvers();
    demoras.push({ es, suelta: promise });
    return async () => {
        resolve();
        await asentar();
    };
};
const abrirMesa = (pedido) => pedido.method === 'POST' && pedido.camino === '/ordenes';
const agregar = (pedido) => pedido.method === 'POST' && pedido.camino === '/ordenes-productos';
const leerOrden = (mesa) => (pedido) => pedido.camino.startsWith(`/ordenes?mesa_id=${mesa}&`);

const entrar = async (mesa) => {
    cargarProductosPage(mesa);
    await asentar();
};
const tocar = async (id) => {
    porId('productos-container').hijos[id - 1].querySelector('.producto-card').onclick();
    await asentar();
};
const lineasEnPantalla = () => porId('mesa-productos').hijos.length;
const titulo = () => globalThis.document.querySelector('.titulo-mesa').textContent;
const aviso = () => `${porId('notification-title').textContent}: ${porId('notification-message').textContent}`;

beforeEach(() => {
    limpiarPantalla();
    ordenes = {};
    rechazar = [];
    reserva = null;
    demoras = [];
});

test('la mesa 1 termina de abrirse cuando ya se está en la mesa 2: la mesa 2 sigue sin orden', async () => {
    await entrar(1);
    const soltar = demorar(abrirMesa);
    await tocar(1);
    await entrar(2);
    await soltar();

    assert.equal(titulo(), 'Mesa 2');
    assert.equal(lineasEnPantalla(), 0);

    await tocar(2);
    assert.deepEqual(ordenes[1].productos, [1]);
    assert.deepEqual(ordenes[2].productos, [2]);
    assert.equal(lineasEnPantalla(), 1);
});

test('la orden de la mesa 1 se lee tarde: la mesa 2 no se queda con ella', async () => {
    ordenes[1] = { id: 10, modo_juegos: 'TAMANO', productos: [1, 1] };
    const soltar = demorar(leerOrden(1));
    await entrar(1);
    await entrar(2);
    await soltar();
    assert.equal(lineasEnPantalla(), 0);

    await tocar(2);
    assert.deepEqual(ordenes[1].productos, [1, 1]);
    assert.deepEqual(ordenes[2].productos, [2]);
});

test('dos toques seguidos en la mesa 1 antes de cambiar: los dos quedan en la mesa 1', async () => {
    await entrar(1);
    const soltar = demorar(abrirMesa);
    await tocar(1);
    await tocar(2);
    await entrar(2);
    await soltar();

    assert.deepEqual(ordenes[1].productos, [1, 2]);
    assert.equal(ordenes[2], undefined);
    assert.equal(lineasEnPantalla(), 0);
});

test('abrir la mesa 2 no espera a la mesa 1, que todavía se está abriendo', async () => {
    await entrar(1);
    const soltar = demorar(abrirMesa);
    await tocar(1);
    await entrar(2);
    await tocar(2);
    assert.deepEqual(ordenes[2].productos, [2]);

    await soltar();
    await tocar(2);
    assert.deepEqual(ordenes[1].productos, [1]);
    assert.deepEqual(ordenes[2].productos, [2, 2]);
});

test('si la mesa 1 rechaza el producto cuando ya se está en la mesa 2, el aviso dice de qué mesa es', async () => {
    ordenes[1] = { id: 10, modo_juegos: 'TAMANO', productos: [1] };
    await entrar(1);
    rechazar = [2];
    const soltar = demorar(agregar);
    await tocar(2);
    await entrar(2);
    await soltar();
    assert.equal(aviso(), `Aviso de Mesa 1: ${AGOTADO}`);
});

test('la mesa 1 está reservada, pero ya se está en la mesa 2: no se pregunta ni se abre nada', async () => {
    reserva = { id: 5, hora: '2027-01-02T20:00:00-04:00', cantidad_personas: 4, cliente: 'Ana' };
    await entrar(1);
    const soltar = demorar(abrirMesa);
    await tocar(1);
    await entrar(2);
    await soltar();
    assert.match(aviso(), /^Aviso de Mesa 1: Ana la reservó para las .* No se agregó nada/);
    assert.deepEqual(ordenes, {});
});

test('el nombre de la mesa 1 llega tarde: el título sigue diciendo Mesa 2', async () => {
    const soltar = demorar((pedido) => pedido.camino === '/mesas');
    await entrar(1);
    await entrar(2);
    await soltar();
    assert.equal(titulo(), 'Mesa 2');
});

test('se eligen dos mesas seguidas y la primera pantalla llega después: queda la segunda', async () => {
    const soltar = demorar((pedido) => pedido.camino.endsWith('productos.html'));
    await entrar(1);
    await entrar(2);
    await soltar();
    assert.equal(titulo(), 'Mesa 2');
    await tocar(1);
    assert.deepEqual(Object.keys(ordenes), ['2']);
});

// De regresión: con el código anterior también pasaba
test('salir y volver a la misma mesa mientras se abre: se ve lo que se agregó', async () => {
    await entrar(1);
    const abierta = demorar(abrirMesa);
    const leida = demorar(leerOrden(1));
    await tocar(1);
    await entrar(1);
    await abierta();
    await leida();
    assert.equal(lineasEnPantalla(), 1);

    await tocar(2);
    assert.deepEqual(ordenes[1].productos, [1, 2]);
});
