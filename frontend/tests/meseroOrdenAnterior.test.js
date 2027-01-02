// Un pedido que quedó sin enviar en el celular es de una orden, no de la mesa (pedidos/mesero.js, #568): si la caja ya
// cobró y abrió otra orden ahí, no puede pasar a los clientes nuevos. El servidor de mentira tiene una sola mesa.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { crearMesero } from '../pedidos/mesero.js';
import { MAX_LINEAS } from '../pedidos/carrito.js';
import { Elemento } from './soporte/celular.js';

const MESA = { id: 2, numero: 2, nombre: 'Mesa 2', piso_id: 1 };
const PRODUCTOS = Array.from({ length: MAX_LINEAS + 1 }, (_, i) => ({
    id: i + 1,
    nombre: `Plato ${i + 1}`,
    precio: '10.00',
    zona: 'COCINA',
    estado: true,
    activado: true
}));

let orden; // la orden abierta de la mesa, o null
let pedidos; // lo que guardó el servidor: { orden, clave, productos }
let perderRespuesta; // el próximo pedido se guarda o no, pero el celular no se entera
let avisos;
let raiz;
let actual;
let mesero;

const abrirOrden = (id) => (orden = { id, createdAt: '2027-01-02T20:00:00Z', Mesa: MESA });

async function pedirApi(ruta, { datos } = {}) {
    if (ruta === '/comandas') return { dia_abierto: true, comandas: [] };
    if (ruta.startsWith('/pisos')) return [{ id: 1, nombre: 'Planta baja' }];
    if (ruta.startsWith('/mesas')) return [MESA];
    if (ruta === '/productos') return PRODUCTOS;
    if (ruta === '/ordenes') return { orden: abrirOrden(99) };
    if (ruta.startsWith('/ordenes?')) return orden ? [orden] : [];
    if (ruta.startsWith('/ordenes-productos?')) return [];
    if (ruta.endsWith('/cuenta')) return { estado: 'ABIERTA', productos: [], juegos: [], total: 0, descuentos: [] };
    const [, id] = ruta.match(/^\/ordenes\/(\d+)\/pedidos$/);
    if (perderRespuesta) {
        perderRespuesta = false;
        throw Object.assign(new Error('Sin conexión'), { sinConexion: true });
    }
    pedidos.push({ orden: Number(id), productos: datos.lineas.map((linea) => linea.producto_id) });
    return { repetido: false };
}

// Lo que hace la app cada 6 segundos, y al cambiar de pantalla
async function consultar() {
    await mesero.consultar(
        actual,
        (ruta) => pedirApi(ruta),
        () => true
    );
    mesero.dibujar(actual);
}

async function tocar(accion, datos = {}) {
    const boton = new Elemento();
    Object.assign(boton.dataset, { accion }, datos);
    await raiz.emitir('click', { target: { closest: () => boton } });
    await new Promise((resolve) => setImmediate(resolve));
    await consultar();
}

const entrarALaMesa = async () => {
    await tocar('mesas');
    await tocar('mesa', { id: '2', estado: orden ? 'ocupada' : 'libre' });
};
const agregar = async (id) => {
    await tocar('pedido');
    await tocar('sumar', { id: String(id) });
};
const enviar = async () => {
    await tocar('revisar');
    await tocar('enviar');
};

beforeEach(async () => {
    const datos = new Map();
    raiz = new Elemento();
    actual = { token: 't', abierto: true };
    pedidos = [];
    avisos = [];
    perderRespuesta = false;
    mesero = crearMesero({
        raiz,
        pestanas: new Elemento(),
        dialogo: new Elemento(),
        hoja: new Elemento(),
        almacen: {
            getItem: (clave) => datos.get(clave) ?? null,
            setItem: (clave, valor) => datos.set(clave, valor),
            removeItem: (clave) => datos.delete(clave)
        },
        sesion: () => actual,
        pausar() {},
        reanudar() {},
        redibujar: () => mesero.dibujar(actual),
        avisar: (texto) => avisos.push(texto),
        avisarListos() {},
        manejarError: (error) => assert.fail(error),
        pedirApi,
        avisosCelular: () => '',
        hayVersion: () => false
    });
    mesero.iniciar(actual);
    abrirOrden(10);
    await entrarALaMesa();
});

test('lo que quedó sin enviar no entra en la cuenta de los clientes siguientes', async () => {
    await agregar(1);
    await tocar('mesas');
    abrirOrden(11);
    await entrarALaMesa();

    assert.deepEqual(avisos, ['Mesa 2: se borró 1 unidad sin enviar, que era de la cuenta anterior.']);
    assert.doesNotMatch(raiz.innerHTML, /sin enviar en esta mesa/);

    await agregar(2);
    await enviar();
    assert.deepEqual(pedidos, [{ orden: 11, productos: [2] }]);
});

test('pasa lo mismo si la orden cambia mientras se mira la mesa', async () => {
    await agregar(1);
    await tocar('orden');
    assert.match(raiz.innerHTML, /Tienes 1 unidad sin enviar en esta mesa/);
    abrirOrden(11);
    await consultar();

    assert.equal(avisos.length, 1);
    assert.doesNotMatch(raiz.innerHTML, /sin enviar en esta mesa/);
});

test('un envío sin respuesta de la cuenta anterior no se reenvía: se pide revisar si llegó', async () => {
    await agregar(1);
    perderRespuesta = true;
    await enviar();
    await tocar('atras-revisar');
    abrirOrden(11);
    await consultar();

    assert.deepEqual(avisos, [
        'Mesa 2: no sabemos si llegó el último pedido de la cuenta anterior (1 unidad). Revísalo en la caja: no se volvió a enviar.'
    ]);
    await tocar('pedido');
    assert.equal(actual.mesero.pantalla, 'pedido');
    assert.deepEqual(pedidos, []);
});

test('también se avisa si este celular es el que abre la mesa otra vez', async () => {
    await agregar(1);
    orden = null;
    await entrarALaMesa();

    assert.equal(orden.id, 99);
    assert.deepEqual(avisos, ['Mesa 2: se borró 1 unidad sin enviar, que era de la cuenta anterior.']);
    assert.deepEqual(actual.mesero.carrito.lineas, []);
});

test('con la misma orden, lo que falta enviar y el reintento siguen ahí', async () => {
    await agregar(1);
    await entrarALaMesa();
    assert.match(raiz.innerHTML, /Tienes 1 unidad sin enviar en esta mesa/);

    await tocar('pedido');
    perderRespuesta = true;
    await enviar();
    await entrarALaMesa();
    await tocar('pedido');
    assert.equal(actual.mesero.pantalla, 'revisar');
    await tocar('enviar');
    assert.deepEqual(pedidos, [{ orden: 10, productos: [1] }]);
    assert.deepEqual(avisos, ['Pedido enviado.']);
});

test('al llegar al máximo de líneas se dice, en lugar de no hacer nada', async () => {
    await tocar('pedido');
    for (const { id } of PRODUCTOS.slice(0, MAX_LINEAS)) await tocar('sumar', { id: String(id) });
    assert.deepEqual(avisos, []);

    await tocar('sumar', { id: String(MAX_LINEAS + 1) });
    assert.deepEqual(avisos, ['El pedido llegó al máximo de 30 líneas. Envíalo y agrega lo demás en otro.']);
    // Sumar a una línea que ya está sigue funcionando
    await tocar('sumar', { id: '1' });
    assert.equal(avisos.length, 1);
    assert.equal(actual.mesero.carrito.lineas[0].cantidad, 2);
});
