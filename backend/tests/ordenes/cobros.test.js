'use strict';

// Cuenta individual y un solo flujo de cobro (#36, RF-18, RF-20, RN-07, RN-14). Casos CB1 a CB10
// (CB11, la orden de total 0 en el resumen del día, está en tests/jornada/ y en el dashboard).
// Montos del plan aprobado: 2 Cappuccino (18) + Catan (25) = 61.00; con 10 % de descuento, 54.90.
const { comoRol, USUARIOS } = require('../soporte/api');
const { producto, juego, mesaLibre } = require('../soporte/datos');
const {
    Cobro,
    CobroItem,
    ContenedorTransaccion,
    Empleado,
    Jornada,
    Mesa,
    Orden,
    sequelize
} = require('../../src/models');

let mesero;
let cajero;
let admin;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
});

async function abrirOrden(mesa) {
    const res = await mesero.post('/ordenes').send({ mesa_id: (mesa || (await mesaLibre())).id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

// 2 Cappuccino (18) + Catan (25) = 61.00. Devuelve la orden y los ids de sus dos líneas.
async function ordenDe61({ descuento } = {}) {
    const orden = await abrirOrden();
    const cappuccino = await producto('Cappuccino');
    const catan = await juego('Catan');
    const p = await mesero
        .post('/ordenes-productos')
        .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 2 });
    expect(p.status).toBe(201);
    const j = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: catan.id, cantidad: 1 });
    expect(j.status).toBe(201);
    if (descuento) {
        const d = await mesero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ porcentaje: descuento, comentario: 'prueba' });
        expect(d.status).toBe(200);
    }
    return { orden, cap: p.body.id, catan: j.body.id };
}

const cobrar = (api, orden, cuerpo) => api.post(`/ordenes/${orden.id}/cobros`).send(cuerpo);
const cuentaDe = async (orden, query = '') => {
    const res = await cajero.get(`/ordenes/${orden.id}/cuenta${query}`);
    expect(res.status).toBe(200);
    return res.body;
};
const efectivo = (monto) => ({ tipo: 'EFECTIVO', monto });
const qr = (monto) => ({ tipo: 'QR', monto });

// Lo que quedó en la base: pagos activos [tipo, monto] ordenados, cobros activos y estado
async function registrado(orden) {
    const pagos = await ContenedorTransaccion.findAll({ where: { orden_id: orden.id }, order: [['id', 'ASC']] });
    return {
        pagos: pagos.map((p) => [p.tipo, Number(p.cantidad)]),
        cobros: await Cobro.count({ where: { orden_id: orden.id } }),
        finalizado: (await Orden.findByPk(orden.id)).finalizado,
        mesa: (await Mesa.findByPk(orden.mesa_id)).estado
    };
}

describe('CB1 · todo lo que falta, con pago mixto y la tolerancia de 0.50 (RN-07)', () => {
    test('61.00 con QR 30.00 + efectivo 30.60: la orden queda cobrada y la mesa libre', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, { pagos: [qr(30), efectivo('30.60')] });
        expect(res.status).toBe(201);
        expect(res.body.cuenta).toMatchObject({ estado: 'COBRADA', total: 61, pagado: 60.6, falta: 0.4 });
        expect(res.body.cobro).toMatchObject({ monto: 60.6, pagos: [qr(30), efectivo(30.6)] });
        expect(await registrado(orden)).toEqual({
            pagos: [
                ['QR', 30],
                ['EFECTIVO', 30.6]
            ],
            cobros: 1,
            finalizado: true,
            mesa: 0
        });
        const cobrada = await Orden.findByPk(orden.id);
        expect(cobrada.cobrada_en).not.toBeNull();
    });

    test('quién registró el cobro sale de la sesión', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(mesero, orden, { pagos: [efectivo(61)] });
        expect(res.status).toBe(201);
        const idMesero = (await Empleado.findOne({ where: { ci: USUARIOS.MESERO.ci } })).id;
        expect((await Cobro.findByPk(res.body.cobro.id)).registrado_por).toBe(idMesero);
        expect(res.body.cobro.registrado_por).toMatchObject({ id: idMesero });
    });

    test('acepta el tipo en minúsculas y el monto como texto (lo que manda la caja)', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, {
            pagos: [
                { tipo: 'qr', monto: '30' },
                { tipo: 'efectivo', monto: '31.00' }
            ]
        });
        expect(res.status).toBe(201);
        expect((await registrado(orden)).pagos).toEqual([
            ['QR', 30],
            ['EFECTIVO', 31]
        ]);
    });

    test('una orden ya cobrada no se vuelve a cobrar: 409', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(61)] })).status).toBe(201);
        const res = await cobrar(cajero, orden, { pagos: [efectivo(1)] });
        expect(res.status).toBe(409);
    });
});

describe('CB2 · por monto: pagada parcialmente hasta completar', () => {
    test('61.00 con 60.00: PARCIAL, falta 1.00 y la mesa sigue ocupada; otro cobro de 1.00 la cierra', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, { pagos: [efectivo(60)] });
        expect(res.status).toBe(201);
        expect(res.body.message).toMatch(/Falta Bs 1\.00/);
        expect(res.body.cuenta).toMatchObject({ estado: 'PARCIAL', total: 61, pagado: 60, falta: 1 });
        expect(await registrado(orden)).toMatchObject({ finalizado: false, mesa: 1 });
        expect((await Orden.findByPk(orden.id)).cobrada_en).toBeNull();

        expect(await cuentaDe(orden)).toMatchObject({ estado: 'PARCIAL', falta: 1, tolerancia: 0.5 });

        const resto = await cobrar(mesero, orden, { pagos: [qr(1)] });
        expect(resto.status).toBe(201);
        expect(resto.body.cuenta).toMatchObject({ estado: 'COBRADA', pagado: 61, falta: 0 });
        expect(await registrado(orden)).toMatchObject({ cobros: 2, finalizado: true, mesa: 0 });
    });

    test('se pueden agregar ítems después de un pago parcial (RN-05): sube lo que falta', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(20)] })).status).toBe(201);
        const cappuccino = await producto('Cappuccino');
        const r = await mesero
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
        expect(r.status).toBe(201);
        expect(await cuentaDe(orden)).toMatchObject({ total: 79, pagado: 20, falta: 59 });
    });
});

describe('CB3 · por ítems, con el descuento repartido en proporción (⚠ P-02)', () => {
    test('10 % sobre 61.00 = 54.90: Cappuccino 16.20, Catan 22.50 y el último Cappuccino 16.20', async () => {
        const { orden, cap, catan } = await ordenDe61({ descuento: 10 });

        // A cobrar de cada selección, calculado por el servidor (P10)
        expect((await cuentaDe(orden, `?productos=${cap}:1`)).seleccion).toEqual({ a_cobrar: 16.2 });
        expect((await cuentaDe(orden, `?juegos=${catan}:1`)).seleccion).toEqual({ a_cobrar: 22.5 });

        const a = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(16.2)] });
        expect(a.status).toBe(201);
        expect(a.body.cobro.productos).toEqual([{ id: cap, cantidad: 1 }]);
        expect(a.body.cuenta).toMatchObject({ estado: 'PARCIAL', total: 54.9, pagado: 16.2, falta: 38.7 });

        // B paga el Catan en pago mixto (RF-18: parte QR y parte efectivo)
        const b = await cobrar(cajero, orden, { juegos: [{ id: catan, cantidad: 1 }], pagos: [qr(20), efectivo(2.5)] });
        expect(b.status).toBe(201);
        expect(b.body.cobro).toMatchObject({ monto: 22.5, juegos: [{ id: catan, cantidad: 1 }] });

        // Lo único que queda sin pagar: el último Cappuccino. Paga exactamente lo que falta.
        expect((await cuentaDe(orden, `?productos=${cap}:1`)).seleccion).toEqual({ a_cobrar: 16.2 });
        const c = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(16.2)] });
        expect(c.status).toBe(201);
        expect(c.body.cuenta).toMatchObject({ estado: 'COBRADA', pagado: 54.9, falta: 0 });

        // Cada unidad quedó asociada al cobro que la cubrió
        const cuenta = await cuentaDe(orden);
        expect(cuenta.productos).toEqual([
            expect.objectContaining({ id: cap, cantidad: 2, pagadas: 2, pendientes: 0 })
        ]);
        expect(cuenta.juegos).toEqual([expect.objectContaining({ id: catan, cantidad: 1, pagadas: 1, pendientes: 0 })]);
        expect(cuenta.cobros.map((x) => [x.productos, x.juegos])).toEqual([
            [[{ id: cap, cantidad: 1 }], []],
            [[], [{ id: catan, cantidad: 1 }]],
            [[{ id: cap, cantidad: 1 }], []]
        ]);
    });

    test('una unidad ya pagada no se cobra dos veces: 409 ITEM_YA_PAGADO y no se registra nada', async () => {
        const { orden, cap } = await ordenDe61({ descuento: 10 });
        expect(
            (await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(16.2)] })).status
        ).toBe(201);
        const res = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 2 }], pagos: [efectivo(32.4)] });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_YA_PAGADO');
        // La cuenta con esa selección también avisa
        const sel = await cajero.get(`/ordenes/${orden.id}/cuenta?productos=${cap}:2`);
        expect(sel.status).toBe(409);
        expect(sel.body.codigo).toBe('ITEM_YA_PAGADO');
        expect(await registrado(orden)).toMatchObject({ cobros: 1, finalizado: false });
    });

    test('si otro ya pagó por monto, el último paga solo lo que falta', async () => {
        const { orden, cap, catan } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(10)] })).status).toBe(201);
        const todo = `?productos=${cap}:2&juegos=${catan}:1`;
        expect((await cuentaDe(orden, todo)).seleccion).toEqual({ a_cobrar: 51 });
    });
});

describe('CB4 · pedidos mal escritos: 400 y no se registra nada', () => {
    const casos = [
        ['sin cuerpo', () => ({})],
        ['con "pagos" que no es una lista', () => ({ pagos: 'QR' })],
        ['con un monto 0', () => ({ pagos: [qr(0), efectivo(61)] })],
        ['con un monto negativo', () => ({ pagos: [qr(-9), efectivo(70)] })],
        ['con un monto que no es número', () => ({ pagos: [efectivo('mucho')] })],
        ['con un monto de 3 decimales', () => ({ pagos: [efectivo(30.333)] })],
        ['con un tipo que no es QR ni EFECTIVO', () => ({ pagos: [{ tipo: 'TARJETA', monto: 61 }] })],
        ['con el mismo tipo dos veces', () => ({ pagos: [qr(30), qr(31)] })],
        [
            'con una cantidad que no es entera',
            ({ cap }) => ({ productos: [{ id: cap, cantidad: 1.5 }], pagos: [efectivo(18)] })
        ],
        ['con una cantidad 0', ({ cap }) => ({ productos: [{ id: cap, cantidad: 0 }], pagos: [efectivo(18)] })],
        ['por ítems sin pagos', ({ cap }) => ({ productos: [{ id: cap, cantidad: 1 }], pagos: [] })],
        ['con "pagos" vacío y falta más de 0.50', () => ({ pagos: [] })]
    ];
    test.each(casos)('%s', async (_caso, cuerpo) => {
        const datos = await ordenDe61();
        const res = await cobrar(cajero, datos.orden, cuerpo(datos));
        expect(res.status).toBe(400);
        expect(await registrado(datos.orden)).toEqual({ pagos: [], cobros: 0, finalizado: false, mesa: 1 });
    });

    test('con una línea de otra orden', async () => {
        const otra = await ordenDe61();
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, { productos: [{ id: otra.cap, cantidad: 1 }], pagos: [efectivo(18)] });
        expect(res.status).toBe(400);
        expect(await registrado(orden)).toMatchObject({ pagos: [], cobros: 0 });
    });

    test('una orden que no existe: 404', async () => {
        expect((await cajero.post('/ordenes/999999/cobros').send({ pagos: [efectivo(1)] })).status).toBe(404);
        expect((await cajero.get('/ordenes/999999/cuenta')).status).toBe(404);
    });
});

describe('CB5 · nada por encima de lo que corresponde (RN-14, RF-20)', () => {
    test('un QR de 70.00 con falta 61.00: 409 con el mensaje de RN-14 y no se registra nada', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, { pagos: [qr(70)] });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'PAGO_SUPERA', a_cobrar: 61, falta: 61 });
        expect(res.body.message).toMatch(/devuelva Bs 9\.00 aparte y registre QR Bs 61\.00/);
        expect(await registrado(orden)).toEqual({ pagos: [], cobros: 0, finalizado: false, mesa: 1 });
    });

    test('efectivo de más (100.00 recibidos) tampoco se registra: el POS manda 61.00 y el vuelto no se guarda', async () => {
        const { orden } = await ordenDe61();
        const res = await cobrar(cajero, orden, { pagos: [efectivo(100)] });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PAGO_SUPERA');
        const bien = await cobrar(cajero, orden, { pagos: [efectivo(61)] });
        expect(bien.status).toBe(201);
        expect((await registrado(orden)).pagos).toEqual([['EFECTIVO', 61]]);
    });

    test('por ítems: pagar más que el a cobrar de la selección es 409', async () => {
        const { orden, catan } = await ordenDe61();
        const res = await cobrar(cajero, orden, { juegos: [{ id: catan, cantidad: 1 }], pagos: [qr(30)] });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'PAGO_SUPERA', a_cobrar: 25 });
    });
});

describe('CB6 · tolerancia en la cuenta por ítems', () => {
    async function faltaElUltimo() {
        const datos = await ordenDe61({ descuento: 10 });
        const { orden, cap, catan } = datos;
        expect(
            (await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(16.2)] })).status
        ).toBe(201);
        expect((await cobrar(cajero, orden, { juegos: [{ id: catan, cantidad: 1 }], pagos: [qr(22.5)] })).status).toBe(
            201
        );
        return datos;
    }

    test('el último paga 15.80 de 16.20: la orden queda cobrada con 0.40 de diferencia', async () => {
        const { orden, cap } = await faltaElUltimo();
        const res = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(15.8)] });
        expect(res.status).toBe(201);
        expect(res.body.cuenta).toMatchObject({ estado: 'COBRADA', pagado: 54.5, falta: 0.4 });
    });

    test('con 15.60 (faltan 0.60): 409 PAGO_INSUFICIENTE', async () => {
        const { orden, cap } = await faltaElUltimo();
        const res = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(15.6)] });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'PAGO_INSUFICIENTE', a_cobrar: 16.2 });
        expect(await registrado(orden)).toMatchObject({ cobros: 2, finalizado: false });
    });
});

describe('CB7 · cerrar sin pago', () => {
    test('con descuento del 100 %: 200 sin cobro, cobrada_en puesta y la mesa libre', async () => {
        const { orden } = await ordenDe61({ descuento: 100 });
        const res = await cobrar(cajero, orden, { pagos: [] });
        expect(res.status).toBe(200);
        expect(res.body.cobro).toBeNull();
        expect(res.body.cuenta).toMatchObject({ estado: 'COBRADA', total: 0, pagado: 0 });
        expect(await registrado(orden)).toEqual({ pagos: [], cobros: 0, finalizado: true, mesa: 0 });
        expect((await Orden.findByPk(orden.id)).cobrada_en).not.toBeNull();
    });

    test('un descuento después de un pago parcial deja falta 0.40: el descuento no cierra solo; la caja cierra sin pago', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(60)] })).status).toBe(201);
        const d = await mesero.post(`/ordenes/${orden.id}/descuento`).send({ monto: 0.6, comentario: 'redondeo' });
        expect(d.status).toBe(200);
        expect(await registrado(orden)).toMatchObject({ finalizado: false, mesa: 1 });
        const res = await cobrar(cajero, orden, { pagos: [] });
        expect(res.status).toBe(200);
        expect(await registrado(orden)).toMatchObject({ cobros: 1, finalizado: true, mesa: 0 });
    });

    test('una orden sin ítems no se cobra: 409 ORDEN_VACIA', async () => {
        const orden = await abrirOrden();
        const res = await cobrar(cajero, orden, { pagos: [] });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_VACIA');
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(false);
    });
});

describe('CB8 · anular un cobro', () => {
    const anular = (api, orden, cobroId) => api.delete(`/ordenes/${orden.id}/cobros/${cobroId}`);

    test('un cobro parcial: sube lo que falta, libera sus unidades y guarda quién lo anuló', async () => {
        const { orden, cap } = await ordenDe61();
        const a = await cobrar(cajero, orden, { productos: [{ id: cap, cantidad: 1 }], pagos: [efectivo(18)] });
        expect(a.status).toBe(201);
        const res = await anular(cajero, orden, a.body.cobro.id);
        expect(res.status).toBe(200);
        expect(res.body.cuenta).toMatchObject({ estado: 'ABIERTA', pagado: 0, falta: 61 });
        expect(res.body.cuenta.productos[0]).toMatchObject({ pagadas: 0, pendientes: 2 });

        const anulado = await Cobro.findByPk(a.body.cobro.id, { paranoid: false });
        const idCajero = (await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } })).id;
        expect(anulado.deletedAt).not.toBeNull();
        expect(anulado.anulado_por).toBe(idCajero);
        expect(await ContenedorTransaccion.count({ where: { cobro_id: anulado.id } })).toBe(0);
        // Las unidades quedan como historial, pero ya no cuentan
        expect(await CobroItem.count({ where: { cobro_id: anulado.id } })).toBe(1);
    });

    test('un cobro de una orden cobrada la reabre y la mesa vuelve a ocupada', async () => {
        const { orden } = await ordenDe61();
        const a = await cobrar(cajero, orden, { pagos: [efectivo(61)] });
        expect(await registrado(orden)).toMatchObject({ finalizado: true, mesa: 0 });
        const res = await anular(admin, orden, a.body.cobro.id);
        expect(res.status).toBe(200);
        expect(res.body.cuenta).toMatchObject({ estado: 'ABIERTA', falta: 61 });
        expect(await registrado(orden)).toEqual({ pagos: [], cobros: 0, finalizado: false, mesa: 1 });
        expect((await Orden.findByPk(orden.id)).cobrada_en).toBeNull();
    });

    test('si la mesa ya tiene otra orden abierta: 409 MESA_OCUPADA y no se anula nada', async () => {
        const { orden } = await ordenDe61();
        const a = await cobrar(cajero, orden, { pagos: [efectivo(61)] });
        await abrirOrden(await Mesa.findByPk(orden.mesa_id));
        const res = await anular(cajero, orden, a.body.cobro.id);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_OCUPADA');
        expect(await registrado(orden)).toMatchObject({ cobros: 1, finalizado: true });
    });

    test('un cobro de un día ya cerrado: 409 COBRO_DE_DIA_CERRADO', async () => {
        const { orden } = await ordenDe61();
        const a = await cobrar(cajero, orden, { pagos: [efectivo(30)] });
        const jornada = await Jornada.findOne({ where: { cerrada_en: null } });
        await Cobro.update(
            { fecha: new Date(new Date(jornada.abierta_en).getTime() - 3600 * 1000) },
            { where: { id: a.body.cobro.id } }
        );
        const res = await anular(cajero, orden, a.body.cobro.id);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('COBRO_DE_DIA_CERRADO');
        expect(await registrado(orden)).toMatchObject({ cobros: 1 });
    });

    test('el MESERO no tiene pagos.anular: 403', async () => {
        const { orden } = await ordenDe61();
        const a = await cobrar(cajero, orden, { pagos: [efectivo(30)] });
        expect((await anular(mesero, orden, a.body.cobro.id)).status).toBe(403);
    });

    test('un cobro de otra orden, uno ya anulado o uno que no existe: 404', async () => {
        const uno = await ordenDe61();
        const otro = await ordenDe61();
        const a = await cobrar(cajero, uno.orden, { pagos: [efectivo(10)] });
        expect((await anular(cajero, otro.orden, a.body.cobro.id)).status).toBe(404);
        expect((await anular(cajero, uno.orden, a.body.cobro.id)).status).toBe(200);
        expect((await anular(cajero, uno.orden, a.body.cobro.id)).status).toBe(404);
        expect((await anular(cajero, uno.orden, 999999)).status).toBe(404);
    });
});

describe('CB9 · con el día cerrado no se cobra ni se anula (#34)', () => {
    test('cobrar y anular responden 409 DIA_CERRADO sin cambiar nada', async () => {
        const { orden } = await ordenDe61();
        const a = await cobrar(cajero, orden, { pagos: [efectivo(30)] });
        expect(a.status).toBe(201);
        await sequelize.query(
            'UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL'
        );
        try {
            const cobro = await cobrar(cajero, orden, { pagos: [efectivo(31)] });
            expect(cobro.status).toBe(409);
            expect(cobro.body.codigo).toBe('DIA_CERRADO');
            const anulacion = await cajero.delete(`/ordenes/${orden.id}/cobros/${a.body.cobro.id}`);
            expect(anulacion.status).toBe(409);
            expect(anulacion.body.codigo).toBe('DIA_CERRADO');
            expect(await registrado(orden)).toMatchObject({ pagos: [['EFECTIVO', 30]], cobros: 1, finalizado: false });
        } finally {
            await sequelize.query(
                `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
                 WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
            );
        }
    });
});

describe('CB10 · lo pagado nunca supera el total', () => {
    test('un descuento que deja el total por debajo de lo pagado: 409 PAGADO_SUPERA_TOTAL, aun confirmando', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(50)] })).status).toBe(201);
        for (const confirmar of [false, true]) {
            const res = await mesero
                .post(`/ordenes/${orden.id}/descuento`)
                .send({ monto: 20, comentario: 'prueba', confirmar });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('PAGADO_SUPERA_TOTAL');
        }
        expect(await cuentaDe(orden)).toMatchObject({ total: 61, pagado: 50 });
    });

    test('un descuento igual a lo que falta se aplica directo', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(50)] })).status).toBe(201);
        const res = await mesero.post(`/ordenes/${orden.id}/descuento`).send({ monto: 11, comentario: 'prueba' });
        expect(res.status).toBe(200);
        expect(await cuentaDe(orden)).toMatchObject({ total: 50, pagado: 50, falta: 0, estado: 'PARCIAL' });
    });

    test('bajar o quitar unidades ya pagadas por ítems: 409 ITEM_PAGADO', async () => {
        const { orden, cap, catan } = await ordenDe61();
        expect((await mesero.put(`/ordenes-productos/${cap}`).send({ cantidad: 3 })).status).toBe(200);
        expect(
            (
                await cobrar(cajero, orden, {
                    productos: [{ id: cap, cantidad: 2 }],
                    juegos: [{ id: catan, cantidad: 1 }],
                    pagos: [efectivo(61)]
                })
            ).status
        ).toBe(201);
        const bajar = await mesero.put(`/ordenes-productos/${cap}`).send({ cantidad: 1 });
        expect(bajar.status).toBe(409);
        expect(bajar.body.codigo).toBe('ITEM_PAGADO');
        expect((await mesero.delete(`/ordenes-productos/${cap}`)).status).toBe(409);
        expect((await mesero.delete(`/ordenes-juegos/${catan}`)).status).toBe(409);
        // La unidad que no se pagó sí se puede quitar
        expect((await mesero.put(`/ordenes-productos/${cap}`).send({ cantidad: 2 })).status).toBe(200);
        expect(await cuentaDe(orden)).toMatchObject({ total: 61, pagado: 61 });
    });

    test('quitar un ítem no pagado que deja el total por debajo de lo pagado: 409', async () => {
        const { orden, catan } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(50)] })).status).toBe(201);
        const res = await mesero.delete(`/ordenes-juegos/${catan}`);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PAGADO_SUPERA_TOTAL');
        expect(await cuentaDe(orden)).toMatchObject({ total: 61 });
    });

    test('borrar una orden con cobros: 409 ORDEN_CON_COBROS', async () => {
        const { orden } = await ordenDe61();
        expect((await cobrar(cajero, orden, { pagos: [efectivo(10)] })).status).toBe(201);
        const res = await admin.delete(`/ordenes/${orden.id}`);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_CON_COBROS');
        expect(await Orden.findByPk(orden.id)).not.toBeNull();
    });
});

describe('Rutas que se quitaron (#36)', () => {
    test.each([
        ['post', '/ordenes/1/finalizar'],
        ['get', '/pagos?orden_id=1'],
        ['post', '/pagos'],
        ['delete', '/pagos/1']
    ])('%s %s responde 404', async (metodo, ruta) => {
        expect((await admin[metodo](ruta)).status).toBe(404);
    });
});
