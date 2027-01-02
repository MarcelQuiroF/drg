'use strict';

// Abrir una orden con lo primero que se pide (#549): POST /ordenes con `primer_item` guarda la orden y el ítem, o
// nada. Antes la caja los mandaba en dos peticiones y, si el ítem se rechazaba, la mesa quedaba abierta con una
// orden vacía y la reserva, en LLEGO.
const crypto = require('crypto');
const { comoRol } = require('../soporte/api');
const { repetirCarrera } = require('../soporte/carreras');
const { juego, producto, mesaLibre } = require('../soporte/datos');
const { Cliente, ContenedorJuego, ContenedorProducto, Juego, Mesa, Orden, Reserva } = require('../../src/models');

let admin;
let cajero;
let catan;
let sinTamano;
let cafe;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    catan = await juego('Catan'); // Grande: 25 Bs
    cafe = await producto('Cappuccino'); // 18 Bs
    sinTamano = await Juego.create({
        nombre: 'Juego sin tamaño',
        tamano_id: null,
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 30
    });
});

const unJuego = (j) => ({ juego_id: j.id, cantidad: 1, comentario: '' });
const unProducto = (p) => ({ producto_id: p.id, cantidad: 1, comentario: '' });
const abrir = (mesa, primer_item, datos = {}) =>
    cajero.post('/ordenes').send({ mesa_id: mesa.id, primer_item, ...datos });
const ordenesDeLaMesa = (mesa) => Orden.count({ where: { mesa_id: mesa.id }, paranoid: false });

async function esperarMesaLibre(mesa) {
    expect(await ordenesDeLaMesa(mesa)).toBe(0);
    expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
}

describe('La orden y su primer ítem se guardan juntos', () => {
    test('con un juego: queda prestado al precio de su tamaño y la orden trae el total', async () => {
        const res = await abrir(await mesaLibre(), unJuego(catan));
        expect(res.status).toBe(201);
        expect(Number(res.body.orden.total)).toBe(25);
        const lineas = await ContenedorJuego.findAll({ where: { orden_id: res.body.orden.id } });
        expect(lineas).toHaveLength(1);
        expect(lineas[0]).toMatchObject({ juego_id: catan.id, cantidad: 1, precio_unitario: '25.00' });
    });

    test('con un producto: cocina o cafetería lo recibe como cualquier otro', async () => {
        const res = await abrir(await mesaLibre(), { ...unProducto(cafe), cantidad: 2, comentario: 'Sin azúcar' });
        expect(res.status).toBe(201);
        expect(Number(res.body.orden.total)).toBe(36);
        const [linea] = await ContenedorProducto.findAll({ where: { orden_id: res.body.orden.id } });
        expect(linea).toMatchObject({ cantidad: 2, cantidad_recibido: 2, comentario: 'Sin azúcar' });
    });

    test('sin primer_item abre la orden vacía, como la app del mesero', async () => {
        const mesa = await mesaLibre();
        const res = await cajero.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(201);
        expect(Number(res.body.orden.total)).toBe(0);
    });
});

describe('Si el primer ítem se rechaza, la mesa sigue libre', () => {
    test('juego sin tamaño: 409 JUEGO_SIN_TAMANO, con el nombre y quién lo asigna', async () => {
        const mesa = await mesaLibre();
        const res = await abrir(mesa, unJuego(sinTamano), { clave: crypto.randomUUID() });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('JUEGO_SIN_TAMANO');
        expect(res.body.message).toMatch(/"Juego sin tamaño" todavía no tiene tamaño.*administrador/);
        await esperarMesaLibre(mesa);
    });

    test('producto agotado: 409; producto que no existe: 404', async () => {
        const mesa = await mesaLibre();
        await cafe.update({ estado: false });
        const agotado = await abrir(mesa, unProducto(cafe));
        await cafe.update({ estado: true });
        expect(agotado.status).toBe(409);
        expect(agotado.body.message).toMatch(/agotado/);
        expect((await abrir(mesa, unProducto({ id: 999999 }))).status).toBe(404);
        await esperarMesaLibre(mesa);
    });

    test('la reserva confirmada sigue pendiente', async () => {
        const mesa = await mesaLibre();
        const cliente = await Cliente.findOne({ rejectOnEmpty: true });
        const reserva = await Reserva.create({
            mesa_id: mesa.id,
            cliente_id: cliente.id,
            hora: new Date(Date.now() + 5 * 60_000),
            cantidad_personas: 2,
            estado: 'PENDIENTE'
        });
        const conReserva = { reserva_id: reserva.id };
        expect((await abrir(mesa, unJuego(sinTamano), conReserva)).status).toBe(409);
        expect((await reserva.reload()).estado).toBe('PENDIENTE');

        expect((await abrir(mesa, unJuego(catan), conReserva)).status).toBe(201);
        expect((await reserva.reload()).estado).toBe('LLEGO');
    });

    test('después del rechazo, la misma clave abre la mesa con otro juego', async () => {
        const mesa = await mesaLibre();
        const clave = crypto.randomUUID();
        expect((await abrir(mesa, unJuego(sinTamano), { clave })).status).toBe(409);
        expect((await abrir(mesa, unJuego(catan), { clave })).status).toBe(201);
    });

    test.each([
        ['vacío', {}],
        ['con dos cosas', { juego_id: 1, producto_id: 1, cantidad: 1 }],
        ['sin cantidad', { juego_id: 1 }],
        ['con cantidad negativa', { producto_id: 1, cantidad: -1 }],
        ['con un id que no es número', { producto_id: 'x', cantidad: 1 }],
        ['con cero personas', { personas: 0 }]
    ])('un primer ítem %s: 400', async (_, item) => {
        const mesa = await mesaLibre();
        expect((await abrir(mesa, item)).status).toBe(400);
        await esperarMesaLibre(mesa);
    });
});

describe('Reintentos con clave', () => {
    test('la misma clave y el mismo ítem: la misma orden, sin agregarlo otra vez', async () => {
        const mesa = await mesaLibre();
        const clave = crypto.randomUUID();
        const primera = await abrir(mesa, unJuego(catan), { clave });
        const reintento = await abrir(mesa, unJuego(catan), { clave });
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ repetido: true, orden: { id: primera.body.orden.id, total: '25.00' } });
        expect(await ContenedorJuego.count({ where: { orden_id: primera.body.orden.id } })).toBe(1);
    });

    test('la misma clave con otro ítem: 409 CLAVE_USADA, para que la caja sepa que ese no se agregó', async () => {
        const mesa = await mesaLibre();
        const clave = crypto.randomUUID();
        expect((await abrir(mesa, unJuego(catan), { clave })).status).toBe(201);
        const res = await abrir(mesa, unProducto(cafe), { clave });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CLAVE_USADA');
        expect(await ordenesDeLaMesa(mesa)).toBe(1);
    });

    test('carrera: el mismo pedido dos veces a la vez agrega un solo juego', async () => {
        const mesas = [];
        const estados = await repetirCarrera(5, () => {
            const mesa = mesaLibre();
            const clave = crypto.randomUUID();
            const pedido = async () => abrir(await mesa, unJuego(catan), { clave });
            mesas.push(mesa);
            return [pedido(), pedido()];
        });
        expect(estados).toEqual(Array(5).fill([200, 201]));
        for (const mesa of mesas) {
            const ordenes = await Orden.findAll({ where: { mesa_id: (await mesa).id } });
            expect(ordenes.map((o) => o.total)).toEqual(['25.00']);
        }
    });
});

describe('Entrada por persona', () => {
    const configurar = (modo) =>
        admin.put('/configuracion/cobro').send({ modo_cobro_juegos: modo, precio_entrada: 10 });
    afterEach(() => configurar('TAMANO'));

    test('abre la orden con las personas cargadas', async () => {
        expect((await configurar('ENTRADA')).status).toBe(200);
        const res = await abrir(await mesaLibre(), { personas: 4 });
        expect(res.status).toBe(201);
        expect(res.body.orden).toMatchObject({ modo_juegos: 'ENTRADA', total: '40.00' });
    });

    test('si el local ya cobra por juego, se rechaza y la mesa sigue libre', async () => {
        expect((await configurar('TAMANO')).status).toBe(200);
        const mesa = await mesaLibre();
        const res = await abrir(mesa, { personas: 4 });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_POR_TAMANO');
        await esperarMesaLibre(mesa);
    });
});
