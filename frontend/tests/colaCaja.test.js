// Las reglas de la cola del modo sin internet (#312) y su subida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    actualizarMapa,
    agregarProducto,
    armarLotes,
    cobrar,
    cuentaDe,
    descontar,
    fijarPersonas,
    imprimirZona,
    liberarMesa,
    mapaVacio,
    mesaOcupada,
    ordenDeMesa,
    prestarJuego,
    proyectar,
    quitar,
    quitarDescuento,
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

test('un juego sin tamaño no abre la mesa y dice por qué (#549)', () => {
    const foto = fotoBase({ juegos: [{ id: 6, nombre: 'Azul', tamano: null }] });
    assert.throws(
        () => prestarJuego(foto, [], { mesaId: 1, juegoId: 6, cantidad: 1 }, nuevoId),
        /"Azul" no tenía tamaño/
    );
});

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

test('lo ya empezado nombra el área del producto, no siempre cocina (#453)', () => {
    for (const [zona, area] of [
        ['COCINA', 'Cocina'],
        ['CAFETERIA', 'Cafetería']
    ]) {
        const empezada = lineaDeFoto({ cantidad_recibido: 0, Producto: { nombre: 'Algo', zona } });
        const foto = fotoBase({ ordenes: [ordenDeFoto({ productos: [empezada] })] });
        assert.throws(() => quitar(vista(foto), { mesaId: 2, linea: { tipo: 'producto', id: 1 } }), {
            message: `${area} ya lo empezó: no se puede quitar.`
        });
    }
});

// Una orden de la foto con 2 cafés de 12 Bs y lo que se pida
const conOrden = (cambios) => fotoBase({ ordenes: [ordenDeFoto(cambios)] });
const descuentoDeFoto = (datos) => ({
    id: 1,
    monto: '0.00',
    porcentaje: 0,
    comentario: 'Demora',
    contenedor_producto_id: null,
    contenedor_juego_id: null,
    es_canje: false,
    ...datos
});
const cuentaDeMesa = (foto, cola, mesaId = 2) => cuentaDe(ordenDeMesa(vista(foto, cola), mesaId));
const linea = { tipo: 'producto', id: 1 };

test('quitar con pagos: hasta lo pagado, y nunca unidades ya pagadas por ítems', () => {
    // Total 24. Con 12 pagados se puede quitar uno; con 12.01, el total quedaría por debajo de lo pagado
    assert.equal(quitar(vista(conOrden({ pagado: 12 })), { mesaId: 2, linea }).length, 1);
    assert.throws(() => quitar(vista(conOrden({ pagado: 12.01 })), { mesaId: 2, linea }), /ya se cobraron Bs 12.01/);
    const porItems = conOrden({ pagado: 12, productos: [lineaDeFoto({ cantidad_pagada: 1 })] });
    assert.equal(quitar(vista(porItems), { mesaId: 2, linea }).length, 1);
    assert.throws(() => quitar(vista(porItems), { mesaId: 2, linea, cantidad: 2 }), /cobraron 1 unidad/);
});

test('quitar con un descuento propio: solo si el descuento sigue entrando en el ítem', () => {
    const con = (datos) => conOrden({ descuentos: [descuentoDeFoto({ contenedor_producto_id: 1, ...datos })] });
    assert.equal(quitar(vista(con({ monto: '12.00' })), { mesaId: 2, linea }).length, 1);
    assert.throws(() => quitar(vista(con({ monto: '12.01' })), { mesaId: 2, linea }), /descuento propio/);
    assert.equal(quitar(vista(con({ porcentaje: 50 })), { mesaId: 2, linea }).length, 1);
    assert.throws(() => quitar(vista(con({ porcentaje: 50 })), { mesaId: 2, linea, cantidad: 2 }), /descuento propio/);
    // Con un descuento general no se quita el último ítem
    const general = conOrden({ descuentos: [descuentoDeFoto({ porcentaje: 10 })] });
    assert.throws(() => quitar(vista(general), { mesaId: 2, linea, cantidad: 2 }), /último producto o juego/);
});

test('las personas de la entrada siguen las reglas de los descuentos y los pagos', () => {
    const entrada = { id: 9, tipo: 'ENTRADA', cantidad: 3, precio_unitario: '10.00', cantidad_pagada: 1 };
    const con = (cambios) => conOrden({ modo_juegos: 'ENTRADA', productos: [], juegos: [entrada], ...cambios });
    const fijar = (foto, personas) => fijarPersonas(foto, vista(foto), { mesaId: 2, personas }, nuevoId);
    assert.equal(fijar(con({ pagado: 10 }), 1).length, 1);
    assert.throws(() => fijar(con({ pagado: 10 }), 0), /cobraron 1 unidad/);
    assert.throws(() => fijar(con({ pagado: 20.5 }), 2), /ya se cobraron/);
    const descontada = con({ descuentos: [descuentoDeFoto({ contenedor_juego_id: 9, monto: '15.00' })] });
    assert.equal(ordenDeMesa(vista(descontada), 2).descuentos[0].item.tipo, 'entrada');
    assert.throws(() => fijar(descontada, 4), /heredarían/);
    assert.equal(fijar(descontada, 2).length, 1);
    assert.throws(() => fijar(descontada, 1), /descuento propio/);
});

test('el total es el del servidor: 15 % de 18.50 deja 15.73', () => {
    const foto = conOrden({ productos: [lineaDeFoto({ cantidad: 1, precio_unitario: '18.50' })] });
    const cola = descontar(vista(foto), { mesaId: 2, tipo: 'P', valor: '15', motivo: ' Demora ' }, nuevoId);
    assert.deepEqual(cola[0].datos, { descuento: cola[0].datos.descuento, porcentaje: 15, motivo: 'Demora' });
    const cuenta = cuentaDeMesa(foto, cola);
    assert.equal(cuenta.total, 1573);
    assert.equal(cuenta.descuentos[0].descontado, 277);
    assert.equal(cuenta.descuentos[0].alcance, 'toda la cuenta');
    // Se quita y vuelve a 18.50; quitarlo dos veces no se puede
    cola.push(...quitarDescuento(vista(foto, cola), { mesaId: 2, descuento: cola[0].datos.descuento }));
    assert.equal(cuentaDeMesa(foto, cola).total, 1850);
    assert.throws(
        () => quitarDescuento(vista(foto, cola), { mesaId: 2, descuento: cola[0].datos.descuento }),
        /ya no está/
    );
});

test('un descuento de un ítem va primero y el general se calcula sobre lo que queda (D2)', () => {
    const foto = conOrden();
    const cola = [];
    cola.push(...descontar(vista(foto), { mesaId: 2, tipo: 'P', valor: 10, motivo: 'General' }, nuevoId));
    cola.push(
        ...descontar(vista(foto, cola), { mesaId: 2, tipo: 'M', valor: '4', motivo: 'Frío', item: linea }, nuevoId)
    );
    assert.deepEqual(cola[1].datos.item, linea);
    assert.equal(cola[1].datos.monto, 4);
    assert.equal(cuentaDeMesa(foto, cola).total, 1800); // (24 − 4) − 10 %
    assert.equal(cuentaDeMesa(foto, cola).descuentos[1].alcance, 'Café');
});

test('un descuento que el servidor rechazaría no entra a la cola', () => {
    const pedir = (foto, datos) =>
        descontar(vista(foto), { mesaId: 2, tipo: 'M', valor: 5, motivo: 'Demora', ...datos }, nuevoId);
    assert.throws(() => pedir(conOrden(), { motivo: ' ' }), /motivo/);
    assert.throws(() => pedir(conOrden(), { tipo: 'P', valor: 101 }), /1 a 100/);
    assert.throws(() => pedir(conOrden(), { valor: 1e9, confirmar: true }), /grande/);
    assert.throws(
        () => pedir(conOrden(), { valor: '24.01', item: linea }),
        /supera lo que le queda a ese producto o juego/
    );
    const pagadaPorItems = conOrden({ pagado: 12, productos: [lineaDeFoto({ cantidad_pagada: 1 })] });
    assert.throws(() => pedir(pagadaPorItems, { item: linea }), /cobraron 1 unidad/);
    assert.throws(() => pedir(conOrden({ productos: [], total: 0 })), /no tiene productos/);
    // Supera el total: pide confirmar. Con pagos no se puede ni confirmando
    assert.throws(() => pedir(conOrden(), { valor: 30 }), { porConfirmar: true });
    assert.equal(pedir(conOrden(), { valor: 30, confirmar: true }).length, 1);
    assert.throws(() => pedir(conOrden({ pagado: 20 }), { valor: 5, confirmar: true }), /ya se cobraron/);
    assert.equal(pedir(conOrden({ pagado: 20 }), { valor: 4 }).length, 1);
});

test('un canje de Dragomonedas no se quita sin internet, tampoco con una foto que no lo dice', () => {
    for (const es_canje of [true, undefined]) {
        const foto = conOrden({ descuentos: [descuentoDeFoto({ id: 7, monto: '5.00', es_canje })] });
        assert.throws(() => quitarDescuento(vista(foto), { mesaId: 2, descuento: 7 }), /Dragomonedas/);
    }
});

test('cobrar todo cierra la orden y libera la mesa; un monto la deja abierta con lo que falta', () => {
    const foto = conOrden();
    const pagar = (cola, monto, falta) =>
        cobrar(vista(foto, cola), { mesaId: 2, pagos: [{ tipo: 'EFECTIVO', monto }], falta }, nuevoId);
    const cola = pagar([], '10.00', 2400);
    assert.equal(cola[0].datos.cierra, false);
    assert.equal(cuentaDeMesa(foto, cola).falta, 1400);
    // Un doble clic llega con la cuenta de antes: no cobra otra vez
    assert.throws(() => pagar(cola, '10.00', 2400), /cambió/);
    assert.throws(() => pagar(cola, '14.01', 1400), /supera/);
    assert.throws(() => pagar(cola, '0', 1400), /monto válido/);
    // RN-07: con 0.50 menos queda cobrada; con 0.51 menos, no
    assert.equal(pagar(cola, '13.49', 1400)[0].datos.cierra, false);
    cola.push(...pagar(cola, '13.50', 1400));
    assert.equal(cola[1].datos.cierra, true);
    assert.equal(ordenDeMesa(vista(foto, cola), 2), null);
    assert.equal(mesaOcupada(foto.mesas[1], foto, vista(foto, cola)), false);
    // La mesa se puede volver a abrir en el mismo corte
    const ordenes = hacer(foto, cola, agregarProducto, { mesaId: 2, productoId: 10, cantidad: 1 });
    assert.notEqual(ordenDeMesa(ordenes, 2).ref, 40);
});

test('cerrar sin pago: solo con 0.50 Bs o menos por cobrar', () => {
    const cerrar = (foto, falta) => cobrar(vista(foto), { mesaId: 2, pagos: [], falta }, nuevoId);
    assert.throws(() => cerrar(conOrden(), 2400), /Falta cobrar Bs 24.00/);
    assert.throws(() => cerrar(conOrden({ pagado: 23.49 }), 51), /Falta cobrar/);
    const foto = conOrden({ pagado: 23.5 });
    const cola = cerrar(foto, 50);
    assert.equal(cola[0].tipo, 'CERRAR_SIN_PAGO');
    assert.equal(ordenDeMesa(vista(foto, cola), 2), null);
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
    assert.throws(() => liberarMesa(vista(conOrden()), { mesaId: 2 }), /vacía/);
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
    // Un descuento también: si quitarlo quedó en la cola, el servidor lo encuentra por su UUID
    const conDescuento = structuredClone(foto);
    conDescuento.ordenes[0].descuentos.push(descuentoDeFoto({ id: 5, monto: '2.00' }));
    const subido = { estado: 'APLICADA', tipo: 'DESCONTAR', orden: abrir.orden, ids: { 'uuid-descuento': 5 } };
    const mapaConDescuento = actualizarMapa(mapa, [subido], conDescuento);
    assert.equal(ordenDeMesa(vista(conDescuento, [], mapaConDescuento), 1).descuentos[0].ref, 'uuid-descuento');
    // Un mapa guardado antes de #316 no tiene descuentos
    const { descuentos: _, ...mapaViejo } = mapa;
    assert.equal(ordenDeMesa(vista(conDescuento, [], mapaViejo), 1).descuentos[0].ref, 5);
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
