'use strict';

// Lo que se agrega a una orden (#563): la cantidad es un entero de 1 a 50 y el producto o el juego tiene que estar
// activo en el catálogo. Antes `cantidad: -3` bajaba una línea por debajo de lo ya cobrado, "2abc" sumaba 2 y un
// producto desactivado se agregaba igual.
const crypto = require('crypto');
const { comoRol } = require('../soporte/api');
const { juegoConPrecio, mesaLibre } = require('../soporte/datos');
const { ContenedorJuego, ContenedorProducto, Mesa, Orden, Producto } = require('../../src/models');

let cajero;
let te;
let ajedrez;
let teDesactivado;
let juegoDesactivado;

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    te = await Producto.create({ nombre: 'Té de prueba', zona: 'CAFETERIA', precio: 10 });
    ajedrez = await juegoConPrecio('Ajedrez de prueba', 15);
    teDesactivado = await Producto.create({
        nombre: 'Té que ya no se vende',
        zona: 'CAFETERIA',
        precio: 10,
        activado: false
    });
    juegoDesactivado = await juegoConPrecio('Juego que ya no se presta', 15, { activado: false });
});

async function abrirOrden() {
    const res = await cajero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    expect(res.status).toBe(201);
    return res.body.orden.id;
}

const pedir = (orden_id, cantidad, datos = {}) =>
    cajero.post('/ordenes-productos').send({ orden_id, producto_id: te.id, cantidad, ...datos });
const prestar = (orden_id, cantidad, datos = {}) =>
    cajero.post('/ordenes-juegos').send({ orden_id, juego_id: ajedrez.id, cantidad, ...datos });
const totalDe = async (ordenId) => Number((await Orden.findByPk(ordenId)).total);

const CANTIDADES_INVALIDAS = [
    ['negativa', -3],
    ['cero', 0],
    ['con decimales', 1.5],
    ['en texto', '2'],
    ['un texto que empieza con número', '2abc'],
    ['51, una más que el máximo', 51],
    ['más grande que un entero de la base', 3000000000]
];

describe('Cantidad de un producto', () => {
    test('una resta no baja una línea que ya se cobró en parte: 400 y todo queda igual', async () => {
        const orden = await abrirOrden();
        const linea = (await pedir(orden, 5).expect(201)).body;
        await cajero
            .post(`/ordenes/${orden}/cobros`)
            .send({ productos: [{ id: linea.id, cantidad: 4 }], pagos: [{ tipo: 'EFECTIVO', monto: 40 }] })
            .expect(201);

        const res = await pedir(orden, -3);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('La cantidad tiene que ser un número entero de 1 a 50.');
        expect(await ContenedorProducto.findByPk(linea.id)).toMatchObject({ cantidad: 5, cantidad_recibido: 5 });
        expect(await totalDe(orden)).toBe(50);
    });

    test.each(CANTIDADES_INVALIDAS)('%s: 400 y la línea no cambia', async (_, cantidad) => {
        const orden = await abrirOrden();
        await pedir(orden, 2).expect(201);
        expect((await pedir(orden, cantidad)).status).toBe(400);
        const lineas = await ContenedorProducto.findAll({ where: { orden_id: orden } });
        expect(lineas.map((l) => l.cantidad)).toEqual([2]);
        expect(await totalDe(orden)).toBe(20);
    });

    test('50 sí, y se puede volver a agregar a la misma línea: el límite es por vez', async () => {
        const orden = await abrirOrden();
        await pedir(orden, 50).expect(201);
        expect((await pedir(orden, 1).expect(201)).body.cantidad).toBe(51);
    });
});

describe('Cantidad y comentario de un juego', () => {
    test.each(CANTIDADES_INVALIDAS)('%s: 400 y no se presta', async (_, cantidad) => {
        const orden = await abrirOrden();
        expect((await prestar(orden, cantidad)).status).toBe(400);
        expect(await ContenedorJuego.count({ where: { orden_id: orden } })).toBe(0);
    });

    test('el comentario sigue la regla de los productos: hasta 255 caracteres, sin espacios a los lados', async () => {
        const orden = await abrirOrden();
        expect((await prestar(orden, 1, { comentario: 'x'.repeat(256) })).status).toBe(400);
        expect((await prestar(orden, 1, { comentario: 5 })).status).toBe(400);
        expect((await prestar(orden, 1, { comentario: '  Falta un dado ' }).expect(201)).body.comentario).toBe(
            'Falta un dado'
        );
        expect((await prestar(orden, 1, { comentario: '' }).expect(201)).body.comentario).toBeNull();
    });
});

describe('Desactivado en el catálogo', () => {
    test('un producto: 409 y no se agrega', async () => {
        const orden = await abrirOrden();
        const res = await pedir(orden, 1, { producto_id: teDesactivado.id });
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/desactivado/);
        expect(await ContenedorProducto.count({ where: { orden_id: orden } })).toBe(0);
    });

    test('un producto que se desactiva con la orden abierta: se puede bajar, pero no subir', async () => {
        const orden = await abrirOrden();
        const cafe = await Producto.create({ nombre: 'Café que se retira', zona: 'CAFETERIA', precio: 10 });
        const linea = (await pedir(orden, 3, { producto_id: cafe.id }).expect(201)).body;
        await cafe.update({ activado: false });
        expect((await cajero.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 4 })).status).toBe(409);
        await cajero.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 2 }).expect(200);
        expect(await totalDe(orden)).toBe(20);
    });

    test('un juego: 409 con su nombre y no se presta', async () => {
        const orden = await abrirOrden();
        const res = await prestar(orden, 1, { juego_id: juegoDesactivado.id });
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/"Juego que ya no se presta" está desactivado/);
        expect(await ContenedorJuego.count({ where: { orden_id: orden } })).toBe(0);
    });

    test('en un pedido de la app del mesero: 409 PRODUCTO_DESACTIVADO con la línea, y no se guarda ninguna', async () => {
        const orden = await abrirOrden();
        const res = await cajero.post(`/ordenes/${orden}/pedidos`).send({
            clave: crypto.randomUUID(),
            lineas: [
                { producto_id: te.id, cantidad: 1 },
                { producto_id: teDesactivado.id, cantidad: 1 }
            ]
        });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'PRODUCTO_DESACTIVADO', linea: 1 });
        expect(await ContenedorProducto.count({ where: { orden_id: orden } })).toBe(0);
    });
});

describe('Primer ítem al abrir la mesa', () => {
    test.each([
        ['51 productos', 400, () => ({ producto_id: te.id, cantidad: 51 })],
        ['51 juegos', 400, () => ({ juego_id: ajedrez.id, cantidad: 51 })],
        ['un producto desactivado', 409, () => ({ producto_id: teDesactivado.id, cantidad: 1 })],
        ['un juego desactivado', 409, () => ({ juego_id: juegoDesactivado.id, cantidad: 1 })]
    ])('con %s responde %i y la mesa sigue libre', async (_, status, item) => {
        const mesa = await mesaLibre();
        expect((await cajero.post('/ordenes').send({ mesa_id: mesa.id, primer_item: item() })).status).toBe(status);
        expect(await Orden.count({ where: { mesa_id: mesa.id }, paranoid: false })).toBe(0);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
    });
});

describe('Nota de la orden', () => {
    test('hasta 1000 caracteres; más larga o que no es texto: 400 y queda la anterior', async () => {
        const orden = await abrirOrden();
        const nota = 'x'.repeat(1000);
        await cajero.put(`/ordenes/${orden}`).send({ notas: nota }).expect(200);
        expect((await cajero.put(`/ordenes/${orden}`).send({ notas: `${nota}x` })).status).toBe(400);
        expect((await cajero.put(`/ordenes/${orden}`).send({ notas: 5 })).status).toBe(400);
        expect((await Orden.findByPk(orden)).notas).toBe(nota);
        await cajero.put(`/ordenes/${orden}`).send({ notas: '' }).expect(200);
    });
});
