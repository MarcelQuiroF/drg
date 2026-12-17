'use strict';

// Órdenes: abrir, agregar productos y juegos, descuentos, notas y cobro.
// Casos T5, T6, T10, T13, P2, P3, P4, P7 y P9 (P9b a P9e) del análisis.
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { producto, juego, juegoConPrecio, mesaLibre } = require('../soporte/datos');
const { ContenedorProducto, ContenedorTransaccion, Producto, Mesa, Orden, Piso } = require('../../src/models');

let api;

beforeAll(async () => {
    api = await comoRol('MESERO');
});

async function abrirOrden(mesa) {
    const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

async function agregarProducto(orden, nombre, cantidad = 1) {
    const p = await producto(nombre);
    const res = await api.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: p.id, cantidad });
    expect(res.status).toBe(201);
    return res.body;
}

async function agregarJuego(orden, nombre, cantidad = 1) {
    const j = await juego(nombre);
    const res = await api.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: j.id, cantidad });
    expect(res.status).toBe(201);
    return res.body;
}

async function totalDe(orden) {
    const res = await api.get(`/ordenes/${orden.id}`);
    expect(res.status).toBe(200);
    return Number(res.body.total);
}

// Orden de T5: 2 Cappuccino (18) + 1 Catan (25) = 61.00
async function ordenDe61() {
    const orden = await abrirOrden(await mesaLibre());
    await agregarProducto(orden, 'Cappuccino', 2);
    await agregarJuego(orden, 'Catan', 1);
    return orden;
}

describe('Abrir una orden', () => {
    test('abre la orden y la mesa pasa a ocupada', async () => {
        const mesa = await mesaLibre();
        const orden = await abrirOrden(mesa);
        expect(orden).toMatchObject({ mesa_id: mesa.id, finalizado: false });
        await mesa.reload();
        expect(mesa.estado).toBe(1);
    });

    test('sin mesa_id responde 400', async () => {
        const res = await api.post('/ordenes').send({});
        expect(res.status).toBe(400);
    });

    test('P9 · abrir una orden en una mesa ocupada responde 409 (#45)', async () => {
        const mesa = await mesaLibre();
        await abrirOrden(mesa);
        const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(409); // antes 500
        expect(res.body.message).toMatch(/ocupada/);
    });

    test('P9c · dos pedidos simultáneos para la misma mesa abren una sola orden (#45)', async () => {
        const mesa = await mesaLibre();
        const respuestas = await Promise.all([
            api.post('/ordenes').send({ mesa_id: mesa.id }),
            api.post('/ordenes').send({ mesa_id: mesa.id })
        ]);
        // antes las dos respondían 201: crearOrden leía mesa.estado sin bloquear la fila y las dos
        // transacciones veían la mesa libre
        expect(await Orden.count({ where: { mesa_id: mesa.id, finalizado: false } })).toBe(1);
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    test('P9c · cinco pedidos simultáneos (dos meseros con doble clic) abren una sola orden (#45)', async () => {
        const mesa = await mesaLibre();
        const otro = await comoRol('CAJERO');
        const respuestas = await Promise.all(
            [api, otro, api, otro, api].map((cliente) => cliente.post('/ordenes').send({ mesa_id: mesa.id }))
        );
        expect(await Orden.count({ where: { mesa_id: mesa.id, finalizado: false } })).toBe(1);
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    });

    test('P9b · no se puede abrir una orden en una mesa desactivada: 409 (#45)', async () => {
        const mesa = await mesaLibre({ activo: false });
        const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(409); // antes 201
        expect(res.body.message).toMatch(/desactivada/);
        expect(await Orden.count({ where: { mesa_id: mesa.id } })).toBe(0);
        await mesa.reload();
        expect(mesa.estado).toBe(0);
    });

    test('P9d · no se puede abrir una orden en una mesa de un piso desactivado: 409 (#45)', async () => {
        const piso = await Piso.create({ nombre: 'Sótano cerrado', numero: 90, activo: false });
        const mesa = await mesaLibre({ piso_id: piso.id });
        const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(409); // antes 201
        expect(await Orden.count({ where: { mesa_id: mesa.id } })).toBe(0);
    });

    test('P9e · una mesa marcada libre pero con una orden abierta no abre otra (#45)', async () => {
        const mesa = await mesaLibre();
        await abrirOrden(mesa);
        await mesa.update({ estado: 0 }); // estado desincronizado (datos viejos o un arreglo a mano)
        const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(409);
        expect(await Orden.count({ where: { mesa_id: mesa.id, finalizado: false } })).toBe(1);
    });

    test('una mesa que no existe responde 404 (#45)', async () => {
        const res = await api.post('/ordenes').send({ mesa_id: 999999 });
        expect(res.status).toBe(404); // antes 500
    });

    test('una mesa reservada sí se puede abrir (la reserva pasa a LLEGÓ)', async () => {
        const mesa = await mesaLibre({ estado: 3 });
        const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
        expect(res.status).toBe(201);
    });
});

describe('Total de la orden', () => {
    test('T5 · 2 Cappuccino (18) + 1 Catan (25) suman 61.00', async () => {
        const orden = await ordenDe61();
        expect(await totalDe(orden)).toBe(61);
    });

    test('quitar un producto descuenta su importe del total', async () => {
        const orden = await ordenDe61();
        const item = await agregarProducto(orden, 'Sandwich de Pollo', 1);
        expect(await totalDe(orden)).toBe(96);
        const res = await api.delete(`/ordenes-productos/${item.id}`);
        expect(res.status).toBe(200);
        expect(await totalDe(orden)).toBe(61);
    });

    test('T10 · borrar del catálogo un producto que está en una orden abierta no cambia su total (#22)', async () => {
        const admin = await comoRol('ADMIN');
        const sandwich = await Producto.create({ nombre: 'Sandwich T10', precio: 35, zona: 'COCINA' });
        const orden = await abrirOrden(await mesaLibre());
        await agregarProducto(orden, 'Sandwich T10', 1);
        expect((await admin.delete(`/productos/${sandwich.id}`)).status).toBe(200);
        await agregarProducto(orden, 'Cappuccino', 1);
        expect(await totalDe(orden)).toBe(53); // antes 18: el producto borrado valía 0 al recalcular
    });

    test('T10b · borrar del catálogo un juego que está en una orden abierta no cambia su total (#22)', async () => {
        const admin = await comoRol('ADMIN');
        const j = await juegoConPrecio('Juego T10b', 25);
        const orden = await abrirOrden(await mesaLibre());
        await agregarJuego(orden, 'Juego T10b', 1);
        expect((await admin.delete(`/juegos/${j.id}`)).status).toBe(200);
        await agregarProducto(orden, 'Cappuccino', 1);
        expect(await totalDe(orden)).toBe(43);
    });

    test('la orden sigue listando el producto y el juego borrados del catálogo, con el precio cobrado (#22)', async () => {
        const admin = await comoRol('ADMIN');
        const p = await Producto.create({ nombre: 'Producto borrado', precio: 12, zona: 'COCINA' });
        const j = await juegoConPrecio('Juego borrado', 15);
        const orden = await abrirOrden(await mesaLibre());
        await agregarProducto(orden, 'Producto borrado', 2);
        await agregarJuego(orden, 'Juego borrado', 1);
        expect((await admin.delete(`/productos/${p.id}`)).status).toBe(200);
        expect((await admin.delete(`/juegos/${j.id}`)).status).toBe(200);

        const productos = await api.get(`/ordenes-productos?orden_id=${orden.id}`);
        expect(productos.status).toBe(200);
        expect(productos.body).toHaveLength(1);
        expect(productos.body[0]).toMatchObject({ cantidad: 2, Producto: { nombre: 'Producto borrado' } });
        expect(Number(productos.body[0].precio_unitario)).toBe(12);

        const juegos = await api.get(`/ordenes-juegos?orden_id=${orden.id}`);
        expect(juegos.status).toBe(200);
        expect(juegos.body[0]).toMatchObject({ Juego: { nombre: 'Juego borrado' } });
        expect(Number(juegos.body[0].precio_unitario)).toBe(15);
    });

    test('cambiar el precio de un producto no cambia el total de una orden abierta; las unidades nuevas van en otra línea con el precio nuevo (#22)', async () => {
        const admin = await comoRol('ADMIN');
        const p = await Producto.create({ nombre: 'Jugo precio', precio: 10, zona: 'CAFETERIA' });
        const orden = await abrirOrden(await mesaLibre());
        await agregarProducto(orden, 'Jugo precio', 2);
        await agregarProducto(orden, 'Jugo precio', 1); // mismo precio: se suma a la misma línea
        expect(await totalDe(orden)).toBe(30);

        expect((await admin.put(`/productos/${p.id}`).send({ precio: 14 })).status).toBe(200);
        await agregarProducto(orden, 'Cappuccino', 1); // fuerza el recálculo del total
        expect(await totalDe(orden)).toBe(48); // 3 × 10 + 18, no 3 × 14 + 18

        await agregarProducto(orden, 'Jugo precio', 1);
        expect(await totalDe(orden)).toBe(62); // + 1 × 14
        const { body } = await api.get(`/ordenes-productos?orden_id=${orden.id}`);
        const lineas = body
            .filter((i) => i.producto_id === p.id)
            .map((i) => [i.cantidad, Number(i.precio_unitario)])
            .sort((a, b) => a[1] - b[1]);
        expect(lineas).toEqual([
            [3, 10],
            [1, 14]
        ]);
    });

    test('editar un ítem no permite cambiar su precio cobrado (#22)', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const item = await agregarProducto(orden, 'Cappuccino', 1);
        const res = await api
            .put(`/ordenes-productos/${item.id}`)
            .send({ comentario: 'sin azúcar', precio_unitario: 0 });
        expect(res.status).toBe(200);
        expect(Number(res.body.precio_unitario)).toBe(18);
        expect(await totalDe(orden)).toBe(18);
    });
});

describe('Ítems de la orden', () => {
    test('P2 · cambiar la cantidad de un juego de la orden (#42)', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const item = await agregarJuego(orden, 'Catan', 2);
        const res = await api.put(`/ordenes-juegos/${item.id}`).send({ cantidad: 1 });
        expect(res.status).toBe(200); // antes de #42, 404: la ruta no existía
        expect(await totalDe(orden)).toBe(25);
    });

    test('P7 · reducir la cantidad de un producto también la reduce en la comanda (#43)', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const item = await agregarProducto(orden, 'Sandwich de Pollo', 3);
        const res = await api.put(`/ordenes-productos/${item.id}`).send({ cantidad: 1 });
        expect(res.status).toBe(200);
        const { comandas } = (await api.get('/comandas')).body;
        const comanda = comandas.find((c) => c.id === item.id);
        expect(comanda).toMatchObject({ cantidad: 1, pendiente: 1 });
    });

    test('al subir la cantidad las unidades nuevas entran como recibidas (#43)', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const item = await agregarProducto(orden, 'Cappuccino', 2);
        await ContenedorProducto.update({ cantidad_recibido: 1, cantidad_preparando: 1 }, { where: { id: item.id } });

        const res = await api.put(`/ordenes-productos/${item.id}`).send({ cantidad: 4 });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            cantidad: 4,
            cantidad_recibido: 3,
            cantidad_preparando: 1,
            cantidad_terminado: 0,
            cantidad_enviado: 0
        });
    });

    describe('Reducir un producto con unidades empezadas en cocina (#43)', () => {
        const estadosAvanzados = { cantidad_preparando: 1, cantidad_terminado: 2, cantidad_enviado: 3 };
        let orden;
        let item;

        beforeEach(async () => {
            orden = await abrirOrden(await mesaLibre());
            item = await agregarProducto(orden, 'Sandwich de Pollo', 8);
            await ContenedorProducto.update(
                { ...estadosAvanzados, cantidad_recibido: 2, comentario: 'con salsa' },
                { where: { id: item.id } }
            );
        });

        test('bajar hasta el límite deja cero unidades recibidas y conserva las empezadas', async () => {
            const res = await api.put(`/ordenes-productos/${item.id}`).send({ cantidad: 6 });
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ cantidad: 6, cantidad_recibido: 0, ...estadosAvanzados });
            expect(await totalDe(orden)).toBe(210);
        });

        test('bajar por debajo del límite responde 409 sin cambiar el ítem ni el total', async () => {
            const res = await api.put(`/ordenes-productos/${item.id}`).send({ cantidad: 5, comentario: 'sin salsa' });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('ITEM_EN_PREPARACION');
            const guardado = await ContenedorProducto.findByPk(item.id);
            expect(guardado.toJSON()).toMatchObject({
                cantidad: 8,
                cantidad_recibido: 2,
                ...estadosAvanzados,
                comentario: 'con salsa'
            });
            expect(await totalDe(orden)).toBe(280);
        });
    });

    test('editar solo el comentario ignora los identificadores y contadores enviados (#43)', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const item = await agregarProducto(orden, 'Cappuccino', 2);
        const otraOrden = await abrirOrden(await mesaLibre());
        const otroProducto = await producto('Sandwich de Pollo');
        const res = await api.put(`/ordenes-productos/${item.id}`).send({
            comentario: 'sin azúcar',
            orden_id: otraOrden.id,
            producto_id: otroProducto.id,
            cantidad_recibido: 0,
            cantidad_preparando: 1,
            cantidad_terminado: 1,
            cantidad_enviado: 1
        });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            comentario: 'sin azúcar',
            orden_id: orden.id,
            producto_id: item.producto_id,
            cantidad: 2,
            cantidad_recibido: 2,
            cantidad_preparando: 0,
            cantidad_terminado: 0,
            cantidad_enviado: 0
        });
    });

    test.each([0, -1, 1.5, 'texto', '2', null])(
        'la cantidad inválida %p responde 400 sin cambios (#43)',
        async (cantidad) => {
            const orden = await abrirOrden(await mesaLibre());
            const item = await agregarProducto(orden, 'Cappuccino', 3);
            const res = await api.put(`/ordenes-productos/${item.id}`).send({ cantidad, comentario: 'sin azúcar' });

            expect(res.status).toBe(400);
            const guardado = await ContenedorProducto.findByPk(item.id);
            expect(guardado.toJSON()).toMatchObject({
                cantidad: 3,
                cantidad_recibido: 3,
                cantidad_preparando: 0,
                cantidad_terminado: 0,
                cantidad_enviado: 0,
                comentario: item.comentario
            });
            expect(await totalDe(orden)).toBe(54);
        }
    );
});

describe('Descuentos (RN-06: sin tope ni autorización)', () => {
    test('P3 · el MESERO aplica un descuento del 100 % y el total queda en 0.00', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 100, comentario: 'cortesía' });
        expect(res.status).toBe(200);
        expect(await totalDe(orden)).toBe(0);
    });

    test('P4 · un descuento de monto mayor al total avisa (409) y, confirmado, deja el total en 0.00, nunca negativo', async () => {
        const orden = await ordenDe61();
        // #39: antes de dejar la orden en 0, el servidor avisa y no aplica nada
        const aviso = await api.post(`/ordenes/${orden.id}/descuento`).send({ monto: 9999, comentario: 'prueba' });
        expect(aviso.status).toBe(409);
        expect(aviso.body.codigo).toBe('DESCUENTO_SUPERA_TOTAL');
        expect(await totalDe(orden)).toBe(61);
        const res = await api
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ monto: 9999, comentario: 'prueba', confirmar: true });
        expect(res.status).toBe(200);
        expect(await totalDe(orden)).toBe(0);
    });

    test('un descuento del 10 % sobre 61.00 deja 54.90, y al quitarlo vuelve a 61.00', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 10, comentario: 'prueba' });
        expect(res.status).toBe(200);
        expect(await totalDe(orden)).toBeCloseTo(54.9, 2);
        const quitar = await api.delete(`/ordenes/${orden.id}/descuento/${res.body.descuento.id}`);
        expect(quitar.status).toBe(200);
        expect(await totalDe(orden)).toBe(61);
    });

    test('sin porcentaje ni monto responde 400', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'nada' });
        expect(res.status).toBe(400);
    });
});

describe('Cobro', () => {
    const pagosDe = async (orden) =>
        (
            await ContenedorTransaccion.findAll({
                where: { orden_id: orden.id },
                order: [['tipo', 'DESC']],
                raw: true
            })
        ).map((p) => [p.tipo, Number(p.cantidad)]);

    // #36: un solo flujo de cobro, POST /ordenes/:id/cobros (antes POST /ordenes/:id/finalizar).
    // Los casos nuevos (por monto, por ítems, tolerancia, RN-14, anular) están en cobros.test.js.
    test('un pago EFECTIVO por el total registra ese pago y libera la mesa', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 61 }] });
        expect(res.status).toBe(201);
        expect(await pagosDe(orden)).toEqual([['EFECTIVO', 61]]);
        const mesa = await Mesa.findByPk(orden.mesa_id);
        expect(mesa.estado).toBe(0);
    });

    test('una orden ya cobrada no se puede volver a cobrar', async () => {
        const orden = await ordenDe61();
        expect((await cobrarEnEfectivo(api, orden.id)).status).toBe(201);
        const res = await cobrarEnEfectivo(api, orden.id);
        expect(res.status).toBeGreaterThanOrEqual(400);
    });

    test('T6 · cobrar con QR 30 + EFECTIVO 31 registra los dos pagos (#21, #36)', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/cobros`).send({
            pagos: [
                { tipo: 'QR', monto: 30 },
                { tipo: 'EFECTIVO', monto: 31 }
            ]
        });
        expect(res.status).toBe(201);
        expect(await pagosDe(orden)).toEqual([
            ['QR', 30],
            ['EFECTIVO', 31]
        ]);
    });

    test('acepta el tipo en minúsculas y el monto como texto (lo que manda la caja) (#21)', async () => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/cobros`).send({
            pagos: [
                { tipo: 'qr', monto: '30' },
                { tipo: 'efectivo', monto: '31.00' }
            ]
        });
        expect(res.status).toBe(201);
        expect(await pagosDe(orden)).toEqual([
            ['QR', 30],
            ['EFECTIVO', 31]
        ]);
    });

    // Antes se inventaba un pago EFECTIVO por el total (#21).
    test.each([
        ['sin cuerpo', {}],
        ['con la lista vacía', { pagos: [] }],
        ['con "pagos" que no es una lista', { pagos: 'QR' }],
        ['con un tipo inválido', { pagos: [{ tipo: 'TARJETA', monto: 61 }] }],
        [
            'con un monto 0',
            {
                pagos: [
                    { tipo: 'QR', monto: 0 },
                    { tipo: 'EFECTIVO', monto: 61 }
                ]
            }
        ],
        [
            'con un monto negativo',
            {
                pagos: [
                    { tipo: 'QR', monto: -9 },
                    { tipo: 'EFECTIVO', monto: 70 }
                ]
            }
        ],
        ['con un monto que no es número', { pagos: [{ tipo: 'EFECTIVO', monto: 'mucho' }] }]
        // "si la suma no coincide con el total" ya no es un error: desde #36 es un pago parcial (CB2)
    ])('%s responde 400, no registra pagos y la orden sigue abierta (#21)', async (_caso, cuerpo) => {
        const orden = await ordenDe61();
        const res = await api.post(`/ordenes/${orden.id}/cobros`).send(cuerpo);
        expect(res.status).toBe(400);
        expect(await pagosDe(orden)).toEqual([]);
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(false);
        expect((await Mesa.findByPk(orden.mesa_id)).estado).toBe(1);
    });

    test('una orden con total 0 (descuento del 100 %) se cierra sin pagos y sin una transacción de 0 Bs', async () => {
        const orden = await ordenDe61();
        expect(
            (await api.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 100, comentario: 'cortesía' })).status
        ).toBe(200);
        const res = await api.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [] });
        expect(res.status).toBe(200);
        expect(await pagosDe(orden)).toEqual([]);
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(true);
    });

    test('T13 · las notas de una orden cobrada no se pueden editar: 409 (#41)', async () => {
        const orden = await ordenDe61();
        expect((await api.put(`/ordenes/${orden.id}`).send({ notas: 'antes de cobrar' })).status).toBe(200);
        expect((await cobrarEnEfectivo(api, orden.id)).status).toBe(201);
        const res = await api.put(`/ordenes/${orden.id}`).send({ notas: 'cambio después de cobrar' });
        expect(res.status).toBe(409); // antes 200 (RF-12)
        expect(res.body.message).toBe('La orden ya está cobrada y no se puede modificar.');
        expect((await Orden.findByPk(orden.id)).notas).toBe('antes de cobrar');
    });
});

describe('Notas de la orden (#41)', () => {
    test('en una orden abierta se guardan y se devuelven', async () => {
        const orden = await abrirOrden(await mesaLibre());
        const res = await api.put(`/ordenes/${orden.id}`).send({ notas: 'vasos con hielo' });
        expect(res.status).toBe(200);
        expect(res.body.orden).toMatchObject({ id: orden.id, notas: 'vasos con hielo' });
        expect((await Orden.findByPk(orden.id)).notas).toBe('vasos con hielo');
    });

    test('sin el campo notas responde 400', async () => {
        const orden = await abrirOrden(await mesaLibre());
        expect((await api.put(`/ordenes/${orden.id}`).send({})).status).toBe(400);
    });

    test('una orden que no existe responde 404', async () => {
        const res = await api.put('/ordenes/999999').send({ notas: 'no hay orden' });
        expect(res.status).toBe(404);
    });
});
