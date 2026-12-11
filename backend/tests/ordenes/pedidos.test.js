'use strict';

// Pedido por lote de la PWA del personal (#202, RF-65): POST /ordenes/:id/pedidos con una clave que
// genera el celular. Un reintento con la misma clave no duplica nada, y el pedido es todo o nada.
// También las reglas del comentario por línea en la web (POST y PUT /ordenes-productos).
const crypto = require('crypto');
const { comoRol, comoRolEnPedidos, anonimo, cobrarEnEfectivo, USUARIOS } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { ContenedorProducto, Empleado, Orden, Pedido, Producto, sequelize } = require('../../src/models');

// Más que el pool por defecto de Sequelize (max: 5), como en concurrencia.test.js (#124)
const REINTENTOS = 8;

let mesero; // la sesión de la PWA (alcance pedidos)
let meseroWeb;
let cajero;
let cocina;
let cappuccino; // 18 Bs, CAFETERIA
let sandwich; // 35 Bs, COCINA

beforeAll(async () => {
    mesero = await comoRolEnPedidos('MESERO');
    meseroWeb = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    cocina = await comoRolEnPedidos('COCINA');
    cappuccino = await producto('Cappuccino');
    sandwich = await producto('Sandwich de Pollo');
});

const nuevaClave = () => crypto.randomUUID();

async function abrirOrden() {
    const res = await meseroWeb.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

const enviar = (cliente, ordenId, cuerpo) => cliente.post(`/ordenes/${ordenId}/pedidos`).send(cuerpo);

const lineasDe = (ordenId) => ContenedorProducto.findAll({ where: { orden_id: ordenId }, order: [['id', 'ASC']] });

async function totalDe(ordenId) {
    return Number((await Orden.findByPk(ordenId)).total);
}

// Lo que cambia una operación rechazada: no tiene que cambiar nada
async function estadoDe(ordenId) {
    return {
        pedidos: await Pedido.count({ where: { orden_id: ordenId } }),
        lineas: (await lineasDe(ordenId)).map((l) => [l.producto_id, l.cantidad, l.comentario]),
        total: await totalDe(ordenId)
    };
}

const dosCafesYUnSandwich = () => [
    { producto_id: cappuccino.id, cantidad: 2, comentario: 'sin azúcar' },
    { producto_id: sandwich.id, cantidad: 1 }
];

async function cerrarElDia() {
    await sequelize.query('UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL');
}
async function reabrirElDia() {
    await sequelize.query(
        `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
         WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
    );
}

describe('PD1 · enviar un pedido', () => {
    test('201: guarda el pedido, quién lo envió y una línea nueva por producto, con el precio del catálogo', async () => {
        const orden = await abrirOrden();
        const clave = nuevaClave();
        const res = await enviar(mesero, orden.id, { clave, lineas: dosCafesYUnSandwich() });

        expect(res.status).toBe(201);
        expect(res.body.repetido).toBe(false);
        const empleado = await Empleado.findOne({ where: { ci: USUARIOS.MESERO.ci } });
        expect(res.body.pedido).toMatchObject({ orden_id: orden.id, empleado_id: empleado.id, clave });
        expect(res.body.pedido.lineas).toHaveLength(2);
        expect(res.body.pedido.lineas[0]).toMatchObject({
            producto_id: cappuccino.id,
            pedido_id: res.body.pedido.id,
            cantidad: 2,
            comentario: 'sin azúcar',
            precio_unitario: '18.00',
            cantidad_recibido: 2,
            cantidad_preparando: 0,
            cantidad_terminado: 0,
            cantidad_enviado: 0,
            Producto: { nombre: 'Cappuccino', zona: 'CAFETERIA' }
        });
        expect(res.body.pedido.lineas[1]).toMatchObject({ producto_id: sandwich.id, cantidad: 1, comentario: null });

        // 2 × 18 + 35 = 71
        expect(await totalDe(orden.id)).toBe(71);
        // La web ve de qué pedido salió cada línea
        const lista = await meseroWeb.get(`/ordenes-productos?orden_id=${orden.id}`);
        expect(lista.body.map((l) => l.pedido_id)).toEqual([res.body.pedido.id, res.body.pedido.id]);
    });

    test('la clave llega en mayúsculas o minúsculas: es la misma', async () => {
        const orden = await abrirOrden();
        const clave = nuevaClave();
        const lineas = [{ producto_id: cappuccino.id, cantidad: 1 }];
        expect((await enviar(mesero, orden.id, { clave: clave.toUpperCase(), lineas })).status).toBe(201);
        const otra = await enviar(mesero, orden.id, { clave, lineas });
        expect(otra.status).toBe(200);
        expect(otra.body.pedido.clave).toBe(clave);
    });

    test('las líneas iguales del mismo pedido (mismo producto y comentario) se juntan', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [
                { producto_id: cappuccino.id, cantidad: 1, comentario: 'sin azúcar' },
                { producto_id: sandwich.id, cantidad: 1 },
                { producto_id: cappuccino.id, cantidad: 2, comentario: '  sin azúcar ' },
                { producto_id: cappuccino.id, cantidad: 1, comentario: '' },
                { producto_id: cappuccino.id, cantidad: 1 }
            ]
        });
        expect(res.status).toBe(201);
        expect((await lineasDe(orden.id)).map((l) => [l.producto_id, l.cantidad, l.comentario])).toEqual([
            [cappuccino.id, 3, 'sin azúcar'],
            [sandwich.id, 1, null],
            [cappuccino.id, 2, null]
        ]);
        // 5 × 18 + 35 = 125
        expect(await totalDe(orden.id)).toBe(125);
    });

    test('cada pedido son líneas nuevas: no se suman a las de antes, y la web no se suma a las de un pedido', async () => {
        const orden = await abrirOrden();
        const lineas = [{ producto_id: cappuccino.id, cantidad: 1 }];
        const primero = await enviar(mesero, orden.id, { clave: nuevaClave(), lineas });
        const segundo = await enviar(mesero, orden.id, { clave: nuevaClave(), lineas });
        expect([primero.status, segundo.status]).toEqual([201, 201]);
        // Dos cappuccinos desde la web: van a una línea de la web, no a las de los pedidos (con su hora)
        const agregarEnLaWeb = () =>
            meseroWeb
                .post('/ordenes-productos')
                .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1, comentario: '' });
        expect((await agregarEnLaWeb()).status).toBe(201);
        expect((await agregarEnLaWeb()).status).toBe(201);

        const guardadas = await lineasDe(orden.id);
        expect(guardadas.map((l) => [l.cantidad, l.pedido_id])).toEqual([
            [1, primero.body.pedido.id],
            [1, segundo.body.pedido.id],
            [2, null]
        ]);
        expect(await totalDe(orden.id)).toBe(4 * 18);
    });

    test('el total es la suma de precio_unitario × cantidad, aunque el precio cambie entre dos pedidos', async () => {
        const orden = await abrirOrden();
        const lineas = [{ producto_id: cappuccino.id, cantidad: 2 }];
        expect((await enviar(mesero, orden.id, { clave: nuevaClave(), lineas })).status).toBe(201);
        await Producto.update({ precio: 20.5 }, { where: { id: cappuccino.id } });
        try {
            const res = await enviar(mesero, orden.id, { clave: nuevaClave(), lineas });
            expect(res.status).toBe(201);
            expect(res.body.pedido.lineas[0].precio_unitario).toBe('20.50');
        } finally {
            await Producto.update({ precio: 18 }, { where: { id: cappuccino.id } });
        }
        const suma = (await lineasDe(orden.id)).reduce((s, l) => s + l.cantidad * Number(l.precio_unitario), 0);
        // 2 × 18 + 2 × 20.50 = 77
        expect(suma).toBe(77);
        expect(await totalDe(orden.id)).toBe(77);
    });

    test('con un descuento en la orden, el total del pedido se descuenta como siempre', async () => {
        const orden = await abrirOrden();
        const lineas = [{ producto_id: sandwich.id, cantidad: 1 }];
        expect((await enviar(mesero, orden.id, { clave: nuevaClave(), lineas })).status).toBe(201);
        const descuento = await mesero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ porcentaje: 10, comentario: 'cliente frecuente' });
        expect(descuento.status).toBe(200);
        expect((await enviar(mesero, orden.id, { clave: nuevaClave(), lineas: dosCafesYUnSandwich() })).status).toBe(
            201
        );
        // (35 + 71) − 10 % = 95.40
        expect(await totalDe(orden.id)).toBe(95.4);
    });
});

describe('PD2 · reintentos con la misma clave', () => {
    test('el mismo pedido otra vez: 200 con repetido, el mismo pedido y nada sumado', async () => {
        const orden = await abrirOrden();
        const cuerpo = { clave: nuevaClave(), lineas: dosCafesYUnSandwich() };
        const primero = await enviar(mesero, orden.id, cuerpo);
        expect(primero.status).toBe(201);
        const antes = await estadoDe(orden.id);

        // Las mismas líneas en otro orden también son el mismo pedido
        const reintento = await enviar(mesero, orden.id, { ...cuerpo, lineas: [...cuerpo.lineas].reverse() });
        expect(reintento.status).toBe(200);
        expect(reintento.body.repetido).toBe(true);
        expect(reintento.body.pedido.id).toBe(primero.body.pedido.id);
        expect(reintento.body.pedido.lineas).toHaveLength(2);
        expect(await estadoDe(orden.id)).toEqual(antes);
    });

    test(`el mismo pedido ${REINTENTOS} veces a la vez se guarda una sola vez`, async () => {
        // Se repite: la carrera no se da siempre en la primera vuelta
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const orden = await abrirOrden();
            const cuerpo = { clave: nuevaClave(), lineas: dosCafesYUnSandwich() };
            const respuestas = await Promise.all(
                Array.from({ length: REINTENTOS }, () => enviar(mesero, orden.id, cuerpo))
            );

            expect(respuestas.map((r) => r.status).sort((x, y) => x - y)).toEqual([
                ...Array(REINTENTOS - 1).fill(200),
                201
            ]);
            expect(new Set(respuestas.map((r) => r.body.pedido.id)).size).toBe(1);
            expect(await estadoDe(orden.id)).toEqual({
                pedidos: 1,
                lineas: [
                    [cappuccino.id, 2, 'sin azúcar'],
                    [sandwich.id, 1, null]
                ],
                total: 71
            });
        }
    });

    // Sin la restricción única pedido_clave_unica esta prueba falla: las dos órdenes no comparten
    // bloqueo, así que nada más impide guardar la misma clave dos veces.
    test('la misma clave a la vez en dos órdenes: una la guarda y la otra recibe 409 CLAVE_EN_USO', async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const [a, b] = [await abrirOrden(), await abrirOrden()];
            const cuerpo = { clave: nuevaClave(), lineas: dosCafesYUnSandwich() };
            const respuestas = await Promise.all([enviar(mesero, a.id, cuerpo), enviar(mesero, b.id, cuerpo)]);

            expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
            expect(respuestas.find((r) => r.status === 409).body.codigo).toBe('CLAVE_EN_USO');
            expect(await Pedido.count({ where: { clave: cuerpo.clave } })).toBe(1);
            const pedidos = [
                await Pedido.count({ where: { orden_id: a.id } }),
                await Pedido.count({ where: { orden_id: b.id } })
            ];
            expect(pedidos.sort()).toEqual([0, 1]);
        }
    });

    test('una clave ya usada en otra orden: 409 CLAVE_EN_USO y la segunda orden no cambia', async () => {
        const [a, b] = [await abrirOrden(), await abrirOrden()];
        const cuerpo = { clave: nuevaClave(), lineas: dosCafesYUnSandwich() };
        expect((await enviar(mesero, a.id, cuerpo)).status).toBe(201);

        const res = await enviar(mesero, b.id, cuerpo);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CLAVE_EN_USO');
        expect(await estadoDe(b.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    test('la misma clave con otro contenido no es un reintento: 409 CLAVE_EN_USO sin cambiar nada', async () => {
        const orden = await abrirOrden();
        const clave = nuevaClave();
        expect((await enviar(mesero, orden.id, { clave, lineas: dosCafesYUnSandwich() })).status).toBe(201);
        const antes = await estadoDe(orden.id);

        const otraCantidad = await enviar(mesero, orden.id, {
            clave,
            lineas: [{ producto_id: cappuccino.id, cantidad: 3, comentario: 'sin azúcar' }, dosCafesYUnSandwich()[1]]
        });
        expect(otraCantidad.status).toBe(409);
        expect(otraCantidad.body.codigo).toBe('CLAVE_EN_USO');
        const otroComentario = await enviar(mesero, orden.id, {
            clave,
            lineas: [{ producto_id: cappuccino.id, cantidad: 2 }, dosCafesYUnSandwich()[1]]
        });
        expect(otroComentario.status).toBe(409);
        expect(await estadoDe(orden.id)).toEqual(antes);
    });

    test('un reintento de un pedido ya guardado responde 200 aunque después se cerró el día o se cobró', async () => {
        const orden = await abrirOrden();
        const cuerpo = { clave: nuevaClave(), lineas: dosCafesYUnSandwich() };
        expect((await enviar(mesero, orden.id, cuerpo)).status).toBe(201);

        await cerrarElDia();
        try {
            const res = await enviar(mesero, orden.id, cuerpo);
            expect(res.status).toBe(200);
            expect(res.body.repetido).toBe(true);
        } finally {
            await reabrirElDia();
        }

        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        const res = await enviar(mesero, orden.id, cuerpo);
        expect(res.status).toBe(200);
        expect(res.body.repetido).toBe(true);
    });

    test('dos pedidos distintos a la vez en la misma orden: se guardan los dos y el total los suma', async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const orden = await abrirOrden();
            const respuestas = await Promise.all(
                Array.from({ length: REINTENTOS }, (_, i) =>
                    enviar(i % 2 === 0 ? mesero : meseroWeb, orden.id, {
                        clave: nuevaClave(),
                        lineas: [{ producto_id: i % 2 === 0 ? cappuccino.id : sandwich.id, cantidad: 1 }]
                    })
                )
            );
            expect(respuestas.map((r) => r.status)).toEqual(Array(REINTENTOS).fill(201));
            expect(await Pedido.count({ where: { orden_id: orden.id } })).toBe(REINTENTOS);
            // 4 × 18 + 4 × 35 = 212
            expect(await totalDe(orden.id)).toBe(212);
        }
    });
});

describe('PD3 · todo o nada', () => {
    test('un producto que no existe: 404 con la línea, y no se guarda ninguna', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [
                { producto_id: cappuccino.id, cantidad: 2 },
                { producto_id: 999999, cantidad: 1 }
            ]
        });
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ codigo: 'PRODUCTO_NO_EXISTE', linea: 1 });
        expect(res.body.message).toMatch(/Línea 2/);
        expect(await estadoDe(orden.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    test('un producto borrado del catálogo tampoco se puede pedir', async () => {
        const orden = await abrirOrden();
        const borrado = await Producto.create({ nombre: 'Producto borrado', zona: 'COCINA', precio: 5 });
        await borrado.destroy();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [{ producto_id: borrado.id, cantidad: 1 }]
        });
        expect(res.status).toBe(404);
        expect(await estadoDe(orden.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    const linea = (cambios) => ({ producto_id: null, cantidad: 1, ...cambios });
    test.each([
        ['cantidad 0', { cantidad: 0 }],
        ['cantidad 51', { cantidad: 51 }],
        ['cantidad 1.5', { cantidad: 1.5 }],
        ['cantidad en texto', { cantidad: '2' }],
        ['sin cantidad', { cantidad: undefined }],
        ['producto en texto', { producto_id: 'uno' }],
        ['producto negativo', { producto_id: -1 }],
        ['comentario de 256 caracteres', { comentario: 'x'.repeat(256) }],
        ['comentario que no es texto', { comentario: 5 }]
    ])('400 LINEA_INVALIDA con la línea (%s), y no se guarda nada', async (_, cambios) => {
        const orden = await abrirOrden();
        const mala = linea({ producto_id: sandwich.id, ...cambios });
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [{ producto_id: cappuccino.id, cantidad: 1 }, mala]
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'LINEA_INVALIDA', linea: 1 });
        expect(await estadoDe(orden.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    test('un comentario de 255 caracteres se acepta', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [{ producto_id: cappuccino.id, cantidad: 50, comentario: 'x'.repeat(255) }]
        });
        expect(res.status).toBe(201);
    });

    test('líneas iguales que juntas pasan de 50 unidades: 400 con la línea que se pasó', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [
                { producto_id: cappuccino.id, cantidad: 30 },
                { producto_id: sandwich.id, cantidad: 1 },
                { producto_id: cappuccino.id, cantidad: 21 }
            ]
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'LINEA_INVALIDA', linea: 2 });
    });

    const clave = nuevaClave();
    test.each([
        ['sin clave', { lineas: [{ producto_id: 1, cantidad: 1 }] }],
        ['una clave que no es UUID', { clave: 'abc', lineas: [{ producto_id: 1, cantidad: 1 }] }],
        ['sin líneas', { clave }],
        ['las líneas vacías', { clave, lineas: [] }],
        ['las líneas no son una lista', { clave, lineas: { producto_id: 1, cantidad: 1 } }],
        [
            '31 líneas',
            {
                clave,
                lineas: Array.from({ length: 31 }, (_, i) => ({ producto_id: 1, cantidad: 1, comentario: `${i}` }))
            }
        ]
    ])('400 PEDIDO_INVALIDO (%s)', async (_, cuerpo) => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, cuerpo);
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('PEDIDO_INVALIDO');
        expect(await estadoDe(orden.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    test('una línea que no es un objeto: 400 LINEA_INVALIDA', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, { clave: nuevaClave(), lineas: [cappuccino.id] });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'LINEA_INVALIDA', linea: 0 });
    });
});

describe('PD4 · la orden y el día', () => {
    const cuerpo = () => ({ clave: nuevaClave(), lineas: dosCafesYUnSandwich() });

    test('con el día cerrado: 409 DIA_CERRADO y no se guarda nada', async () => {
        const orden = await abrirOrden();
        await cerrarElDia();
        try {
            const res = await enviar(mesero, orden.id, cuerpo());
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
        } finally {
            await reabrirElDia();
        }
        expect(await estadoDe(orden.id)).toEqual({ pedidos: 0, lineas: [], total: 0 });
    });

    test('a una orden cobrada: 409 y no se guarda nada', async () => {
        const orden = await abrirOrden();
        await enviar(mesero, orden.id, { clave: nuevaClave(), lineas: [{ producto_id: cappuccino.id, cantidad: 1 }] });
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        const antes = await estadoDe(orden.id);

        const res = await enviar(mesero, orden.id, cuerpo());
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/cobrada/);
        expect(await estadoDe(orden.id)).toEqual(antes);
    });

    test('a una orden que no existe: 404; con un id que no es un número: 400', async () => {
        expect((await enviar(mesero, 999999, cuerpo())).status).toBe(404);
        expect((await enviar(mesero, 'abc', cuerpo())).status).toBe(400);
        expect(await Pedido.count({ where: { orden_id: 999999 } })).toBe(0);
    });
});

describe('PD5 · quién puede enviar pedidos (ordenes.tomar)', () => {
    test('el mesero desde la web también puede; cocina no (403) y sin sesión, 401', async () => {
        const orden = await abrirOrden();
        const lineas = [{ producto_id: cappuccino.id, cantidad: 1 }];
        expect((await enviar(meseroWeb, orden.id, { clave: nuevaClave(), lineas })).status).toBe(201);
        expect((await enviar(cocina, orden.id, { clave: nuevaClave(), lineas })).status).toBe(403);
        expect((await anonimo.post(`/ordenes/${orden.id}/pedidos`).send({ clave: nuevaClave(), lineas })).status).toBe(
            401
        );
        expect(await Pedido.count({ where: { orden_id: orden.id } })).toBe(1);
    });
});

describe('PD6 · comentario por línea en la web (#202)', () => {
    const agregar = (orden, productoId, comentario) =>
        meseroWeb
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: productoId, cantidad: 1, comentario });

    test('agregar el mismo producto no se suma a una línea con otro comentario (antes el comentario se perdía)', async () => {
        const orden = await abrirOrden();
        const primero = await agregar(orden, sandwich.id, '');
        expect(primero.status).toBe(201);
        expect(
            (await meseroWeb.put(`/ordenes-productos/${primero.body.id}`).send({ comentario: 'sin cebolla' })).status
        ).toBe(200);

        // Otro sandwich sin comentario: línea nueva, no "2 sin cebolla"
        const segundo = await agregar(orden, sandwich.id, '');
        expect(segundo.status).toBe(201);
        expect(segundo.body.id).not.toBe(primero.body.id);
        // Un tercero sin comentario se suma al segundo
        const tercero = await agregar(orden, sandwich.id, undefined);
        expect(tercero.body.id).toBe(segundo.body.id);
        // Uno con el mismo comentario se suma al primero
        const cuarto = await agregar(orden, sandwich.id, ' sin cebolla ');
        expect(cuarto.body.id).toBe(primero.body.id);

        expect((await lineasDe(orden.id)).map((l) => [l.cantidad, l.comentario])).toEqual([
            [2, 'sin cebolla'],
            [2, null]
        ]);
        expect(await totalDe(orden.id)).toBe(4 * 35);
    });

    test('una línea vieja de la web con comentario vacío ("") se sigue sumando', async () => {
        const orden = await abrirOrden();
        const primero = await agregar(orden, cappuccino.id, '');
        await ContenedorProducto.update({ comentario: '' }, { where: { id: primero.body.id } });
        const segundo = await agregar(orden, cappuccino.id, '');
        expect(segundo.body.id).toBe(primero.body.id);
        expect(segundo.body.cantidad).toBe(2);
    });

    test('un comentario de más de 255 caracteres: 400 al agregar y al editar', async () => {
        const orden = await abrirOrden();
        expect((await agregar(orden, cappuccino.id, 'x'.repeat(256))).status).toBe(400);
        const item = await agregar(orden, cappuccino.id, '');
        expect(
            (await meseroWeb.put(`/ordenes-productos/${item.body.id}`).send({ comentario: 'x'.repeat(256) })).status
        ).toBe(400);
    });
});

describe('PD7 · cambiar el comentario solo mientras nada empezó (#202, ⚠ D5)', () => {
    let orden;
    let item;

    beforeEach(async () => {
        orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, {
            clave: nuevaClave(),
            lineas: [{ producto_id: sandwich.id, cantidad: 3, comentario: 'sin cebolla' }]
        });
        item = res.body.pedido.lineas[0];
    });

    test('sin unidades empezadas se puede cambiar o borrar', async () => {
        const res = await mesero.put(`/ordenes-productos/${item.id}`).send({ comentario: 'sin tomate' });
        expect(res.status).toBe(200);
        expect(res.body.comentario).toBe('sin tomate');
        const vacio = await mesero.put(`/ordenes-productos/${item.id}`).send({ comentario: '' });
        expect(vacio.body.comentario).toBeNull();
    });

    test('con una unidad en preparación: 409 ITEM_EN_PREPARACION y el comentario no cambia', async () => {
        await ContenedorProducto.update({ cantidad_recibido: 2, cantidad_preparando: 1 }, { where: { id: item.id } });
        const res = await mesero.put(`/ordenes-productos/${item.id}`).send({ comentario: 'sin tomate' });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'ITEM_EN_PREPARACION', empezadas: 1 });
        expect((await ContenedorProducto.findByPk(item.id)).comentario).toBe('sin cebolla');
    });

    test('con unidades empezadas, mandar el mismo comentario o solo la cantidad sí se acepta', async () => {
        await ContenedorProducto.update({ cantidad_recibido: 1, cantidad_terminado: 2 }, { where: { id: item.id } });
        const igual = await mesero.put(`/ordenes-productos/${item.id}`).send({ comentario: ' sin cebolla ' });
        expect(igual.status).toBe(200);
        const cantidad = await mesero.put(`/ordenes-productos/${item.id}`).send({ cantidad: 4 });
        expect(cantidad.status).toBe(200);
        expect(cantidad.body).toMatchObject({ cantidad: 4, cantidad_recibido: 2, comentario: 'sin cebolla' });
        expect(await totalDe(orden.id)).toBe(4 * 35);
    });
});

describe('PD8 · claves foráneas del pedido', () => {
    test('borrar físicamente la orden se lleva sus pedidos y sus líneas (CASCADE)', async () => {
        const orden = await abrirOrden();
        expect((await enviar(mesero, orden.id, { clave: nuevaClave(), lineas: dosCafesYUnSandwich() })).status).toBe(
            201
        );
        await sequelize.query('DELETE FROM orden WHERE id = :id', { replacements: { id: orden.id } });
        expect(await Pedido.count({ where: { orden_id: orden.id } })).toBe(0);
        expect(await ContenedorProducto.count({ where: { orden_id: orden.id }, paranoid: false })).toBe(0);
    });

    test('no se puede borrar a mano un pedido que tiene líneas (RESTRICT)', async () => {
        const orden = await abrirOrden();
        const res = await enviar(mesero, orden.id, { clave: nuevaClave(), lineas: dosCafesYUnSandwich() });
        // 23503 en PostgreSQL 16; 23001 (restrict_violation) desde el 18 (#144)
        await expect(
            sequelize.query('DELETE FROM pedido WHERE id = :id', { replacements: { id: res.body.pedido.id } })
        ).rejects.toMatchObject({ parent: { code: expect.stringMatching(/^23(503|001)$/) } });
    });
});
