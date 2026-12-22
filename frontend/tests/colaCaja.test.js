// Las reglas de la cola del modo sin internet (#312) y su subida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    actualizarMapa,
    agregarProducto,
    armarLotes,
    fijarPersonas,
    imprimirZona,
    liberarMesa,
    mapaVacio,
    mesaOcupada,
    ordenDeMesa,
    prestarJuego,
    proyectar,
    quitar,
    subirCola
} from '../js/colaCaja.js';

const lineaDeFoto = (datos) => ({
    id: 1,
    producto_id: 10,
    cantidad: 2,
    precio_unitario: '12.00',
    comentario: null,
    cantidad_recibido: 2,
    cantidad_impresa: 0,
    Producto: { nombre: 'Café', zona: 'CAFETERIA' },
    ...datos
});

const fotoBase = (cambios = {}) => ({
    productos: [
        { id: 10, nombre: 'Café', zona: 'CAFETERIA', precio: '12.00', estado: true },
        { id: 11, nombre: 'Papas', zona: 'COCINA', precio: '20.00', estado: true },
        { id: 12, nombre: 'Agotado', zona: 'COCINA', precio: '5.00', estado: false }
    ],
    juegos: [{ id: 5, nombre: 'Catan', tamano: { precio: '8.00' } }],
    mesas: [
        { id: 1, nombre: 'Mesa 1', estado: 0 },
        { id: 2, nombre: 'Mesa 2', estado: 1 }
    ],
    ordenes: [],
    configuracion: { modo_cobro_juegos: 'TAMANO', precio_entrada: '10.00' },
    ...cambios
});

const ordenDeFoto = (cambios = {}) => ({
    id: 40,
    mesa_id: 2,
    modo_juegos: 'TAMANO',
    productos: [lineaDeFoto()],
    juegos: [],
    descuentos: [],
    total: 24,
    pagado: 0,
    ...cambios
});

let contador = 0;
const nuevoId = () => `uuid-${++contador}`;
const vista = (foto, cola = [], mapa) => proyectar(foto, cola, mapa);

// Aplica una acción sobre la cola, como hace la pantalla
function hacer(foto, cola, accion, datos, mapa) {
    cola.push(...accion(foto, vista(foto, cola, mapa), datos, nuevoId));
    return vista(foto, cola, mapa);
}

test('en una mesa libre abre la orden con el modo de la foto y guarda el precio de la foto', () => {
    const foto = fotoBase();
    const cola = [];
    const ordenes = hacer(foto, cola, agregarProducto, {
        mesaId: 1,
        productoId: 11,
        cantidad: '2',
        comentario: ' sal '
    });
    assert.deepEqual(
        cola.map((op) => op.tipo),
        ['ABRIR_ORDEN', 'PEDIR']
    );
    assert.deepEqual(cola[0].datos, { mesa_id: 1, modo_juegos: 'TAMANO' });
    assert.equal(cola[1].datos.lineas[0].precio, 20);
    assert.equal(cola[1].datos.lineas[0].comentario, 'sal');
    assert.equal(ordenes[0].lineas[0].cantidad, 2);
    assert.equal(mesaOcupada(foto.mesas[0], foto, ordenes), true);

    hacer(foto, cola, prestarJuego, { mesaId: 1, juegoId: 5, cantidad: 1 });
    assert.equal(cola.length, 3, 'la segunda acción no vuelve a abrir la orden');
    assert.equal(cola[2].orden, cola[0].orden);
});

test('rechaza lo que el servidor no aceptaría', () => {
    const foto = fotoBase();
    const pedir = (datos) => agregarProducto(foto, [], { mesaId: 1, productoId: 11, cantidad: 1, ...datos }, nuevoId);
    assert.throws(() => pedir({ cantidad: 0 }), /1 a 50/);
    assert.throws(() => pedir({ cantidad: 51 }), /1 a 50/);
    assert.throws(() => pedir({ productoId: 12 }), /disponible/);
    assert.throws(() => pedir({ comentario: 'x'.repeat(256) }), /255/);
    // Ocupada en la foto sin una orden a la vista
    assert.throws(() => pedir({ mesaId: 2 }), /ocupada/);
});

test('con entrada por persona no se prestan juegos y las personas quedan en la orden', () => {
    const foto = fotoBase({ configuracion: { modo_cobro_juegos: 'ENTRADA', precio_entrada: '10.00' } });
    const cola = [];
    assert.throws(() => prestarJuego(foto, [], { mesaId: 1, juegoId: 5, cantidad: 1 }, nuevoId), /entrada/);
    const ordenes = hacer(foto, cola, fijarPersonas, { mesaId: 1, personas: 3 });
    assert.deepEqual(cola[0].datos, { mesa_id: 1, modo_juegos: 'ENTRADA', precio_entrada: 10 });
    assert.equal(ordenes[0].personas, 3);
});

test('de una línea del servidor solo se quita lo que cocina no empezó', () => {
    const foto = fotoBase({
        ordenes: [ordenDeFoto({ productos: [lineaDeFoto({ cantidad: 3, cantidad_recibido: 1 })] })]
    });
    const linea = { tipo: 'producto', id: 1 };
    const cola = quitar(vista(foto), { mesaId: 2, linea });
    assert.deepEqual(cola[0], { tipo: 'QUITAR', orden: 40, datos: { linea, cantidad: 1 } });
    assert.throws(() => quitar(vista(foto, cola), { mesaId: 2, linea }), /empezó/);
});

test('con pagos o con descuento propio no se quita sin internet', () => {
    const linea = { tipo: 'producto', id: 1 };
    const pagada = fotoBase({ ordenes: [ordenDeFoto({ pagado: 10 })] });
    assert.throws(() => quitar(vista(pagada), { mesaId: 2, linea }), /pagos/);
    const descontada = fotoBase({ ordenes: [ordenDeFoto({ descuentos: [{ contenedor_producto_id: 1 }] })] });
    assert.throws(() => quitar(vista(descontada), { mesaId: 2, linea }), /descuento/);
});

test('imprime por zona lo que falta y no lo repite', () => {
    const foto = fotoBase();
    const cola = [];
    hacer(foto, cola, agregarProducto, { mesaId: 1, productoId: 11, cantidad: 2 });
    hacer(foto, cola, agregarProducto, { mesaId: 1, productoId: 10, cantidad: 1 });
    cola.push(...imprimirZona(vista(foto, cola), { mesaId: 1, zona: 'COCINA' }));
    assert.equal(cola.at(-1).datos.lineas.length, 1);
    assert.equal(cola.at(-1).datos.lineas[0].cantidad, 2);
    assert.throws(() => imprimirZona(vista(foto, cola), { mesaId: 1, zona: 'COCINA' }), /No falta/);
    assert.equal(imprimirZona(vista(foto, cola), { mesaId: 1, zona: 'CAFETERIA' })[0].datos.lineas.length, 1);
});

test('solo se libera una orden vacía, y la mesa queda libre aunque la foto la tenga en uso', () => {
    const foto = fotoBase({ ordenes: [ordenDeFoto({ productos: [], total: 0 })] });
    const cola = liberarMesa(vista(foto), { mesaId: 2 });
    assert.equal(mesaOcupada(foto.mesas[1], foto, vista(foto, cola)), false);
    const conItems = fotoBase({ ordenes: [ordenDeFoto()] });
    assert.throws(() => liberarMesa(vista(conItems), { mesaId: 2 }), /vacía/);
});

test('después de subir, la orden y la línea creadas sin internet se siguen nombrando por su UUID', () => {
    const cola = [];
    hacer(fotoBase(), cola, agregarProducto, { mesaId: 1, productoId: 10, cantidad: 2 });
    const [abrir, pedir] = cola;
    const uuidLinea = pedir.datos.lineas[0].uuid;
    // La foto nueva trae la orden con sus ids del servidor y la línea como entregada
    const foto = fotoBase({
        ordenes: [ordenDeFoto({ id: 77, mesa_id: 1, productos: [lineaDeFoto({ id: 9, cantidad_recibido: 0 })] })]
    });
    const mapa = actualizarMapa(
        mapaVacio(),
        [
            { estado: 'APLICADA', tipo: 'ABRIR_ORDEN', orden: abrir.orden, orden_id: 77 },
            { estado: 'APLICADA', tipo: 'PEDIR', orden: abrir.orden, ids: { [uuidLinea]: 9 } }
        ],
        foto
    );
    const orden = ordenDeMesa(vista(foto, [], mapa), 1);
    assert.equal(orden.ref, abrir.orden);
    assert.deepEqual(orden.lineas[0].ref, { tipo: 'producto', uuid: uuidLinea });
    assert.equal(orden.lineas[0].quitables, 2);
    // Cuando la orden ya no está en la foto, se olvida
    assert.deepEqual(actualizarMapa(mapa, [], fotoBase()), mapaVacio());
});

const operacion = (n, cambios) => ({
    n,
    clave: `op-${n}`,
    tipo: 'PEDIR',
    orden: 'o',
    datos: {},
    ocurrio_en: 'a',
    jornada_id: 1,
    foto_en: 'f',
    sesion: 's',
    ...cambios
});

test('los lotes llevan hasta 100 operaciones y se separan por sesión y jornada', () => {
    const cola = Array.from({ length: 101 }, (_, i) => operacion(i));
    cola.push(operacion(200, { sesion: 'otra' }), operacion(201, { sesion: 'otra', jornada_id: 2 }));
    const lotes = armarLotes(cola, nuevoId);
    assert.deepEqual(
        lotes.map((l) => l.operaciones.length),
        [100, 1, 1, 1]
    );
    assert.deepEqual(Object.keys(lotes[0].operaciones[0]), ['clave', 'tipo', 'orden', 'datos', 'ocurrio_en']);
});

test('sin respuesta o con un 500 no se confirma nada; con un 4xx, solo los lotes anteriores', async () => {
    const cola = [operacion(1), operacion(2, { sesion: 'otra' })];
    const aplicar = { ok: true, status: 200, cuerpo: { operaciones: [{ clave: 'op-1', estado: 'APLICADA' }] } };
    const respuestas =
        (...lista) =>
        async () => {
            const r = lista.shift();
            if (r instanceof Error) throw r;
            return r;
        };
    await assert.rejects(subirCola(cola, respuestas(aplicar, new TypeError('sin red')), nuevoId), /sin red/);
    await assert.rejects(subirCola(cola, respuestas(aplicar, { ok: false, status: 500 }), nuevoId));
    const rechazo = { ok: false, status: 400, cuerpo: { message: 'Lote inválido' } };
    const subida = await subirCola(cola, respuestas(aplicar, rechazo), nuevoId);
    assert.deepEqual(subida.claves, ['op-1']);
    assert.equal(subida.error, 'Lote inválido');
});
