'use strict';

// Quitar ítems y borrar órdenes (#44, caso P8 del análisis). Decisión de Marcelo (08/12/2026):
// quitar el último ítem deja la orden abierta y vacía; borrar una orden es quitar todos sus ítems
// con las mismas reglas que quitar cada uno (nada cobrado, nada empezado en cocina).
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { producto, juego, mesaLibre } = require('../soporte/datos');
const {
    ContenedorProducto,
    ContenedorJuego,
    Descuento,
    OrdenDescuento,
    Mesa,
    Orden,
    sequelize
} = require('../../src/models');

let mesero;
// Quien prepara cada zona (#200: el mesero ya no prepara, comandas.preparar)
let cocina;
let cafeteria;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cocina = await comoRol('COCINA');
    cafeteria = await comoRol('CAFETERIA');
});

async function abrirOrden() {
    const res = await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

async function agregarProducto(orden, nombre, cantidad = 1) {
    const p = await producto(nombre);
    const res = await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: p.id, cantidad });
    expect(res.status).toBe(201);
    return res.body;
}

async function agregarJuego(orden, nombre) {
    const j = await juego(nombre);
    const res = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: j.id, cantidad: 1 });
    expect(res.status).toBe(201);
    return res.body;
}

async function descontar(orden, datos) {
    const res = await mesero.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'Prueba #44', ...datos });
    expect(res.status).toBe(200);
    return res.body.descuento;
}

// Lo que cuelga de la orden, incluido lo borrado (borrado lógico)
async function todoDe(ordenId) {
    const opciones = { where: { orden_id: ordenId }, paranoid: false };
    const vinculos = await OrdenDescuento.findAll(opciones);
    return {
        productos: await ContenedorProducto.findAll(opciones),
        juegos: await ContenedorJuego.findAll(opciones),
        vinculos,
        descuentos: await Descuento.findAll({
            where: { id: vinculos.map((v) => v.descuento_id) },
            paranoid: false
        })
    };
}

const vivos = (filas) => filas.filter((f) => f.deletedAt === null);

test.each([
    ['PUT', 'productos', agregarProducto, ContenedorProducto],
    ['DELETE', 'productos', agregarProducto, ContenedorProducto],
    ['DELETE', 'juegos', agregarJuego, ContenedorJuego]
])('%s /ordenes-%s/:id con el día cerrado devuelve 409 sin cambios (#299)', async (metodo, tipo, agregar, modelo) => {
    const orden = await abrirOrden();
    const item = await agregar(orden, tipo === 'productos' ? 'Cappuccino' : 'Catan', 2);
    const antes = await modelo.findByPk(item.id, { raw: true });
    const total = (await Orden.findByPk(orden.id)).total;
    const ruta = `/ordenes-${tipo}/${item.id}`;
    const [jornadas] = await sequelize.query(
        'UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL RETURNING id'
    );
    try {
        const res = metodo === 'PUT' ? await mesero.put(ruta).send({ cantidad: 1 }) : await mesero.delete(ruta);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('DIA_CERRADO');
        expect(await modelo.findByPk(item.id, { raw: true })).toEqual(antes);
        expect((await Orden.findByPk(orden.id)).total).toBe(total);
    } finally {
        await sequelize.query('UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL WHERE id = ?', {
            replacements: [jornadas[0].id]
        });
    }
});

describe('P8 · quitar el último ítem (#44)', () => {
    test('quitar el último producto deja la orden abierta, vacía y con la mesa ocupada', async () => {
        const orden = await abrirOrden();
        const item = await agregarProducto(orden, 'Cappuccino');
        expect((await mesero.delete(`/ordenes-productos/${item.id}`)).status).toBe(200);

        const sigue = await Orden.findByPk(orden.id);
        expect(sigue).not.toBeNull();
        expect(sigue.finalizado).toBe(false);
        expect(Number(sigue.total)).toBe(0);
        expect((await Mesa.findByPk(orden.mesa_id)).estado).toBe(1);
    });

    test('con un producto y un descuento, quitar el producto: 409 ORDEN_CON_DESCUENTOS y nada cambia', async () => {
        const orden = await abrirOrden();
        const item = await agregarProducto(orden, 'Cappuccino');
        await descontar(orden, { monto: 5 });

        const res = await mesero.delete(`/ordenes-productos/${item.id}`);
        expect(res.status).toBe(409); // antes 200: la orden quedaba solo con el descuento
        expect(res.body.codigo).toBe('ORDEN_CON_DESCUENTOS');
        expect(vivos((await todoDe(orden.id)).productos)).toHaveLength(1);
        expect(Number((await Orden.findByPk(orden.id)).total)).toBe(13);
    });

    test('con un juego y un descuento, quitar el juego: 409 ORDEN_CON_DESCUENTOS', async () => {
        const orden = await abrirOrden();
        const item = await agregarJuego(orden, 'Catan');
        await descontar(orden, { porcentaje: 10 });

        const res = await mesero.delete(`/ordenes-juegos/${item.id}`);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_CON_DESCUENTOS');
        expect(vivos((await todoDe(orden.id)).juegos)).toHaveLength(1);
    });

    test('quitado primero el descuento, el último ítem sí se quita', async () => {
        const orden = await abrirOrden();
        const item = await agregarProducto(orden, 'Cappuccino');
        const descuento = await descontar(orden, { monto: 5 });

        expect((await mesero.delete(`/ordenes/${orden.id}/descuento/${descuento.id}`)).status).toBe(200);
        expect((await mesero.delete(`/ordenes-productos/${item.id}`)).status).toBe(200);
    });

    test('con otro ítem en la orden, un producto se quita aunque haya descuentos', async () => {
        const orden = await abrirOrden();
        const cappuccino = await agregarProducto(orden, 'Cappuccino');
        await agregarJuego(orden, 'Catan');
        await descontar(orden, { monto: 5 });

        expect((await mesero.delete(`/ordenes-productos/${cappuccino.id}`)).status).toBe(200);
        expect(Number((await Orden.findByPk(orden.id)).total)).toBe(20);
    });

    test('una orden sin productos ni juegos no admite descuentos: 409 ORDEN_SIN_ITEMS', async () => {
        const orden = await abrirOrden();
        const res = await mesero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ porcentaje: 10, comentario: 'Orden vacía' });
        expect(res.status).toBe(409); // antes 201: la orden quedaba solo con un descuento
        expect(res.body.codigo).toBe('ORDEN_SIN_ITEMS');
        expect(await OrdenDescuento.count({ where: { orden_id: orden.id } })).toBe(0);
    });
});

describe('Quitar una línea que cocina ya empezó (#44, misma regla que #43)', () => {
    test.each([
        ['Cappuccino', 'Cafetería'],
        ['Sandwich de Pollo', 'Cocina']
    ])('%s en preparación no se quita', async (nombre, area) => {
        const orden = await abrirOrden();
        await agregarJuego(orden, 'Catan'); // para que no sea el último ítem
        const item = await agregarProducto(orden, nombre, 2);
        expect(
            (
                await (area === 'Cocina' ? cocina : cafeteria)
                    .post(`/comandas/${item.id}/preparar`)
                    .send({ desde: 'PENDIENTE', hacia: 'PREPARANDO', cantidad: 2 })
            ).status
        ).toBe(200);

        const res = await mesero.delete(`/ordenes-productos/${item.id}`);
        expect(res.status).toBe(409); // antes 200: lo que cocina estaba preparando desaparecía
        expect(res.body).toMatchObject({
            codigo: 'ITEM_EN_PREPARACION',
            empezadas: 2,
            message: `${area} ya empezó 2: no se puede quitar. Si no se van a cobrar, usa Descuento y escribe el motivo.`
        });
        expect(vivos((await todoDe(orden.id)).productos)).toHaveLength(1);
    });

    test('una línea que ya se entregó tampoco se quita', async () => {
        const orden = await abrirOrden();
        await agregarJuego(orden, 'Catan');
        const item = await agregarProducto(orden, 'Cappuccino');
        expect(
            (
                await cafeteria
                    .post(`/comandas/${item.id}/preparar`)
                    .send({ desde: 'PENDIENTE', hacia: 'LISTO', cantidad: 1 })
            ).status
        ).toBe(200);
        expect((await mesero.post(`/comandas/${item.id}/entregar`).send({ cantidad: 1 })).status).toBe(200);
        expect((await mesero.delete(`/ordenes-productos/${item.id}`)).status).toBe(409);
    });
});

describe('Borrar una orden da de baja todo lo que cuelga de ella (#44)', () => {
    test('borra (lógico) sus productos, juegos y descuentos, y libera la mesa', async () => {
        const orden = await abrirOrden();
        await agregarProducto(orden, 'Cappuccino', 2);
        await agregarJuego(orden, 'Catan');
        await descontar(orden, { monto: 5 });

        expect((await mesero.delete(`/ordenes/${orden.id}`)).status).toBe(200);

        const { productos, juegos, vinculos, descuentos } = await todoDe(orden.id);
        // Antes quedaban vivos, apuntando a una orden borrada
        expect(productos).toHaveLength(1);
        expect(vivos(productos)).toHaveLength(0);
        expect(juegos).toHaveLength(1);
        expect(vivos(juegos)).toHaveLength(0);
        expect(vinculos).toHaveLength(1);
        expect(vivos(vinculos)).toHaveLength(0);
        expect(descuentos).toHaveLength(1);
        expect(vivos(descuentos)).toHaveLength(0);
        expect(await Orden.findByPk(orden.id)).toBeNull();
        expect((await Mesa.findByPk(orden.mesa_id)).estado).toBe(0);
    });

    test('una orden vacía (se quitó su último ítem) se borra y libera la mesa', async () => {
        const orden = await abrirOrden();
        const item = await agregarProducto(orden, 'Cappuccino');
        expect((await mesero.delete(`/ordenes-productos/${item.id}`)).status).toBe(200);

        expect((await mesero.delete(`/ordenes/${orden.id}`)).status).toBe(200);
        expect((await Mesa.findByPk(orden.mesa_id)).estado).toBe(0);
    });

    test.each([
        [1, 'Ya se empezó a preparar 1 producto'],
        [2, 'Ya se empezaron a preparar 2 productos']
    ])('con %i unidad(es) ya empezada(s): 409 ITEM_EN_PREPARACION y no se borra nada', async (cantidad, inicio) => {
        const orden = await abrirOrden();
        await agregarProducto(orden, 'Cappuccino');
        const sandwich = await agregarProducto(orden, 'Sandwich de Pollo', 3);
        expect(
            (
                await cocina
                    .post(`/comandas/${sandwich.id}/preparar`)
                    .send({ desde: 'PENDIENTE', hacia: 'PREPARANDO', cantidad })
            ).status
        ).toBe(200);

        const res = await mesero.delete(`/ordenes/${orden.id}`);
        expect(res.status).toBe(409); // antes 200
        expect(res.body).toMatchObject({
            codigo: 'ITEM_EN_PREPARACION',
            empezadas: cantidad,
            message: `${inicio}: la orden no se puede borrar. Si no se van a cobrar, usa Descuento y escribe el motivo.`
        });
        expect(await Orden.findByPk(orden.id)).not.toBeNull();
        expect(vivos((await todoDe(orden.id)).productos)).toHaveLength(2);
        expect((await Mesa.findByPk(orden.mesa_id)).estado).toBe(1);
    });

    test('una orden cerrada no se borra: 409 y sus ítems y descuentos se quedan', async () => {
        const orden = await abrirOrden();
        await agregarProducto(orden, 'Cappuccino');
        await descontar(orden, { porcentaje: 100 });
        expect((await cobrarEnEfectivo(mesero, orden.id)).status).toBe(200); // total 0: se cierra sin pago

        const res = await mesero.delete(`/ordenes/${orden.id}`);
        expect(res.status).toBe(409); // antes 200: desaparecía con su descuento del 100 %
        const { productos, descuentos } = await todoDe(orden.id);
        expect(vivos(productos)).toHaveLength(1);
        expect(vivos(descuentos)).toHaveLength(1);
    });

    test('una orden que no existe: 404', async () => {
        expect((await mesero.delete('/ordenes/999999')).status).toBe(404);
    });
});
