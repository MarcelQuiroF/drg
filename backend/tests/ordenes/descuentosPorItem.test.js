'use strict';

// Descuento por ítem con un cálculo único del total (#248; plan de #244, decisiones D1 a D3 y hallazgos
// H1 a H3). El cálculo en sí se prueba sin base en totales.test.js; aquí, que la API, la cuenta, el
// cobro, el panel del admin y el dashboard lo usan, y las reglas de una línea con descuento propio.
const crypto = require('crypto');
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { juegoConPrecio, mesaLibre, fecharOrden } = require('../soporte/datos');
const { Descuento, Orden, Producto, ContenedorProducto, ContenedorJuego } = require('../../src/models');

let mesero;
let cajero;
let admin;
let cafe; // 10 Bs
let juego15; // préstamo de 15 Bs

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    cafe = await Producto.create({ nombre: 'Café de prueba', precio: 10, zona: 'CAFETERIA' });
    juego15 = await juegoConPrecio('Juego de 15 Bs', 15);
});

async function abrirOrden() {
    const mesa = await mesaLibre();
    const res = await mesero.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

const pedirCafes = (orden, cantidad) =>
    mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cafe.id, cantidad });

// El ejemplo del plan: 2 cafés de 10 Bs (una línea) y un préstamo de 15 Bs. Subtotal 35.
async function ordenDe35() {
    const orden = await abrirOrden();
    const p = await pedirCafes(orden, 2);
    expect(p.status).toBe(201);
    const j = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: juego15.id, cantidad: 1 });
    expect(j.status).toBe(201);
    return { orden, cafes: p.body.id, juego: j.body.id };
}

const descontar = (api, ordenId, datos) =>
    api.post(`/ordenes/${ordenId}/descuento`).send({ comentario: 'Prueba', ...datos });
const quitar = (api, ordenId, descuentoId) => api.delete(`/ordenes/${ordenId}/descuento/${descuentoId}`);
const totalDe = async (ordenId) => Number((await Orden.findByPk(ordenId)).total);
const cuentaDe = async (ordenId, query = '') => {
    const res = await cajero.get(`/ordenes/${ordenId}/cuenta${query}`);
    expect(res.status).toBe(200);
    return res.body;
};
const efectivo = (monto) => ({ tipo: 'EFECTIVO', monto });
const vigentes = (where = {}) => Descuento.count({ where });

describe('DI1 · el ejemplo del plan: 5 Bs en el juego y 10 % general', () => {
    let o;

    beforeAll(async () => {
        o = await ordenDe35();
        const d1 = await descontar(cajero, o.orden.id, {
            monto: 5,
            comentario: 'Canje de Dragomonedas',
            item: { tipo: 'juego', id: o.juego }
        });
        expect(d1.status).toBe(200);
        expect(d1.body.descuento).toMatchObject({ contenedor_juego_id: o.juego, contenedor_producto_id: null });
        expect((await descontar(cajero, o.orden.id, { porcentaje: 10, comentario: 'Cliente frecuente' })).status).toBe(
            200
        );
    });

    test('el total es 27.00: el 10 % se calcula sobre el neto (30), no sobre el bruto (35)', async () => {
        expect(await totalDe(o.orden.id)).toBe(27);
    });

    test('la cuenta trae lista_descuentos y el descuento de la línea; "descuentos" sigue siendo bruto − total', async () => {
        const cuenta = await cuentaDe(o.orden.id);
        expect(cuenta).toMatchObject({ subtotal: 35, descuentos: 8, total: 27, falta: 27 });
        expect(cuenta.juegos).toEqual([expect.objectContaining({ id: o.juego, descuento: 5 })]);
        // Una línea sin descuento propio no trae el campo (la cuenta de antes no cambia)
        expect(cuenta.productos[0]).not.toHaveProperty('descuento');
        expect(cuenta.lista_descuentos).toEqual([
            expect.objectContaining({
                tipo: 'MONTO',
                valor: 5,
                motivo: 'Canje de Dragomonedas',
                item: { tipo: 'juego', id: o.juego },
                descontado: 5
            }),
            expect.objectContaining({ tipo: 'PORCENTAJE', valor: 10, item: null, descontado: 3 })
        ]);
    });

    test('en la cuenta por ítems el juego y cada café pagan 9.00, y al final queda cobrada', async () => {
        expect((await cuentaDe(o.orden.id, `?juegos=${o.juego}:1`)).seleccion).toEqual({ a_cobrar: 9 });
        expect((await cuentaDe(o.orden.id, `?productos=${o.cafes}:1`)).seleccion).toEqual({ a_cobrar: 9 });

        const cobrar = (cuerpo) => cajero.post(`/ordenes/${o.orden.id}/cobros`).send(cuerpo);
        expect((await cobrar({ juegos: [{ id: o.juego, cantidad: 1 }], pagos: [efectivo(9)] })).status).toBe(201);
        expect((await cobrar({ productos: [{ id: o.cafes, cantidad: 1 }], pagos: [efectivo(9)] })).status).toBe(201);
        const ultimo = await cobrar({ productos: [{ id: o.cafes, cantidad: 1 }], pagos: [efectivo(9)] });
        expect(ultimo.status).toBe(201);
        expect(ultimo.body.cuenta).toMatchObject({ estado: 'COBRADA', pagado: 27, falta: 0 });
    });
});

describe('DI2 · un descuento por ítem no supera lo que le queda a su línea (D3)', () => {
    test('20 Bs sobre una línea de 15: 409 DESCUENTO_SUPERA_ITEM, aun confirmando, y la orden no cambia', async () => {
        const o = await ordenDe35();
        const antes = await vigentes();
        for (const confirmar of [false, true]) {
            const res = await descontar(mesero, o.orden.id, {
                monto: 20,
                item: { tipo: 'juego', id: o.juego },
                confirmar
            });
            expect(res.status).toBe(409);
            expect(res.body).toMatchObject({ codigo: 'DESCUENTO_SUPERA_ITEM', descuento_bs: 20, queda_item: 15 });
        }
        expect(await vigentes()).toBe(antes);
        expect(await totalDe(o.orden.id)).toBe(35);
    });

    test('lo que le queda cuenta los descuentos propios anteriores: 10 Bs y después 60 % (9 Bs) sobre 15', async () => {
        const o = await ordenDe35();
        const item = { tipo: 'juego', id: o.juego };
        expect((await descontar(mesero, o.orden.id, { monto: 10, item })).status).toBe(200);
        const res = await descontar(mesero, o.orden.id, { porcentaje: 60, item });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'DESCUENTO_SUPERA_ITEM', descuento_bs: 9, queda_item: 5 });
        // Justo lo que queda sí entra, y la línea queda en 0
        expect((await descontar(mesero, o.orden.id, { monto: 5, item })).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(20);
    });

    test('100 % de un ítem es igual a lo que le queda: se aplica', async () => {
        const o = await ordenDe35();
        expect(
            (await descontar(mesero, o.orden.id, { porcentaje: 100, item: { tipo: 'producto', id: o.cafes } })).status
        ).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(15);
    });
});

describe('DI3 · el ítem tiene que ser de la orden y estar bien escrito', () => {
    test.each([
        ['un tipo que no existe', { tipo: 'mesa', id: 1 }],
        ['sin id', { tipo: 'producto' }],
        ['un id que no es número', { tipo: 'juego', id: 'x' }],
        ['un texto en lugar de un objeto', 'producto:1']
    ])('%s: 400', async (_caso, item) => {
        const o = await ordenDe35();
        const res = await descontar(mesero, o.orden.id, { monto: 1, item });
        expect(res.status).toBe(400);
        expect(await totalDe(o.orden.id)).toBe(35);
    });

    test('una línea de otra orden: 400 y ninguna de las dos cambia', async () => {
        const a = await ordenDe35();
        const b = await ordenDe35();
        const res = await descontar(mesero, a.orden.id, { monto: 1, item: { tipo: 'producto', id: b.cafes } });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('ITEM_DE_OTRA_ORDEN');
        expect([await totalDe(a.orden.id), await totalDe(b.orden.id)]).toEqual([35, 35]);
    });

    test('un porcentaje que no es entero de 1 a 100, o un monto negativo: 400', async () => {
        const o = await ordenDe35();
        for (const valor of [{ porcentaje: 150 }, { porcentaje: 12.5 }, { monto: -3 }, { monto: 1.234 }]) {
            expect((await descontar(mesero, o.orden.id, valor)).status).toBe(400);
        }
        expect(await totalDe(o.orden.id)).toBe(35);
    });
});

describe('DI4 · una línea con descuento propio no se quita ni se baja por debajo de él (D3)', () => {
    test('quitar el producto o el juego con descuento propio: 409 ITEM_CON_DESCUENTO; sin el descuento, sí', async () => {
        const o = await ordenDe35();
        const dCafe = await descontar(mesero, o.orden.id, { porcentaje: 10, item: { tipo: 'producto', id: o.cafes } });
        const dJuego = await descontar(mesero, o.orden.id, { monto: 5, item: { tipo: 'juego', id: o.juego } });

        const r1 = await mesero.delete(`/ordenes-productos/${o.cafes}`);
        expect(r1.status).toBe(409);
        expect(r1.body.codigo).toBe('ITEM_CON_DESCUENTO');
        const r2 = await mesero.delete(`/ordenes-juegos/${o.juego}`);
        expect(r2.status).toBe(409);
        expect(r2.body.codigo).toBe('ITEM_CON_DESCUENTO');
        expect(await totalDe(o.orden.id)).toBe(28);

        expect((await quitar(mesero, o.orden.id, dJuego.body.descuento.id)).status).toBe(200);
        expect((await mesero.delete(`/ordenes-juegos/${o.juego}`)).status).toBe(200);
        expect((await quitar(mesero, o.orden.id, dCafe.body.descuento.id)).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(20);
    });

    test('bajar la cantidad: hasta donde el descuento entra sí; por debajo, 409', async () => {
        const orden = await abrirOrden();
        const linea = (await pedirCafes(orden, 3)).body.id;
        expect((await descontar(mesero, orden.id, { monto: 15, item: { tipo: 'producto', id: linea } })).status).toBe(
            200
        );
        // 2 cafés = 20 Bs ≥ 15: se puede
        expect((await mesero.put(`/ordenes-productos/${linea}`).send({ cantidad: 2 })).status).toBe(200);
        expect(await totalDe(orden.id)).toBe(5);
        // 1 café = 10 Bs < 15: no
        const res = await mesero.put(`/ordenes-productos/${linea}`).send({ cantidad: 1 });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_CON_DESCUENTO');
        expect((await ContenedorProducto.findByPk(linea)).cantidad).toBe(2);
    });

    test('las personas de la entrada: bajar por debajo del descuento o quitarla, 409', async () => {
        expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA' })).status).toBe(200);
        try {
            const orden = await abrirOrden();
            const res = await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 4 });
            expect(res.status).toBe(200);
            const entrada = res.body.entrada.id;
            const precio = Number(res.body.entrada.precio_unitario);
            const d = await descontar(mesero, orden.id, { monto: 3 * precio, item: { tipo: 'juego', id: entrada } });
            expect(d.status).toBe(200);

            expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 3 })).status).toBe(200);
            for (const personas of [2, 0]) {
                const r = await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas });
                expect(r.status).toBe(409);
                expect(r.body.codigo).toBe('ITEM_CON_DESCUENTO');
            }
            expect(await totalDe(orden.id)).toBe(0);
        } finally {
            await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'TAMANO' });
        }
    });
});

describe('DI5 · una línea con unidades pagadas no gana ni pierde un descuento propio (D3)', () => {
    test('poner un descuento propio en una línea con unidades pagadas: 409 ITEM_PAGADO', async () => {
        const o = await ordenDe35();
        const cobro = await cajero
            .post(`/ordenes/${o.orden.id}/cobros`)
            .send({ productos: [{ id: o.cafes, cantidad: 1 }], pagos: [efectivo(10)] });
        expect(cobro.status).toBe(201);
        const res = await descontar(mesero, o.orden.id, { monto: 2, item: { tipo: 'producto', id: o.cafes } });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_PAGADO');
        // En otra línea, sin pagos, sí
        expect((await descontar(mesero, o.orden.id, { monto: 2, item: { tipo: 'juego', id: o.juego } })).status).toBe(
            200
        );
    });

    test('quitarlo después de que se pagaron unidades de la línea: 409 ITEM_PAGADO', async () => {
        const o = await ordenDe35();
        const d = await descontar(mesero, o.orden.id, { monto: 5, item: { tipo: 'juego', id: o.juego } });
        const cobro = await cajero
            .post(`/ordenes/${o.orden.id}/cobros`)
            .send({ juegos: [{ id: o.juego, cantidad: 1 }], pagos: [efectivo(10)] });
        expect(cobro.status).toBe(201);
        const res = await quitar(mesero, o.orden.id, d.body.descuento.id);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_PAGADO');
        expect(await vigentes({ id: d.body.descuento.id })).toBe(1);
    });
});

describe('DI6 · un producto igual pedido después va en una línea nueva (D3)', () => {
    test('café con 50 % propio y después otro café: dos líneas, la nueva sin descuento', async () => {
        const orden = await abrirOrden();
        const primera = (await pedirCafes(orden, 1)).body.id;
        expect(
            (await descontar(mesero, orden.id, { porcentaje: 50, item: { tipo: 'producto', id: primera } })).status
        ).toBe(200);
        const segunda = await pedirCafes(orden, 1);
        expect(segunda.status).toBe(201);
        expect(segunda.body.id).not.toBe(primera);

        const cuenta = await cuentaDe(orden.id);
        expect(cuenta.productos).toEqual([
            expect.objectContaining({ id: primera, cantidad: 1, descuento: 5 }),
            expect.not.objectContaining({ descuento: expect.anything() })
        ]);
        expect(cuenta.total).toBe(15);

        // Un tercer café se suma a la línea sin descuento, como siempre
        const tercera = await pedirCafes(orden, 1);
        expect(tercera.body.id).toBe(segunda.body.id);
        expect(tercera.body.cantidad).toBe(2);
    });
});

// #263: la entrada es UNA línea (ADR-014) y no puede partirse como un producto (DI6). Si sus personas
// subieran, las nuevas heredarían el descuento puesto para las que ya estaban: un porcentaje crece con
// la línea, y un monto en Bs se repartiría entre más personas en la cuenta por ítems. Subir: 409. Bajar
// sigue con las reglas de D3 (DI4): las personas que se van nunca se llevan un descuento ajeno.
describe('DI6b · la entrada con descuento propio no sube sus personas (#263)', () => {
    beforeAll(async () => {
        expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA' })).status).toBe(200);
    });
    afterAll(async () => {
        await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'TAMANO' });
    });

    const cargar = (ordenId, personas) => mesero.put(`/ordenes/${ordenId}/entrada`).send({ personas });

    // Una orden con 4 entradas; devuelve la orden, la línea y el precio guardado de cada entrada
    async function ordenCon4Entradas() {
        const orden = await abrirOrden();
        const res = await cargar(orden.id, 4);
        expect(res.status).toBe(200);
        return { orden, entrada: res.body.entrada.id, precio: Number(res.body.entrada.precio_unitario) };
    }

    const descontarEntrada = (o, datos) =>
        descontar(mesero, o.orden.id, { item: { tipo: 'juego', id: o.entrada }, ...datos });

    async function esperarRechazo(o, personas, cantidad, total) {
        const res = await cargar(o.orden.id, personas);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_CON_DESCUENTO');
        expect(res.body.message).toMatch(/quite primero el descuento/);
        const [linea] = await ContenedorJuego.findAll({ where: { orden_id: o.orden.id, tipo: 'ENTRADA' } });
        expect(linea.cantidad).toBe(cantidad);
        expect(await totalDe(o.orden.id)).toBe(total);
    }

    test('con 50 % propio: subir de 4 a 5 → 409 y todo queda igual; bajar a 3 sí, y el % baja con la línea', async () => {
        const o = await ordenCon4Entradas();
        expect((await descontarEntrada(o, { porcentaje: 50 })).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(2 * o.precio); // 20.00 con 10 Bs

        // En main: 200 y 5 × precio × 50 % (la quinta persona entraba a mitad de precio)
        await esperarRechazo(o, 5, 4, 2 * o.precio);

        // Repetir el mismo número sigue siendo idempotente (D6 de #228)
        expect((await cargar(o.orden.id, 4)).status).toBe(200);
        expect((await cargar(o.orden.id, 3)).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(1.5 * o.precio); // 15.00
    });

    test('con un monto propio en Bs: subir → 409; bajar mientras el descuento entra, sí', async () => {
        const o = await ordenCon4Entradas();
        expect((await descontarEntrada(o, { monto: o.precio })).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(3 * o.precio); // 30.00

        await esperarRechazo(o, 5, 4, 3 * o.precio);
        await esperarRechazo(o, 999, 4, 3 * o.precio);

        expect((await cargar(o.orden.id, 2)).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(o.precio); // 2 entradas − 1 de descuento
    });

    test('un descuento general no frena subir, y quitado el propio, se puede subir', async () => {
        const o = await ordenCon4Entradas();
        expect((await descontar(mesero, o.orden.id, { porcentaje: 10 })).status).toBe(200);
        expect((await cargar(o.orden.id, 5)).status).toBe(200);

        const propio = await descontarEntrada(o, { porcentaje: 50 });
        expect(propio.status).toBe(200);
        await esperarRechazo(o, 6, 5, 2.25 * o.precio); // 5 × precio × 50 % × 90 %

        expect((await quitar(mesero, o.orden.id, propio.body.descuento.id)).status).toBe(200);
        expect((await cargar(o.orden.id, 6)).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(5.4 * o.precio); // 6 × precio × 90 %
    });
});

describe('DI7 · H1: quitar un descuento comprueba que sea de esa orden', () => {
    test('DELETE /ordenes/A/descuento/B con B de otra orden: 404 y ninguna de las dos cambia', async () => {
        const a = await ordenDe35();
        const b = await ordenDe35();
        const deB = await descontar(mesero, b.orden.id, { monto: 5 });
        expect(await totalDe(b.orden.id)).toBe(30);

        const res = await quitar(mesero, a.orden.id, deB.body.descuento.id);
        expect(res.status).toBe(404);
        expect(await vigentes({ id: deB.body.descuento.id })).toBe(1);
        expect([await totalDe(a.orden.id), await totalDe(b.orden.id)]).toEqual([35, 30]);
    });

    test('un descuento ya quitado, uno que no existe o un id que no es número: 404', async () => {
        const o = await ordenDe35();
        const d = await descontar(mesero, o.orden.id, { monto: 5 });
        expect((await quitar(mesero, o.orden.id, d.body.descuento.id)).status).toBe(200);
        expect((await quitar(mesero, o.orden.id, d.body.descuento.id)).status).toBe(404);
        expect((await quitar(mesero, o.orden.id, 999999)).status).toBe(404);
        expect((await quitar(mesero, o.orden.id, 'abc')).status).toBe(404);
        expect(await totalDe(o.orden.id)).toBe(35);
    });
});

describe('DI8 · H2: el mismo descuento con la misma clave no se aplica dos veces', () => {
    test('el reintento responde 200 repetido con el mismo descuento, y hay uno solo', async () => {
        const o = await ordenDe35();
        const clave = crypto.randomUUID();
        const datos = { monto: 5, clave, item: { tipo: 'juego', id: o.juego } };
        const r1 = await descontar(cajero, o.orden.id, datos);
        const r2 = await descontar(cajero, o.orden.id, datos);
        expect([r1.status, r2.status]).toEqual([200, 200]);
        expect([r1.body.repetido, r2.body.repetido]).toEqual([false, true]);
        expect(r2.body.descuento.id).toBe(r1.body.descuento.id);
        expect(await vigentes({ clave })).toBe(1);
        expect(await totalDe(o.orden.id)).toBe(30);
    });

    test('dos pedidos iguales a la vez: un solo descuento', async () => {
        const o = await ordenDe35();
        const clave = crypto.randomUUID();
        const respuestas = await Promise.all([
            descontar(cajero, o.orden.id, { porcentaje: 10, clave }),
            descontar(cajero, o.orden.id, { porcentaje: 10, clave })
        ]);
        expect(respuestas.map((r) => r.status)).toEqual([200, 200]);
        expect(respuestas.map((r) => r.body.repetido).sort()).toEqual([false, true]);
        expect(await vigentes({ clave })).toBe(1);
        expect(await totalDe(o.orden.id)).toBe(31.5);
    });

    test('la misma clave con otro contenido, en otra orden o de otro empleado: 409 CLAVE_USADA', async () => {
        const o = await ordenDe35();
        const otra = await ordenDe35();
        const clave = crypto.randomUUID();
        expect((await descontar(cajero, o.orden.id, { monto: 5, clave })).status).toBe(200);
        for (const [api, ordenId, datos] of [
            [cajero, o.orden.id, { monto: 6, clave }],
            [cajero, otra.orden.id, { monto: 5, clave }],
            [mesero, o.orden.id, { monto: 5, clave }]
        ]) {
            const res = await descontar(api, ordenId, datos);
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('CLAVE_USADA');
        }
        expect([await totalDe(o.orden.id), await totalDe(otra.orden.id)]).toEqual([30, 35]);
    });

    test('una clave que no es UUID: 400', async () => {
        const o = await ordenDe35();
        expect((await descontar(cajero, o.orden.id, { monto: 5, clave: 'abc' })).status).toBe(400);
    });

    test('sin clave funciona como siempre (la PWA no la manda todavía)', async () => {
        const o = await ordenDe35();
        expect((await descontar(cajero, o.orden.id, { monto: 5 })).status).toBe(200);
        expect((await descontar(cajero, o.orden.id, { monto: 5 })).status).toBe(200);
        expect(await totalDe(o.orden.id)).toBe(25);
    });
});

describe('DI9 · el panel del admin y el dashboard cuentan los Bs reales (H3)', () => {
    let o;

    beforeAll(async () => {
        o = await ordenDe35();
        await descontar(cajero, o.orden.id, {
            monto: 5,
            comentario: 'Canje del juego',
            item: { tipo: 'juego', id: o.juego }
        });
        await descontar(cajero, o.orden.id, { porcentaje: 10, comentario: 'Diez por ciento' });
        expect((await cobrarEnEfectivo(cajero, o.orden.id)).status).toBe(201);
        await fecharOrden(o.orden.id, '2026-03-11T12:00:00-04:00');
    });

    test('GET /descuentos: el de ítem descontó 5.00 y el 10 % general, 3.00 (sobre el neto)', async () => {
        const res = await admin.get('/descuentos');
        expect(res.status).toBe(200);
        const deLaOrden = res.body.descuentos.filter((d) => d.orden.id === o.orden.id);
        const porMotivo = Object.fromEntries(deLaOrden.map((d) => [d.motivo, d.descontado]));
        expect(porMotivo).toEqual({ 'Canje del juego': 5, 'Diez por ciento': 3 });
    });

    test('el dashboard reparte lo pagado (27) con el neto de cada línea: comida 18, juegos 9', async () => {
        const res = await admin.get('/reportes/dashboard').query({ inicio: '2026-03-11', fin: '2026-03-11' });
        expect(res.status).toBe(200);
        expect(res.body.totales.ingresos).toBe(27);
        // Antes, con el bruto (20 y 15): comida 15.43 y juegos 11.57
        expect(res.body.distribucion).toEqual({ comida: 18, juegos: 9 });
    });
});
